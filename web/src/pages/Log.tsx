import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, ChefHat, Mic, MicOff, Search, ShoppingBasket, Star, Trash2, Type } from "../components/icons.tsx";
import { ScanPanel } from "../components/PackagedFood.tsx";
import { useOwnFoods } from "../lib/ownFoods.ts";
import type { OwnFoodRow } from "../lib/ownFoods.ts";
import { FOODS } from "@core/foods-data.ts";
import { addNutrients, nutrientsFor, roundNutrients, scaleNutrients, zeroNutrients } from "@core/nutrition.ts";
import type { FoodLike } from "@core/nutrition.ts";
import { MEAL_SLOTS } from "@core/planner.ts";
import { useFoodLogs, useUserId } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { callFunction, downscaleImage, uploadPrivate } from "../lib/api.ts";
import { fmt, SLOT_LABEL, slotForTime } from "../lib/format.ts";
import type { FoodLog, LoggedItem } from "../lib/types.ts";
import { Alert, Button, Card, Chip, Empty, Field, ProvenanceChip, Sheet, useToast } from "../components/ui.tsx";
import { useToday } from "./Today.tsx";
import { PageHeader } from "../components/brand.tsx";

type Mode = "photo" | "voice" | "text" | "search" | "scan" | "saved";

interface Draft {
  items: (LoggedItem & { originalAmount: number })[];
  method: FoodLog["input_method"];
  photoPath: string | null;
  confidence: number | null;
  question: string | null;
  description: string;
  edited: boolean;
}

interface Estimate {
  items: LoggedItem[];
  totals: unknown;
  overall_confidence: number;
  clarifying_question: string | null;
}

type SpeechRec = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };

