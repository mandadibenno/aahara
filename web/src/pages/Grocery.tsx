// Shop: the grocery list worked out from the meal plans, minus what's already in the kitchen.
// Everything on it is calculated; you decide what goes in the cart, and only a confirmed purchase
// changes the kitchen stock.
import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays } from "@core/time.ts";
import { buyText } from "@core/planner.ts";
import { FOODS } from "@core/foods-data.ts";
import { formatQty, resolveFood, SECTIONS, splitItems, toBase } from "@core/grocery.ts";
import type { GroceryLine, GroceryList } from "@core/grocery.ts";
import type { FoodLike } from "@core/nutrition.ts";
import { Check, ChevronRight, Mic, MicOff, Plus, Share2, ShoppingBasket, Sparkles, Trash2 } from "../components/icons.tsx";
import { Alert, Button, Card, Empty, Loading, Ring, Sheet, Switch, useToast } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";
import { useUserId } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { callFunction } from "../lib/api.ts";
import { shortDate } from "../lib/format.ts";
import { dictate, dictationSupported } from "../lib/dictation.ts";
import { shopUnit, useGroceryList, useKitchenActions, useKitchenSync, usePendingChanges } from "../lib/kitchen.ts";
import { useToday } from "./Today.tsx";

export { buyText };

type When = "today" | "tomorrow" | "3days" | "week" | "custom";
const WHEN: { value: When; label: string }[] = [
  { value: "today", label: "Today" }, { value: "tomorrow", label: "Tomorrow" }, { value: "3days", label: "3 days" },
  { value: "week", label: "Week" }, { value: "custom", label: "Custom" },
];
const SLOT: Record<string, string> = { breakfast: "Breakfast", mid_morning: "Mid-morning", lunch: "Lunch", evening: "Snack", dinner: "Dinner" };

function rangeFor(when: When, today: string, custom: [string, string]): [string, string] {
  switch (when) {
    case "today": return [today, today];
    case "tomorrow": return [addDays(today, 1), addDays(today, 1)];
    case "3days": return [today, addDays(today, 2)];
    case "week": return [today, addDays(today, 6)];
    case "custom": return custom[1] >= custom[0] ? custom : [custom[0], custom[0]];
  }
}

const dayWord = (d: string, today: string) => (d === today ? "Today" : d === addDays(today, 1) ? "Tomorrow" : shortDate(d));

