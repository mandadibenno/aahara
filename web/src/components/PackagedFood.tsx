// Packaged foods: look up a barcode (Open Food Facts), read a nutrition label (AI), or type the
// values. Every result is shown for checking before it is saved as one of your foods.
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { checkPer100, isBarcode } from "@core/ownFoods.ts";
import type { PackagedDraft } from "@core/ownFoods.ts";
import type { DietTag } from "@core/nutrition.ts";
import { callFunction, downscaleImage, uploadPrivate } from "../lib/api.ts";
import { useUserId } from "../lib/hooks.ts";
import { draftKcal, savePackaged } from "../lib/ownFoods.ts";
import type { OwnFoodRow } from "../lib/ownFoods.ts";
import { Camera, FileText, Search } from "./icons.tsx";
import { Alert, Button, Field, Segmented, Sheet } from "./ui.tsx";
import { OneOf, Picks } from "./HealthProfileFields.tsx";

type Lookup =
  | { status: "saved"; food: { key: string; name: string } }
  | { status: "found"; draft: PackagedDraft; warnings: string[] }
  | { status: "not_found" }
  | { status: "no_nutrition"; name: string | null };

const BLANK: PackagedDraft = { barcode: null, name: "", brand: null, unit: "g", protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0, kcal_label: null, sugar_g: null, salt_g: null, serving_size: null, diet: null, allergens: [], missing: [] };
const ALLERGENS = ["milk", "egg", "fish", "shellfish", "peanut", "tree_nut", "wheat", "gluten", "soy", "sesame", "mustard"].map((a) => ({ value: a, label: a.replace("_", " ").replace(/^./, (c) => c.toUpperCase()) }));
const DIETS: { value: DietTag; label: string }[] = [{ value: "vegan", label: "Vegan" }, { value: "veg", label: "Vegetarian (green dot)" }, { value: "egg", label: "Contains egg" }, { value: "nonveg", label: "Non-veg (brown dot)" }];

interface Detector { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> }
const canScan = typeof window !== "undefined" && "BarcodeDetector" in window && !!navigator.mediaDevices?.getUserMedia;

