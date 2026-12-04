// Kitchen: what's at home. Stock only changes when you say so: adding things, confirming a purchase,
// or confirming that a planned meal was cooked.
import { useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { addDays } from "@core/time.ts";
import { FOOD_INDEX } from "@core/foods-data.ts";
import { daysLeft, formatQty, mealUsage, SECTIONS, sectionFor } from "@core/grocery.ts";
import type { Section } from "@core/grocery.ts";
import type { FoodLike, FoodUnit } from "@core/nutrition.ts";
import { Camera, ChefHat, Mic, MicOff, Plus, Sparkles, Trash2 } from "../components/icons.tsx";
import { Alert, Button, Card, Empty, Loading, Sheet, useToast } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";
import { useUserId } from "../lib/hooks.ts";
import { callFunction, downscaleImage, uploadPrivate } from "../lib/api.ts";
import { shortDate } from "../lib/format.ts";
import { dictate, dictationSupported } from "../lib/dictation.ts";
import { shopUnit, uncookedMeals, useGroceryList, useKitchenActions, useKitchenSync, usePendingChanges } from "../lib/kitchen.ts";
import type { PantryRow } from "../lib/kitchen.ts";
import { parseItems } from "./Grocery.tsx";
import { useToday } from "./Today.tsx";

const SLOT: Record<string, string> = { breakfast: "Breakfast", mid_morning: "Mid-morning", lunch: "Lunch", evening: "Snack", dinner: "Dinner" };

let draftSeq = 0;
interface DraftItem { id: number; food: FoodLike | null; name: string; qty: string; unit: FoodUnit; expires_on: string }

function nowHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function Kitchen() {
  const today = useToday();
  const uid = useUserId();
  const toast = useToast();
  useKitchenSync();
  const { days, pantry, foods, loading, error } = useGroceryList(today, today, addDays(today, 1));
  const act = useKitchenActions(today);
  const pending = usePendingChanges();
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ items: DraftItem[]; source: "manual" | "voice" | "photo" } | null>(null);
  const [edit, setEdit] = useState<PantryRow | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const cooked = useMemo(() => uncookedMeals(days, today, nowHHMM()), [days, today]);
  const bySection = useMemo(() => {
    const m = new Map<Section, PantryRow[]>();
    for (const p of pantry ?? []) {
      const f = p.food_key ? foods?.get(p.food_key) ?? FOOD_INDEX.get(p.food_key) ?? null : null;
      const s = sectionFor(f, p.name);
      m.set(s, [...(m.get(s) ?? []), p]);
    }
    return m;
  }, [pantry, foods]);
  const expiring = (pantry ?? []).filter((p) => { const d = daysLeft(p.expires_on, today); return d != null && d <= 2; });


  const toDraft = (items: { food: FoodLike | null; name: string; quantity: number | null; unit: FoodUnit; expires_on?: string | null }[]): DraftItem[] =>
    items.map((i) => ({ id: draftSeq++, food: i.food, name: i.food?.name ?? i.name, unit: i.unit, expires_on: i.expires_on ?? "",
      qty: i.quantity == null ? "" : String(Math.round((i.quantity / shopUnit(i.unit).factor) * 100) / 100) }));

  function fromText(t: string, source: "manual" | "voice") {
    const items = parseItems(t);
    if (!items.length) return;
    setText("");
    setDraft({ items: toDraft(items), source });
  }

  async function readWithAi(input: { text?: string; photo_path?: string }, source: "voice" | "photo" | "manual") {
    setBusy(true);
    try {
      const r = await callFunction<{ items: { name: string; food_key: string | null; unit: FoodUnit; quantity: number | null; expires_on: string | null }[] }>("kitchen", { action: "parse", ...input });
      if (!r.items.length) return toast("Couldn't find any groceries in that.");
      setDraft({ source, items: toDraft(r.items.map((i) => ({ food: i.food_key ? foods?.get(i.food_key) ?? FOOD_INDEX.get(i.food_key) ?? null : null, name: i.name, quantity: i.quantity, unit: i.unit, expires_on: i.expires_on }))) });
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const path = await uploadPrivate("food-photos", uid, await downscaleImage(file));
      await readWithAi({ photo_path: path }, "photo");
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Food" title="Kitchen" sub="What's at home. Your grocery list leaves these out." />
      {pending > 0 && <Alert tone="info">{pending} change{pending === 1 ? "" : "s"} saved on this phone. {navigator.onLine ? "Syncing…" : "They sync when you're back online."}</Alert>}
      {error && !pantry && <Alert tone="bad" title="Couldn't load your kitchen">{(error as Error).message}</Alert>}

      {cooked.length > 0 && (
        <Card title="Did you cook these?">
          <p className="small muted" style={{ margin: "0 0 6px" }}>Confirm a meal to take its ingredients off your stock. Nothing is taken off until you do.</p>
          <div className="list">
            {cooked.slice(0, 4).map((m) => {
              const used = mealUsage(m.plan, m.slot).filter((u) => pantry?.some((p) => p.food_key === u.food_key && p.quantity != null));
              return (
                <div key={`${m.date}${m.slot}`} className="list-item">
                  <ChefHat size={20} aria-hidden />
                  <div className="grow">
                    <div className="bold">{m.title}</div>
                    <div className="small muted">
                      {m.date === today ? "Today" : "Yesterday"} · {SLOT[m.slot] ?? m.slot}
                      {used.length ? ` · uses ${used.slice(0, 3).map((u) => FOOD_INDEX.get(u.food_key)?.name.split(" (")[0] ?? u.food_key).join(", ")}${used.length > 3 ? "…" : ""}` : " · nothing counted at home"}
                    </div>
                  </div>
                  <Button size="sm" variant="secondary" onClick={async () => {
                    const r = await act.confirmCooked(m.date, m.slot, m.plan).catch((e: Error) => { toast(e.message); return null; });
                    if (r) toast(r === "queued" ? "Saved on this phone." : used.length ? "Stock updated." : "Noted.");
                  }}>Cooked</Button>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <Card title="Add to kitchen">
        <form className="row" style={{ gap: 8, flexWrap: "nowrap" }} onSubmit={(e) => { e.preventDefault(); fromText(text, "manual"); }}>
          <input className="input" list="kitchen-foods" value={text} onChange={(e) => setText(e.target.value)} placeholder="2 kg rice, 12 eggs, toor dal" aria-label="What's at home" style={{ flex: 1, minWidth: 0 }} />
          <datalist id="kitchen-foods">{[...FOOD_INDEX.values()].filter((f) => f.kind !== "dish").map((f) => <option key={f.key} value={f.name} />)}</datalist>
          <button type="submit" className="icon-btn" aria-label="Add" disabled={!text.trim()}><Plus size={18} aria-hidden /></button>
        </form>
        <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          {dictationSupported() && (
            <Button size="sm" variant="secondary" onClick={() => {
              if (listening) { stop.current?.(); return; }
              setListening(true);
              stop.current = dictate((t) => fromText(t, "voice"), () => setListening(false));
            }}>{listening ? <MicOff size={16} aria-hidden /> : <Mic size={16} aria-hidden />} {listening ? "Listening…" : "Say it"}</Button>
          )}
          <Button size="sm" variant="secondary" loading={busy} onClick={() => fileRef.current?.click()}><Camera size={16} aria-hidden /> Photo</Button>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden onChange={(e) => { void onPhoto(e.target.files?.[0]); e.target.value = ""; }} />
          {text.trim().length > 3 && <Button size="sm" variant="ghost" loading={busy} onClick={() => readWithAi({ text }, "manual")}><Sparkles size={16} aria-hidden /> Read with AI</Button>}
        </div>
        <p className="xs faint" style={{ margin: "8px 0 0" }}>Photo and AI reading need AI consent. You always check the list before it's saved.</p>
      </Card>

      {expiring.length > 0 && (
        <Alert tone="warn" title="Use soon">{expiring.map((p) => `${p.name} (${(daysLeft(p.expires_on, today) ?? 0) < 0 ? "expired" : daysLeft(p.expires_on, today) === 0 ? "today" : `${daysLeft(p.expires_on, today)} d`})`).join(", ")}</Alert>
      )}

      {loading ? <Loading /> : !pantry?.length ? (
        <Card><Empty illo="basket" title="Nothing recorded yet" action={<Link className="btn secondary" to="/food/grocery">Open grocery list</Link>}>
          Add what's in your kitchen, or confirm a purchase from the grocery list. You don't have to count everything: an item without an amount just means "we have it".
        </Empty></Card>
      ) : (
        SECTIONS.filter((s) => bySection.has(s.key)).map((s) => (
          <Card key={s.key} title={s.label}>
            <div className="list">
              {bySection.get(s.key)!.map((p) => {
                const f = p.food_key ? foods?.get(p.food_key) ?? FOOD_INDEX.get(p.food_key) ?? null : null;
                const d = daysLeft(p.expires_on, today);
                return (
                  <button key={p.id} className="list-item list-link" style={{ all: "unset", display: "flex", alignItems: "center", gap: 12, padding: "12px 0", cursor: "pointer", width: "100%", borderBottom: "1px solid var(--border)" }} onClick={() => setEdit(p)}>
                    <span className="grow">{p.name}</span>
                    {d != null && <span className={`chip ${d < 0 ? "bad" : d <= 2 ? "warn" : ""}`}>{d < 0 ? "expired" : d === 0 ? "use today" : `${d} d left`}</span>}
                    <span className="tnum small bold">{p.quantity == null ? "have" : p.quantity <= 0 ? "out" : formatQty(p.quantity, f, p.unit)}</span>
                  </button>
                );
              })}
            </div>
          </Card>
        ))
      )}

      <DraftSheet draft={draft} today={today} onChange={(items) => draft && setDraft({ ...draft, items })} onClose={() => setDraft(null)} onSave={async () => {
        if (!draft) return;
        const items = draft.items.filter((i) => i.name.trim()).map((i) => {
          const q = Number(i.qty);
          return { food: i.food, name: i.name.trim(), unit: i.unit, quantity: i.qty !== "" && Number.isFinite(q) && q > 0 ? q * shopUnit(i.unit).factor : null, expires_on: i.expires_on || null };
        });
        try {
          const r = await act.stockAdd(items, draft.source);
          setDraft(null);
          toast(r === "queued" ? "Saved on this phone; it syncs when you're online." : `Added ${items.length} item${items.length === 1 ? "" : "s"}. Your grocery list is updated.`);
        } catch (e) {
          toast((e as Error).message);
        }
      }} />

      <EditSheet row={edit} today={today} onClose={() => setEdit(null)}
        onSave={async (patch) => { await act.stockUpdate(edit!.id, patch); setEdit(null); toast("Saved."); }}
        onDelete={async () => { await act.stockDelete(edit!.id); setEdit(null); toast("Removed from the kitchen."); }} />
    </div>
  );
}

function DraftSheet({ draft, today, onChange, onClose, onSave }: { draft: { items: DraftItem[] } | null; today: string; onChange: (items: DraftItem[]) => void; onClose: () => void; onSave: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const items = draft?.items ?? [];
  const set = (id: number, patch: Partial<DraftItem>) => onChange(items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  return (
    <Sheet open={!!draft} onClose={onClose} title="Check before saving">
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>Leave the amount empty if you just want to mark it as "we have it".</p>
        {items.map((i) => {
          const u = shopUnit(i.unit);
          return (
            <div key={i.id} className="stack" style={{ gap: 6, paddingBottom: 10, borderBottom: "1px solid var(--border)" }}>
              <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
                <input className="input" value={i.name} aria-label="Item" onChange={(e) => set(i.id, { name: e.target.value, food: null })} style={{ minHeight: 40, flex: 1, minWidth: 0 }} />
                <button className="icon-btn" aria-label={`Remove ${i.name}`} onClick={() => onChange(items.filter((x) => x.id !== i.id))}><Trash2 size={16} aria-hidden /></button>
              </div>
              <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
                <input className="input" type="number" inputMode="decimal" min={0} step={u.step} placeholder="amount" aria-label={`Amount in ${u.label}`} value={i.qty} onChange={(e) => set(i.id, { qty: e.target.value })} style={{ minHeight: 40, flex: 1, minWidth: 0, maxWidth: 110 }} />
                <span className="small muted">{u.label}</span>
                <input className="input" type="date" min={today} aria-label="Use by (optional)" value={i.expires_on} onChange={(e) => set(i.id, { expires_on: e.target.value })} style={{ minHeight: 40, flex: 1, minWidth: 0 }} />
              </div>
              {!i.food && <span className="xs faint">Not in the food list: saved by name, so the grocery list can't match it to recipes.</span>}
            </div>
          );
        })}
        <Button block loading={busy} disabled={!items.length} onClick={async () => { setBusy(true); try { await onSave(); } finally { setBusy(false); } }}>Save {items.length} item{items.length === 1 ? "" : "s"}</Button>
      </div>
    </Sheet>
  );
}

function EditSheet({ row, today, onClose, onSave, onDelete }: { row: PantryRow | null; today: string; onClose: () => void; onSave: (p: Partial<PantryRow>) => Promise<void>; onDelete: () => Promise<void> }) {
  return (
    <Sheet open={!!row} onClose={onClose} title={row?.name ?? ""}>
      {row && <EditForm key={row.id} row={row} today={today} onSave={onSave} onDelete={onDelete} />}
    </Sheet>
  );
}

function EditForm({ row, today, onSave, onDelete }: { row: PantryRow; today: string; onSave: (p: Partial<PantryRow>) => Promise<void>; onDelete: () => Promise<void> }) {
  const u = shopUnit(row.unit);
  const [qty, setQty] = useState(row.quantity == null ? "" : String(Math.round((row.quantity / u.factor) * 100) / 100));
  const [exp, setExp] = useState(row.expires_on ?? "");
  const [price, setPrice] = useState(row.price_per_unit != null ? String(row.price_per_unit) : "");
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack">
      <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
        <label className="small muted" htmlFor="k-qty" style={{ minWidth: 70 }}>Have</label>
        <input id="k-qty" className="input" type="number" inputMode="decimal" min={0} step={u.step} placeholder="not counted" value={qty} onChange={(e) => setQty(e.target.value)} style={{ minHeight: 40, flex: 1, minWidth: 0 }} />
        <span className="small muted">{u.label}</span>
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
        <label className="small muted" htmlFor="k-exp" style={{ minWidth: 70 }}>Use by</label>
        <input id="k-exp" className="input" type="date" min={addDays(today, -30)} value={exp} onChange={(e) => setExp(e.target.value)} style={{ minHeight: 40, flex: 1, minWidth: 0 }} />
      </div>
      {row.food_key && (
        <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
          <label className="small muted" htmlFor="k-price" style={{ minWidth: 70 }}>Price</label>
          <input id="k-price" className="input" type="number" inputMode="decimal" min={0} placeholder="optional" value={price} onChange={(e) => setPrice(e.target.value)} style={{ minHeight: 40, flex: 1, minWidth: 0 }} />
          <span className="small muted">₹/{u.label}</span>
        </div>
      )}
      {row.price_updated_at && <span className="xs faint">Price from {shortDate(row.price_updated_at.slice(0, 10))}.</span>}
      <Button block loading={busy} onClick={async () => {
        setBusy(true);
        try {
          const q = Number(qty), p = Number(price);
          await onSave({
            quantity: qty === "" ? null : Math.max(0, q) * u.factor, expires_on: exp || null,
            ...(row.food_key ? { price_per_unit: price === "" ? null : p > 0 ? p : null, price_updated_at: price === "" ? row.price_updated_at : new Date().toISOString() } : {}),
          });
        } finally {
          setBusy(false);
        }
      }}>Save</Button>
      <Button block variant="ghost" onClick={onDelete}><Trash2 size={16} aria-hidden /> Used up / remove</Button>
    </div>
  );
}