export function Grocery() {
  const today = useToday();
  const toast = useToast();
  useKitchenSync();
  const [params, setParams] = useSearchParams();
  const when = (WHEN.some((w) => w.value === params.get("when")) ? params.get("when") : "tomorrow") as When;
  const [custom, setCustom] = useState<[string, string]>([today, addDays(today, 3)]);
  const [from, to] = rangeFor(when, today, custom);
  const { list, foods, rows, days, loading, error } = useGroceryList(today, from, to);
  const act = useKitchenActions(today);
  const pending = usePendingChanges();
  const [open, setOpen] = useState<string | null>(null);
  const [swapFor, setSwapFor] = useState<GroceryLine | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [showHome, setShowHome] = useState(false);

  // ?swap=food_key opens the alternatives for that ingredient (from the assistant or a notification).
  const swapKey = params.get("swap");
  const swapLine = useMemo(() => (swapKey && list ? [...list.lines, ...list.at_home, ...list.set_aside].find((l) => l.food_key === swapKey) ?? null : null), [swapKey, list]);
  const activeSwap = swapFor ?? swapLine;

  const setWhen = (w: When) => setParams((p) => { p.set("when", w); p.delete("swap"); return p; }, { replace: true });

  async function change(line: GroceryLine, patch: Parameters<typeof act.setLine>[1], done?: string) {
    try {
      const r = await act.setLine(line, patch, to);
      if (done) toast(r === "queued" ? `${done} Saved on this phone; it syncs when you're online.` : done);
    } catch (e) {
      toast((e as Error).message);
    }
  }

  async function share(l: GroceryList) {
    const text = SECTIONS.map((s) => {
      const rows = l.lines.filter((x) => x.section === s.key && x.status === "open");
      return rows.length ? `${s.label}\n${rows.map((x) => `• ${x.name}${x.buy_label ? `: ${x.buy_label}` : ""}`).join("\n")}` : "";
    }).filter(Boolean).join("\n\n");
    const full = `Grocery list ${from === to ? shortDate(from) : `${shortDate(from)}–${shortDate(to)}`}\n\n${text}`;
    if (navigator.share) await navigator.share({ text: full }).catch(() => undefined);
    else {
      await navigator.clipboard.writeText(full);
      toast("List copied. Paste it into WhatsApp or notes.");
    }
  }

  const cart = list?.lines.filter((l) => l.status === "in_cart") ?? [];
  const total = (list?.to_buy ?? 0) + (list?.in_cart ?? 0);

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Kitchen" title="Grocery" sub={from === to ? dayWord(from, today) : `${shortDate(from)} – ${shortDate(to)}`}
        actions={list && list.lines.length > 0 ? <button className="icon-btn no-print" onClick={() => share(list)} aria-label="Share list"><Share2 size={18} aria-hidden /></button> : undefined} />

      <div className="pill-row no-print" role="group" aria-label="Shopping for">
        {WHEN.map((w) => <button key={w.value} className="pill" aria-pressed={when === w.value} onClick={() => setWhen(w.value)}>{w.label}</button>)}
      </div>
      {when === "custom" && (
        <div className="row" style={{ gap: 8 }}>
          <input className="input" type="date" aria-label="From" value={custom[0]} min={today} onChange={(e) => setCustom([e.target.value, custom[1]])} />
          <input className="input" type="date" aria-label="To" value={custom[1]} min={custom[0]} max={addDays(custom[0], 13)} onChange={(e) => setCustom([custom[0], e.target.value])} />
        </div>
      )}

      {pending > 0 && <Alert tone="info">{pending} change{pending === 1 ? "" : "s"} saved on this phone. {navigator.onLine ? "Syncing…" : "They sync when you're back online."}</Alert>}
      {error && !list && <Alert tone="bad" title="Couldn't load the list">{(error as Error).message}</Alert>}

      {loading || !list ? <Loading /> : (
        <>
          <Card>
            <div className="row" style={{ gap: 16, alignItems: "center" }}>
              <Ring value={list.in_cart} max={Math.max(1, total)} size={84} stroke={9} label={`${list.in_cart} of ${total} in the cart`}>
                <span className="bold tnum">{list.in_cart}/{total}</span>
              </Ring>
              <div className="grow stack" style={{ gap: 4 }}>
                <div className="bold">{list.to_buy === 0 && total > 0 ? "Everything's in the cart" : total === 0 ? "Nothing to buy" : `${list.to_buy} to buy`}</div>
                <div className="small muted">
                  {list.days_planned.length ? `From ${list.days_planned.length} planned day${list.days_planned.length === 1 ? "" : "s"}, minus what's at home.` : "No meal plan in these dates yet."}
                </div>
                {list.budget && (
                  <div className="small">
                    About <span className="bold tnum">₹{list.budget.amount.toLocaleString("en-IN")}</span>
                    <span className="muted"> · prices known for {list.budget.priced} of {list.budget.of}</span>
                  </div>
                )}
              </div>
            </div>
          </Card>

          <QuickAdd onAdd={async (items) => {
            let queued = false;
            for (const i of items) if ((await act.addItem(i, rows ?? [])) === "queued") queued = true;
            toast(`Added ${items.map((i) => i.food?.name ?? i.name).join(", ")}.${queued ? " Saved on this phone." : ""}`);
          }} />

          {!list.lines.length && !list.at_home.length ? (
            <Card><Empty illo="basket" title={list.days_planned.length ? "Nothing to buy" : "No plans in these dates"} action={<Link className="btn secondary" to="/food">Go to plans</Link>}>
              The list is made from your household's meal plans, with a little extra on fresh produce. Add anything else above.
            </Empty></Card>
          ) : (
            SECTIONS.filter((s) => list.lines.some((l) => l.section === s.key)).map((s) => (
              <Card key={s.key} title={s.label}>
                <div className="list">
                  {list.lines.filter((l) => l.section === s.key).map((l) => (
                    <LineRow key={l.key} line={l} today={today} expanded={open === l.key} foods={foods}
                      onToggleOpen={() => setOpen(open === l.key ? null : l.key)}
                      onCart={() => change(l, { status: l.status === "in_cart" ? "open" : "in_cart" })}
                      onQty={(q) => change(l, { qty_override: q }, "Quantity updated.")}
                      onUnavailable={() => change(l, { status: l.status === "unavailable" ? "open" : "unavailable" })}
                      onNext={() => change(l, { hold_until: addDays(today, 1) }, `${l.name} moved to the next list.`)}
                      onRemove={async () => {
                        if (l.key.startsWith("m:") && l.manual_row_id) { await act.removeItem(l.manual_row_id); toast(`Removed ${l.name}.`); }
                        else await change(l, { status: "removed" }, `${l.name} won't be on this list. It's under "Set aside" if you change your mind.`);
                      }}
                      onAlternatives={() => setSwapFor(l)} />
                  ))}
                </div>
              </Card>
            ))
          )}

          {list.at_home.length > 0 && (
            <Card title={`At home · ${list.at_home.length}`} action={<button className="btn ghost sm" onClick={() => setShowHome(!showHome)}>{showHome ? "Hide" : "Show"}</button>}>
              <p className="small muted" style={{ margin: 0 }}>Planned ingredients your kitchen stock already covers.</p>
              {showHome && <div className="list">{list.at_home.map((l) => (
                <div key={l.key} className="list-item">
                  <span className="grow">{l.name}</span>
                  <span className="small muted tnum">needs {formatQty(l.needed, foods?.get(l.food_key ?? "") ?? null, l.unit)}</span>
                </div>
              ))}</div>}
            </Card>
          )}

          {list.set_aside.length > 0 && (
            <Card title={`Set aside · ${list.set_aside.length}`}>
              <div className="list">{list.set_aside.map((l) => (
                <div key={l.key} className="list-item">
                  <span className="grow">{l.name}<div className="small muted">{l.held ? "Moved to the next list" : "Removed from this list"}</div></span>
                  <button className="btn ghost sm" onClick={() => change(l, { status: "open", hold_until: null }, `${l.name} is back on the list.`)}>Put back</button>
                </div>
              ))}</div>
            </Card>
          )}

          <TomorrowCard days={days} today={today} when={when} onOpen={() => setWhen("tomorrow")} />
          <ReminderCard />

          {cart.length > 0 && (
            <div style={{ position: "sticky", bottom: "calc(var(--nav-h, 72px) + 12px)", zIndex: 5 }} className="no-print">
              <Button block onClick={() => setFinishing(true)}><Check size={18} aria-hidden /> Finish shopping · {cart.length} in the cart</Button>
            </div>
          )}

          <FinishSheet open={finishing} onClose={() => setFinishing(false)} list={list}
            onConfirm={async (bought, putBack) => {
              try {
                const r = await act.confirmPurchase(bought);
                for (const l of putBack) await act.setLine(l, { status: "open", hold_until: null }, to);
                setFinishing(false);
                toast(r === "queued" ? "Saved on this phone. Your kitchen updates when you're online." : `Added ${bought.filter((b) => b.line.food_key).length} item${bought.length === 1 ? "" : "s"} to your kitchen.`);
              } catch (e) {
                toast((e as Error).message);
              }
            }} />
        </>
      )}

      <AlternativesSheet line={activeSwap} from={from} to={to} onClose={() => { setSwapFor(null); if (swapKey) setParams((p) => { p.delete("swap"); return p; }, { replace: true }); }} />
    </div>
  );
}