/** Find or add a packaged food. `onFood` receives your saved food and a suggested amount. */
export function ScanPanel({ ownFoods, onFood }: { ownFoods: OwnFoodRow[]; onFood: (food: OwnFoodRow, amount: number) => void }) {
  const uid = useUserId();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"code" | "label" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [check, setCheck] = useState<{ draft: PackagedDraft; warnings: string[]; unclear: string[] } | null>(null);
  const labelRef = useRef<HTMLInputElement>(null);

  async function lookup(raw: string) {
    const c = raw.replace(/\D/g, "");
    if (!isBarcode(c)) { setError("A barcode has 8 to 14 digits."); return; }
    setBusy("code");
    setError(null);
    try {
      const r = await callFunction<Lookup>("food-lookup", { barcode: c });
      if (r.status === "saved") {
        const f = ownFoods.find((x) => x.key === r.food.key);
        if (f) onFood(f, 100);
        else setError("You've saved this food before. Search for it by name.");
      } else if (r.status === "found") setCheck({ draft: r.draft, warnings: r.warnings, unclear: [] });
      else setError(r.status === "not_found"
        ? "This barcode isn't in Open Food Facts yet. Read the nutrition label instead, or type the values."
        : `Open Food Facts has ${r.name ? `"${r.name}"` : "this product"} but without nutrition values. Read the label instead.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function readLabel(file: File | undefined) {
    if (!file) return;
    setBusy("label");
    setError(null);
    try {
      const path = await uploadPrivate("food-photos", uid, await downscaleImage(file, 2000, 0.88));
      const r = await callFunction<{ draft: PackagedDraft; warnings: string[]; unclear: string[] }>("estimate-food", { label_photo_path: path });
      setCheck({ ...r, draft: { ...r.draft, barcode: isBarcode(code) ? code : null } });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      if (labelRef.current) labelRef.current.value = "";
    }
  }

  return (
    <div className="stack">
      <p className="small muted">Packaged food: scan the barcode or type its digits. If it isn't found, photograph the nutrition table on the pack.</p>
      <form className="row nowrap" style={{ ["--gap" as string]: "8px" }} onSubmit={(e) => { e.preventDefault(); void lookup(code); }}>
        <input className="input num" inputMode="numeric" aria-label="Barcode digits" placeholder="Barcode, e.g. 8901058000000" value={code} onChange={(e) => setCode(e.target.value)} maxLength={18} />
        <Button type="submit" variant="secondary" loading={busy === "code"}><Search size={16} aria-hidden /> Look up</Button>
      </form>
      <div className="row" style={{ ["--gap" as string]: "8px" }}>
        {canScan && <Button variant="secondary" onClick={() => setCamera(true)}><Camera size={16} aria-hidden /> Scan barcode</Button>}
        <input ref={labelRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => readLabel(e.target.files?.[0])} />
        <Button variant="secondary" loading={busy === "label"} onClick={() => labelRef.current?.click()}><FileText size={16} aria-hidden /> Read nutrition label</Button>
        <button type="button" className="btn ghost sm" onClick={() => setCheck({ draft: { ...BLANK, barcode: isBarcode(code) ? code : null }, warnings: [], unclear: [] })}>Type the values</button>
      </div>
      <p className="xs muted">Barcode data comes from Open Food Facts (open data). Only the barcode is sent. Reading a label uses AI.</p>
      {error && <Alert tone="warn">{error}</Alert>}

      <Sheet open={camera} onClose={() => setCamera(false)} title="Scan barcode">
        <BarcodeCamera onCode={(c) => { setCamera(false); setCode(c); void lookup(c); }} />
      </Sheet>
      <Sheet open={!!check} onClose={() => setCheck(null)} title="Check the food">
        {check && <PackagedForm {...check} onSaved={(f, amount) => { setCheck(null); setCode(""); onFood(f, amount); }} />}
      </Sheet>
    </div>
  );
}

function BarcodeCamera({ onCode }: { onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  // The camera starts once; the latest callback is read through a ref so re-renders don't restart it.
  const found = useRef(onCode);
  useEffect(() => { found.current = onCode; }, [onCode]);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer = 0;
    let stopped = false;
    const Ctor = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    const detector = new Ctor({ formats: ["ean_13", "ean_8", "upc_a", "upc_e"] });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stopped || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const tick = async () => {
          if (stopped || !video.current) return;
          try {
            const hit = (await detector.detect(video.current)).find((b) => isBarcode(b.rawValue));
            if (hit) { stopped = true; found.current(hit.rawValue); return; }
          } catch { /* frame not ready */ }
          timer = window.setTimeout(tick, 250);
        };
        void tick();
      } catch {
        setError("Couldn't open the camera. Allow camera access, or type the barcode digits.");
      }
    })();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  return (
    <div className="stack">
      {error ? <Alert tone="warn">{error}</Alert> : (
        <video ref={video} muted playsInline style={{ width: "100%", borderRadius: 14, background: "#000", aspectRatio: "4 / 3", objectFit: "cover" }} aria-label="Camera view" />
      )}
      <p className="small muted">Hold the barcode flat inside the frame. The camera image stays on this phone.</p>
    </div>
  );
}

const fields = [["protein_g", "Protein"], ["carbs_g", "Carbohydrate (without fibre)"], ["fat_g", "Fat"], ["fibre_g", "Fibre"], ["sugar_g", "Sugar"], ["salt_g", "Salt"]] as const;

function PackagedForm({ draft, warnings: initial, unclear, onSaved }: { draft: PackagedDraft; warnings: string[]; unclear: string[]; onSaved: (f: OwnFoodRow, amount: number) => void }) {
  const uid = useUserId();
  const qc = useQueryClient();
  const [d, setD] = useState(draft);
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(fields.map(([k]) => [k, d[k] == null ? "" : String(d[k])])));
  const [diet, setDiet] = useState<DietTag | null>(draft.diet);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const edited = JSON.stringify(text) !== JSON.stringify(Object.fromEntries(fields.map(([k]) => [k, draft[k] == null ? "" : String(draft[k])])));
  const numbers = Object.fromEntries(fields.map(([k]) => [k, text[k].trim() === "" ? null : Number(text[k].replace(",", "."))])) as Record<(typeof fields)[number][0], number | null>;
  const values = { ...d, protein_g: numbers.protein_g ?? 0, carbs_g: numbers.carbs_g ?? 0, fat_g: numbers.fat_g ?? 0, fibre_g: numbers.fibre_g ?? 0, sugar_g: numbers.sugar_g, salt_g: numbers.salt_g };
  const warnings = edited || !initial.length ? checkPer100(values) : initial;
  const per = d.unit === "ml" ? "100 ml" : "100 g";

  async function save() {
    setError(null);
    if (!d.name.trim()) return setError("Give the food a name.");
    if ([numbers.protein_g, numbers.carbs_g, numbers.fat_g].some((n) => n == null || !Number.isFinite(n) || n < 0 || n > 100)) return setError(`Enter protein, carbohydrate and fat per ${per} (0 to 100 g).`);
    if (Object.values(numbers).some((n) => n != null && (!Number.isFinite(n) || n < 0 || n > 100))) return setError("Each value must be between 0 and 100 g.");
    if (!diet) return setError("Choose vegetarian or non-veg, from the dot on the pack.");
    setBusy(true);
    try {
      const f = await savePackaged(uid, { ...values, name: d.name.trim() }, diet);
      void qc.invalidateQueries({ queryKey: ["custom_foods"] });
      onSaved(f, d.serving_size && d.serving_size > 0 ? d.serving_size : 100);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {unclear.length > 0 && <Alert tone="warn" title="Check these on the pack">{unclear.join(", ")}</Alert>}
      <Field label="Name">{(id) => <input id={id} className="input" maxLength={100} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />}</Field>
      {d.brand && <p className="xs muted">Brand: {d.brand}{d.barcode ? ` · Barcode ${d.barcode}` : ""}</p>}
      <Segmented label="Measured per" value={d.unit} onChange={(u) => setD({ ...d, unit: u })} options={[{ value: "g", label: "per 100 g" }, { value: "ml", label: "per 100 ml" }]} />
      <div className="grid-2">
        {fields.map(([k, label]) => (
          <Field key={k} label={`${label} (g)`}>{(id) => (
            <input id={id} className="input num" inputMode="decimal" value={text[k]} placeholder={k === "sugar_g" || k === "salt_g" ? "Not on pack" : "0"} onChange={(e) => setText({ ...text, [k]: e.target.value })} />
          )}</Field>
        ))}
      </div>
      <p className="small">
        <span className="bold tnum">{draftKcal(values)} kcal</span> per {per}, worked out from these values
        {d.kcal_label != null && <span className="muted"> (label: {Math.round(d.kcal_label)} kcal)</span>}.
      </p>
      {warnings.map((w) => <Alert key={w} tone="warn">{w}</Alert>)}
      <Field label="Diet">{() => <OneOf label="Diet" value={diet} onChange={setDiet} options={DIETS} />}</Field>
      <Field label="Allergens on the pack">{() => <Picks label="Allergens" options={ALLERGENS} value={d.allergens} onChange={(a) => setD({ ...d, allergens: a })} />}</Field>
      <p className="xs muted">Sugar and salt let your health food rules apply to this food. Saved as one of your foods, so you can search for it and plans can use it.</p>
      {error && <Alert tone="bad">{error}</Alert>}
      <Button type="submit" block loading={busy}>Save and add</Button>
    </form>
  );
}