function getRecognizer(): SpeechRec | null {
  const W = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

export function itemFromFood(f: FoodLike, amount: number): LoggedItem {
  return { name: f.name, food_key: f.key, amount, unit: f.unit, source: "food_table", nutrients: roundNutrients(nutrientsFor(f, amount)) };
}

export function draftTotals(items: LoggedItem[]) {
  return roundNutrients(items.reduce((acc, i) => addNutrients(acc, i.nutrients), zeroNutrients()));
}

export function LogPage() {
  const uid = useUserId();
  const today = useToday();
  const qc = useQueryClient();
  const toast = useToast();
  const [params] = useSearchParams();
  const initialSlot = params.get("slot");
  const [slot, setSlot] = useState<string>(initialSlot && (MEAL_SLOTS as readonly string[]).includes(initialSlot) ? initialSlot : slotForTime());
  const [mode, setMode] = useState<Mode>("photo");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [listening, setListening] = useState(false);
  const [query, setQuery] = useState("");
  const [saveAsMeal, setSaveAsMeal] = useState(false);
  const recRef = useRef<SpeechRec | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const logs = useFoodLogs(today);

  const custom = useOwnFoods();
  const saved = useQuery({
    queryKey: ["saved_meals", uid],
    enabled: !!uid,
    queryFn: async () => ((await supabase.from("saved_meals").select("*").eq("user_id", uid).order("use_count", { ascending: false })).data ?? []) as { id: string; name: string; items: LoggedItem[]; use_count: number }[],
  });
  const allFoods = useMemo(() => {
    const m = new Map<string, FoodLike & { aliases?: string[] }>(FOODS.map((f) => [f.key, f]));
    for (const f of custom.data ?? []) m.set(f.key, f);
    return m;
  }, [custom.data]);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return [...allFoods.values()].filter((f) => f.name.toLowerCase().includes(q) || f.aliases?.some((a) => a.toLowerCase().includes(q))).slice(0, 12);
  }, [query, allFoods]);

  useEffect(() => () => recRef.current?.stop(), []);

  function addFood(f: FoodLike, amount: number) {
    const item = itemFromFood(f, amount);
    if (draft) setDraft({ ...draft, items: [...draft.items, { ...item, originalAmount: amount }], edited: true });
    else openDraft([item], "manual");
  }

  function openDraft(items: LoggedItem[], method: Draft["method"], extra: Partial<Draft> = {}) {
    setDraft({ items: items.map((i) => ({ ...i, originalAmount: i.amount })), method, photoPath: null, confidence: null, question: null, description: "", edited: false, ...extra });
  }

  async function estimate(input: { text?: string; photo_path?: string }, method: Draft["method"]) {
    setBusy(true);
    setError(null);
    try {
      const r = await callFunction<Estimate>("estimate-food", { ...input, meal_slot: slot });
      if (!r.items.length) {
        setError("Couldn't recognise any food. Try describing it in words.");
        return;
      }
      openDraft(r.items, method, { photoPath: input.photo_path ?? null, confidence: r.overall_confidence, question: r.clarifying_question, description: input.text ?? "" });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const small = await downscaleImage(file);
      const path = await uploadPrivate("food-photos", uid, small);
      await estimate({ photo_path: path, text: text || undefined }, "photo");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  function toggleVoice() {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const rec = getRecognizer();
    if (!rec) {
      setError("Voice input isn't supported in this browser. Chrome on Android works best.");
      return;
    }
    rec.lang = "en-IN";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (e) => setText(Array.from(e.results).map((r) => r[0].transcript).join(" "));
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  function setAmount(idx: number, amount: number) {
    if (!draft) return;
    const items = draft.items.map((it, i) => {
      if (i !== idx || !(amount > 0)) return it;
      const f = it.food_key ? allFoods.get(it.food_key) : undefined;
      const nutrients = f ? roundNutrients(nutrientsFor(f, amount)) : roundNutrients(scaleNutrients(it.nutrients, amount / it.amount));
      return { ...it, amount, nutrients };
    });
    setDraft({ ...draft, items, edited: true });
  }

  async function save() {
    if (!draft || !draft.items.length) return;
    setBusy(true);
    const t = draftTotals(draft.items);
    const anyAi = draft.items.some((i) => i.source === "ai_estimate") || draft.method === "photo" || draft.method === "voice" || draft.method === "text";
    const items = draft.items.map(({ originalAmount: _o, ...rest }) => rest);
    const { error: err } = await supabase.from("food_logs").insert({
      user_id: uid,
      log_date: today,
      meal_slot: slot,
      input_method: draft.method,
      description: draft.description || items.map((i) => i.name).join(", ").slice(0, 300),
      photo_path: draft.photoPath,
      items,
      kcal: t.kcal, protein_g: t.protein_g, carbs_g: t.carbs_g, fat_g: t.fat_g, fibre_g: t.fibre_g,
      provenance: anyAi && !draft.edited ? "ai_estimate" : "self_reported",
      ai_confidence: draft.confidence,
      corrected: draft.edited,
    });
    if (!err && saveAsMeal) {
      await supabase.from("saved_meals").insert({ user_id: uid, name: items.map((i) => i.name.split(",")[0]).join(" + ").slice(0, 120), meal_slot: slot, items });
    }
    setBusy(false);
    if (err) return setError(err.message);
    setDraft(null);
    setText("");
    setSaveAsMeal(false);
    void qc.invalidateQueries({ queryKey: ["food_logs"] });
    void qc.invalidateQueries({ queryKey: ["saved_meals"] });
    toast(`${SLOT_LABEL[slot]} logged: ${fmt(t.kcal)} kcal`);
  }

  async function remove(log: FoodLog) {
    await supabase.from("food_logs").delete().eq("id", log.id);
    void qc.invalidateQueries({ queryKey: ["food_logs"] });
    toast("Entry deleted.", {
      label: "Undo",
      run: async () => {
        const { id: _id, ...rest } = log;
        await supabase.from("food_logs").insert({ ...rest, user_id: uid });
        void qc.invalidateQueries({ queryKey: ["food_logs"] });
      },
    });
  }

  const totals = draft ? draftTotals(draft.items) : null;
  const dayTotal = (logs.data ?? []).reduce((s, l) => s + Number(l.kcal), 0);

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Nourish" title="Log food" sub={<span className="tnum">{fmt(dayTotal)} kcal logged today</span>} />

      <div className="pill-row" role="group" aria-label="Meal">
        {MEAL_SLOTS.map((s) => <button key={s} className="pill" aria-pressed={s === slot} onClick={() => setSlot(s)}>{SLOT_LABEL[s]}</button>)}
      </div>

      <div className="grid-3">
        {([["photo", Camera, "Photo"], ["voice", Mic, "Voice"], ["text", Type, "Type"], ["search", Search, "Search"], ["scan", ShoppingBasket, "Packaged"], ["saved", Star, "Saved"]] as const).map(([m, Icon, label]) => (
          <button key={m} className="stat" style={{ alignItems: "center", cursor: "pointer", borderColor: mode === m ? "var(--primary)" : undefined }} aria-pressed={mode === m} onClick={() => setMode(m)}>
            <Icon size={22} aria-hidden style={{ color: "var(--primary)" }} /><span className="small bold">{label}</span>
          </button>
        ))}
      </div>

      <Card>
        {mode === "photo" && (
          <div className="stack">
            <p className="small muted">Take a photo of your plate. Add a note for anything hidden (e.g. "cooked in ghee", "2 phulkas under the curry").</p>
            <input className="input" placeholder="Optional note" value={text} onChange={(e) => setText(e.target.value)} />
            <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
            <Button onClick={() => fileRef.current?.click()} loading={busy}><Camera size={18} aria-hidden /> Take or choose a photo</Button>
          </div>
        )}
        {(mode === "voice" || mode === "text") && (
          <div className="stack">
            <Field label={mode === "voice" ? "Say what you ate" : "Describe what you ate"} hint="e.g. '2 idli with sambar and coconut chutney, filter coffee'">
              {(id) => <textarea id={id} className="input" value={text} onChange={(e) => setText(e.target.value)} />}
            </Field>
            <div className="row">
              {mode === "voice" && <Button variant="secondary" onClick={toggleVoice}>{listening ? <><MicOff size={18} aria-hidden /> Stop</> : <><Mic size={18} aria-hidden /> Speak</>}</Button>}
              <Button onClick={() => estimate({ text }, mode)} disabled={!text.trim()} loading={busy}>Estimate</Button>
            </div>
            {listening && <p className="small" aria-live="polite">Listening…</p>}
          </div>
        )}
        {mode === "search" && (
          <div className="stack">
            <input className="input" placeholder="Search foods, e.g. idli, toor dal, guava" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search foods" />
            <div className="list">
              {results.map((f) => (
                <button key={f.key} className="list-item" style={{ background: "none", border: 0, textAlign: "left", cursor: "pointer" }}
                  onClick={() => { addFood(f, f.unit === "pc" ? 1 : 100); setQuery(""); }}>
                  <span className="grow"><span className="title">{f.name}</span><br /><span className="xs muted">{Math.round(nutrientsFor(f, f.unit === "pc" ? 1 : 100).kcal)} kcal per {f.unit === "pc" ? "piece" : `100 ${f.unit}`}</span></span>
                </button>
              ))}
            </div>
          </div>
        )}
        {mode === "scan" && <ScanPanel ownFoods={custom.data ?? ([] as OwnFoodRow[])} onFood={addFood} />}
        {mode === "search" && <p className="xs muted"><Link to="/food/recipes"><ChefHat size={13} aria-hidden /> My recipes</Link>: build a dish from ingredients once, then log it by the serving.</p>}
        {mode === "saved" && (
          saved.data?.length ? (
            <div className="list">
              {saved.data.map((m) => (
                <button key={m.id} className="list-item" style={{ background: "none", border: 0, textAlign: "left", cursor: "pointer" }}
                  onClick={async () => { openDraft(m.items, "saved_meal"); await supabase.from("saved_meals").update({ use_count: m.use_count + 1 }).eq("id", m.id); }}>
                  <span className="grow title">{m.name}</span><span className="small tnum muted">{fmt(draftTotals(m.items).kcal)} kcal</span>
                </button>
              ))}
            </div>
          ) : <Empty illo="bowl" title="No saved meals yet">Tick "save as a meal" when logging something you eat often.</Empty>
        )}
        {error && <div style={{ marginTop: 12 }}><Alert tone="bad">{error}</Alert></div>}
      </Card>

      <section className="stack">
        <h2 className="section-title">Today</h2>
        {logs.data?.length ? MEAL_SLOTS.filter((s) => logs.data.some((l) => l.meal_slot === s)).map((s) => (
          <Card key={s} title={<h3>{SLOT_LABEL[s]}</h3>}>
            <div className="list">
              {logs.data.filter((l) => l.meal_slot === s).map((l) => (
                <div key={l.id} className="list-item">
                  <div className="grow">
                    <span className="title">{l.description || "Meal"}</span>
                    <div className="row xs muted"><span className="tnum">{fmt(l.kcal)} kcal · P {fmt(l.protein_g)} g</span><ProvenanceChip value={l.provenance} />{l.input_method === "plan" && <Chip>From plan</Chip>}</div>
                  </div>
                  <button className="icon-btn" aria-label={`Delete ${l.description ?? "entry"}`} onClick={() => remove(l)}><Trash2 size={17} aria-hidden /></button>
                </div>
              ))}
            </div>
          </Card>
        )) : <p className="muted small">Nothing logged yet today.</p>}
      </section>

      <Sheet open={!!draft} onClose={() => setDraft(null)} title={`Review · ${SLOT_LABEL[slot]}`}>
        {draft && totals && (
          <div className="stack">
            {draft.confidence != null && draft.confidence < 0.65 && <Alert tone="warn">These are rough estimates. Check the amounts, especially oil and portion sizes.</Alert>}
            {draft.question && <Alert tone="info" title="Quick check">{draft.question} Adjust the amounts below if needed.</Alert>}
            <div className="list">
              {draft.items.map((it, i) => (
                <div key={i} className="list-item" style={{ alignItems: "flex-start" }}>
                  <div className="grow stack" style={{ ["--gap" as string]: "4px" }}>
                    <span className="title">{it.name}</span>
                    <div className="row xs">
                      {it.source === "ai_estimate" ? <ProvenanceChip value="ai_estimate" /> : <Chip>Food table</Chip>}
                      {it.confidence != null && it.confidence < 0.6 && <Chip tone="warn">check</Chip>}
                      {it.household_measure && <span className="muted">{it.household_measure}</span>}
                    </div>
                    <span className="xs muted tnum">{fmt(it.nutrients.kcal)} kcal · P {fmt(it.nutrients.protein_g, 1)} · C {fmt(it.nutrients.carbs_g)} · F {fmt(it.nutrients.fat_g, 1)} · fibre {fmt(it.nutrients.fibre_g, 1)}</span>
                  </div>
                  <div className="row nowrap" style={{ gap: 6 }}>
                    <input className="input tnum" style={{ width: 78, minHeight: 40 }} inputMode="decimal" aria-label={`Amount of ${it.name}`} defaultValue={it.amount}
                      onBlur={(e) => setAmount(i, Number(e.target.value))} />
                    <span className="small muted">{it.unit === "pc" ? "pc" : it.unit}</span>
                    <button className="icon-btn" aria-label={`Remove ${it.name}`} onClick={() => setDraft({ ...draft, items: draft.items.filter((_, j) => j !== i), edited: true })}><Trash2 size={16} aria-hidden /></button>
                  </div>
                </div>
              ))}
            </div>
            <Field label="Add another item">{(id) => (
              <div className="stack">
                <input id={id} className="input" placeholder="Search foods" value={query} onChange={(e) => setQuery(e.target.value)} />
                {results.slice(0, 6).map((f) => (
                  <button key={f.key} className="btn secondary sm" onClick={() => { const amt = f.unit === "pc" ? 1 : 100; setDraft({ ...draft, items: [...draft.items, { ...itemFromFood(f, amt), originalAmount: amt }], edited: true }); setQuery(""); }}>{f.name}</button>
                ))}
              </div>
            )}</Field>
            <Card className="soft flat">
              <div className="row between"><span className="bold">Total</span><span className="bold tnum">{fmt(totals.kcal)} kcal</span></div>
              <span className="xs muted tnum">Protein {fmt(totals.protein_g)} g · Carbs {fmt(totals.carbs_g)} g · Fat {fmt(totals.fat_g)} g · Fibre {fmt(totals.fibre_g)} g</span>
            </Card>
            <label className="check"><input type="checkbox" checked={saveAsMeal} onChange={(e) => setSaveAsMeal(e.target.checked)} /><span>Save as a meal for next time</span></label>
            <Button block onClick={save} loading={busy} disabled={!draft.items.length}>Save to {SLOT_LABEL[slot]}</Button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