function LineRow({ line, today, expanded, foods, onToggleOpen, onCart, onQty, onUnavailable, onNext, onRemove, onAlternatives }: {
  line: GroceryLine; today: string; expanded: boolean; foods: Map<string, FoodLike> | undefined;
  onToggleOpen: () => void; onCart: () => void; onQty: (q: number | null) => void; onUnavailable: () => void; onNext: () => void; onRemove: () => void; onAlternatives: () => void;
}) {
  const u = shopUnit(line.unit);
  const [qty, setQty] = useState(line.buy > 0 ? String(Math.round((line.buy / u.factor) * 100) / 100) : "");
  const inCart = line.status === "in_cart";
  const off = line.status === "unavailable";
  const food = line.food_key ? foods?.get(line.food_key) ?? null : null;
  return (
    <div className="list-item" style={{ flexWrap: "wrap", alignItems: "center" }}>
      <button className="tick" aria-pressed={inCart} aria-label={`${line.name}: ${inCart ? "in the cart" : "not in the cart"}`} onClick={onCart}><Check size={16} aria-hidden /></button>
      <button className="grow" onClick={onToggleOpen} aria-expanded={expanded}
        style={{ all: "unset", cursor: "pointer", flex: 1, minWidth: 0, opacity: inCart || off ? 0.55 : 1 }}>
        <div className="bold" style={{ textDecoration: inCart ? "line-through" : "none" }}>{line.name}</div>
        <div className="small muted">
          {off ? "Not available" : line.meals.length ? `For ${line.meals.length} meal${line.meals.length === 1 ? "" : "s"}` : "Added by you"}
          {line.at_home > 0 && line.short > 0 ? ` · some at home` : ""}
        </div>
      </button>
      <span className="row" style={{ gap: 6 }}>
        {line.estimated && !line.by_you && <span className="chip ai" title="Worked out from the recipe (e.g. rotis to atta), so it's an estimate">est.</span>}
        <span className="tnum bold small">{line.buy_label || "some"}</span>
        <ChevronRight size={16} aria-hidden style={{ transform: expanded ? "rotate(90deg)" : "none", transition: "transform 200ms" }} />
      </span>
      {expanded && (
        <div className="stack" style={{ width: "100%", gap: 10, paddingTop: 8 }}>
          {line.meals.length > 0 && (
            <div className="small">
              {line.meals.map((m) => <div key={`${m.date}${m.slot}${m.dish}`} className="muted">{dayWord(m.date, today)} · {SLOT[m.slot] ?? m.slot}: {m.dish}</div>)}
              <div className="muted" style={{ marginTop: 4 }}>
                Needed {formatQty(line.needed, food, line.unit)}{line.at_home > 0 ? `, ${formatQty(line.at_home, food, line.unit)} at home` : ""}.
              </div>
            </div>
          )}
          <div className="row" style={{ gap: 8 }}>
            <label className="small muted" htmlFor={`q-${line.key}`}>Buy</label>
            <input id={`q-${line.key}`} className="input" type="number" inputMode="decimal" min={0} step={u.step} value={qty} placeholder="some"
              style={{ maxWidth: 110, minHeight: 40 }} onChange={(e) => setQty(e.target.value)} />
            <span className="small muted">{u.label}</span>
            <button className="btn secondary sm" onClick={() => onQty(qty === "" ? null : Math.max(0, Number(qty)) * u.factor)}>Save</button>
            {line.by_you && line.key.startsWith("f:") && <button className="btn ghost sm" onClick={() => onQty(null)}>Use suggested</button>}
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button className="btn ghost sm" onClick={onUnavailable}>{off ? "Available again" : "Unavailable"}</button>
            {line.food_key && line.meals.length > 0 && <button className="btn ghost sm" onClick={onAlternatives}><Sparkles size={14} aria-hidden /> Alternatives</button>}
            <button className="btn ghost sm" onClick={onNext}>Next list</button>
            <button className="btn ghost sm" onClick={onRemove}><Trash2 size={14} aria-hidden /> Remove</button>
          </div>
        </div>
      )}
    </div>
  );
}

type NewItem = { food: FoodLike | null; name: string; quantity: number | null; unit: "g" | "ml" | "pc" };

/** "eggs 12, 1 kg onions, dish soap" typed or said. Unknown things are added by name. */
export function parseItems(text: string): NewItem[] {
  return splitItems(text).filter((s) => s.name.trim()).map((s) => {
    const food = resolveFood(s.name, FOODS) as FoodLike | null;
    // A bare number means pieces ("eggs 12", "bananas 6"); foods sold by weight convert when a piece weight is known.
    const qty = s.qty != null ? (s.unit ? toBase(s.qty, s.unit, food) : food?.unit === "pc" || !food ? s.qty : toBase(s.qty, "pc", food)) : null;
    return { food, name: s.name.trim().slice(0, 80), quantity: qty == null ? null : Math.round(qty * 10) / 10, unit: food?.unit ?? (s.unit === "ml" || s.unit === "l" ? "ml" : s.unit === "g" || s.unit === "kg" ? "g" : "pc") };
  });
}

function QuickAdd({ onAdd }: { onAdd: (items: NewItem[]) => Promise<void> }) {
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const names = useMemo(() => FOODS.filter((f) => f.kind !== "dish").map((f) => f.name), []);
  async function submit(t = text) {
    const items = parseItems(t);
    if (!items.length) return;
    setText("");
    await onAdd(items);
  }
  return (
    <form className="row no-print" style={{ gap: 8, flexWrap: "nowrap" }} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <input className="input" list="grocery-foods" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add: eggs 12, 1 kg onions, soap" aria-label="Add to the list" style={{ flex: 1, minWidth: 0 }} />
      <datalist id="grocery-foods">{names.map((n) => <option key={n} value={n} />)}</datalist>
      {dictationSupported() && (
        <button type="button" className="icon-btn" aria-label={listening ? "Stop listening" : "Say what to add"} onClick={() => {
          if (listening) { stop.current?.(); return; }
          setListening(true);
          stop.current = dictate((t) => { setText(t); void submit(t); }, () => setListening(false));
        }}>{listening ? <MicOff size={18} aria-hidden /> : <Mic size={18} aria-hidden />}</button>
      )}
      <button type="submit" className="icon-btn" aria-label="Add" disabled={!text.trim()}><Plus size={18} aria-hidden /></button>
    </form>
  );
}

type OnConfirm = (bought: { line: GroceryLine; qty: number; price: number | null }[], putBack: GroceryLine[]) => Promise<void>;

function FinishSheet({ open, onClose, list, onConfirm }: { open: boolean; onClose: () => void; list: GroceryList; onConfirm: OnConfirm }) {
  return (
    <Sheet open={open} onClose={onClose} title="Finish shopping">
      {open && <FinishForm list={list} onConfirm={onConfirm} />}
    </Sheet>
  );
}

function FinishForm({ list, onConfirm }: { list: GroceryList; onConfirm: OnConfirm }) {
  const cart = list.lines.filter((l) => l.status === "in_cart");
  const missed = list.lines.filter((l) => l.status === "unavailable");
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(cart.map((l) => [l.key, l.buy > 0 ? String(Math.round((l.buy / shopUnit(l.unit).factor) * 100) / 100) : ""])));
  const [price, setPrice] = useState<Record<string, string>>(() =>
    Object.fromEntries(cart.map((l) => [l.key, l.price_per_unit != null ? String(l.price_per_unit) : ""])));
  const [putBack, setPutBack] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>Check what you actually bought. These amounts are added to your kitchen. Prices are optional and only used for your own estimates.</p>
        {cart.map((l) => {
          const u = shopUnit(l.unit);
          return (
            <div key={l.key} className="stack" style={{ gap: 6, paddingBottom: 10, borderBottom: "1px solid var(--border)" }}>
              <div className="bold">{l.name}</div>
              <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
                <input className="input" type="number" inputMode="decimal" min={0} step={u.step} aria-label={`${l.name} bought, in ${u.label}`} placeholder="qty"
                  value={qty[l.key] ?? ""} onChange={(e) => setQty({ ...qty, [l.key]: e.target.value })} style={{ minHeight: 40, flex: 1, minWidth: 0 }} />
                <span className="small muted">{u.label}</span>
                {l.food_key && <>
                  <input className="input" type="number" inputMode="decimal" min={0} aria-label={`${l.name} price per ${u.label}`} placeholder="₹ optional"
                    value={price[l.key] ?? ""} onChange={(e) => setPrice({ ...price, [l.key]: e.target.value })} style={{ minHeight: 40, flex: 1, minWidth: 0 }} />
                  <span className="small muted">₹/{u.label}</span>
                </>}
              </div>
            </div>
          );
        })}
        {missed.length > 0 && <Switch checked={putBack} onChange={setPutBack} label={`Put ${missed.length} unavailable item${missed.length === 1 ? "" : "s"} back on the next list`} description={missed.map((l) => l.name).join(", ")} />}
        <p className="small muted" style={{ margin: 0 }}>Items you didn't tick stay on your list.</p>
        <Button block loading={busy} onClick={async () => {
          setBusy(true);
          try {
            await onConfirm(cart.map((l) => {
              const u = shopUnit(l.unit);
              const q = Number(qty[l.key]);
              const p = price[l.key] === "" || price[l.key] == null ? null : Number(price[l.key]);
              return { line: l, qty: Number.isFinite(q) && q > 0 ? q * u.factor : 0, price: p != null && Number.isFinite(p) && p > 0 ? p : null };
            }), putBack ? missed : []);
          } finally {
            setBusy(false);
          }
        }}><ShoppingBasket size={18} aria-hidden /> Confirm purchase</Button>
      </div>
  );
}

interface Alternatives { from: string; per_label?: string; ai: boolean; not_suggested?: { food_key: string; name: string; reason: string }[]; options: { food_key: string; name: string; amount_label: string; at_home: boolean; reason: string | null }[] }

function AlternativesSheet({ line, from, to, onClose }: { line: GroceryLine | null; from: string; to: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const uid = useUserId();
  const alts = useQuery({
    queryKey: ["alternatives", uid, line?.food_key],
    enabled: !!line?.food_key,
    queryFn: () => callFunction<Alternatives>("kitchen", { action: "alternatives", food_key: line!.food_key }),
    staleTime: 10 * 60_000,
  });
  const [busy, setBusy] = useState<string | null>(null);
  async function use(key: string, name: string) {
    if (!line?.food_key) return;
    setBusy(key);
    try {
      const r = await callFunction<{ days: number; places: number }>("kitchen", { action: "swap", food_key: line.food_key, to_key: key, from, to });
      await qc.invalidateQueries({ queryKey: ["kitchen"] });
      void qc.invalidateQueries({ queryKey: ["plans"] });
      toast(r.places ? `${name} is in your plan now (${r.places} place${r.places === 1 ? "" : "s"}, ${r.days} day${r.days === 1 ? "" : "s"}). Nutrition updated.` : "Nothing in these dates used it.");
      onClose();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <Sheet open={!!line} onClose={onClose} title={line ? `Instead of ${line.name}` : "Alternatives"}>
      {alts.isLoading ? <Loading /> : alts.error ? <Alert tone="bad">{(alts.error as Error).message}</Alert> : !alts.data?.options.length ? (
        <>
          <p className="muted">No stand-in suits everyone's diet, allergies and health here.</p>
          <HeldBack items={alts.data?.not_suggested} />
        </>
      ) : (
        <div className="stack">
          <p className="small muted" style={{ margin: 0 }}>
            Only options that fit everyone's diet, allergies and health food rules. Amounts match the protein{alts.data.per_label ? ` of ${alts.data.per_label}` : ""}. Choosing one changes the plan from {shortDate(from)} to {shortDate(to)}, its nutrition and this list.
          </p>
          {alts.data.options.map((o) => (
            <div key={o.food_key} className="list-item">
              <div className="grow">
                <div className="bold">{o.name} {o.at_home && <span className="chip good">at home</span>}</div>
                <div className="small muted">{o.amount_label}{o.reason ? ` · ${o.reason}` : ""}</div>
              </div>
              <Button size="sm" variant="secondary" loading={busy === o.food_key} disabled={!!busy} onClick={() => use(o.food_key, o.name)}>Use</Button>
            </div>
          ))}
          {alts.data.ai && <p className="xs faint" style={{ margin: 0 }}>Order and reasons suggested by AI from the safe options above.</p>}
          <HeldBack items={alts.data.not_suggested} />
        </div>
      )}
    </Sheet>
  );
}

/** Close matches left out for health reasons, so a missing option isn't a mystery. */
function HeldBack({ items }: { items?: { food_key: string; name: string; reason: string }[] }) {
  if (!items?.length) return null;
  return (
    <div className="small" style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
      <div className="muted" style={{ marginBottom: 4 }}>Not suggested</div>
      {items.map((h) => <div key={h.food_key}><span className="faint">{h.name.split(/[,(]/)[0].trim()}</span> <span className="muted">· {h.reason}</span></div>)}
    </div>
  );
}

function TomorrowCard({ days, today, when, onOpen }: { days: { date: string; plan: { meals: { slot: string; title: string }[] } }[] | undefined; today: string; when: When; onOpen: () => void }) {
  const tomorrow = addDays(today, 1);
  const plan = days?.find((d) => d.date === tomorrow)?.plan;
  if (!plan || when === "tomorrow") return null;
  return (
    <Card title="Tomorrow's meals" action={<button className="btn ghost sm" onClick={onOpen}>Its list</button>}>
      <div className="small">{plan.meals.map((m) => <div key={m.slot}><span className="muted">{SLOT[m.slot] ?? m.slot}:</span> {m.title}</div>)}</div>
    </Card>
  );
}

/** The evening reminder: "Your grocery list for tomorrow is ready." Sent only when there's something to buy. */
function ReminderCard() {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const r = useQuery({
    queryKey: ["reminders", uid, "grocery"],
    enabled: !!uid,
    queryFn: async () => (await supabase.from("reminders").select("id, enabled, schedule").eq("user_id", uid).eq("kind", "grocery").order("created_at").limit(1)).data?.[0] ?? null,
  });
  const time = (r.data?.schedule as { times?: string[] } | undefined)?.times?.[0] ?? "19:00";
  async function save(enabled: boolean, t = time) {
    const schedule = { times: [t] };
    const res = r.data
      ? await supabase.from("reminders").update({ enabled, schedule }).eq("id", r.data.id)
      : await supabase.from("reminders").insert({ user_id: uid, kind: "grocery", title: "Grocery list for tomorrow", schedule, enabled });
    if (res.error) return toast(res.error.message);
    await qc.invalidateQueries({ queryKey: ["reminders"] });
    toast(enabled ? `You'll get tomorrow's list at ${t} when there's something to buy.` : "Evening grocery reminder off.");
  }
  if (r.isLoading) return null;
  return (
    <Card>
      <Switch checked={!!r.data?.enabled} onChange={(v) => void save(v)} label="Evening shopping reminder"
        description="A notification with tomorrow's list, only when you need to buy something." />
      {r.data?.enabled && (
        <div className="row" style={{ gap: 8, marginTop: 10 }}>
          <label className="small muted" htmlFor="grocery-time">At</label>
          <input id="grocery-time" className="input" type="time" defaultValue={time} style={{ maxWidth: 140, minHeight: 40 }}
            onBlur={(e) => { if (/^\d{2}:\d{2}$/.test(e.target.value) && e.target.value !== time) void save(true, e.target.value); }} />
        </div>
      )}
    </Card>
  );
}
