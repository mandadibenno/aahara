// Grocery list and kitchen stock in the app. The list itself is worked out on the phone by the same
// core code the server uses (core/grocery.ts), from the meal plans, the kitchen stock and your choices.
//
// Offline: the last loaded plans, stock and choices are kept on this device (cleared on sign-out), so the
// list opens in a shop with no signal. Changes made offline wait in a queue and are sent, in order, when
// the connection returns. Every queued change is safe to send twice.
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays } from "@core/time.ts";
import { buildList, mealUsage, sectionFor, SHOP_AS } from "@core/grocery.ts";
import type { GroceryLine, ItemRow, ItemStatus, PantryEntry, PlannedDay, Section, StockChange } from "@core/grocery.ts";
import type { FoodLike, FoodUnit } from "@core/nutrition.ts";
import type { DayPlan, MealSlot } from "@core/planner.ts";
import { supabase } from "./supabase.ts";
import { foodsFor } from "./planLog.ts";
import { useUserId } from "./hooks.ts";

export interface PantryRow extends PantryEntry {
  id: string;
  unit: FoodUnit;
  source: string;
  price_updated_at?: string | null;
  updated_at: string;
}
export interface GroceryRow extends ItemRow { created_at?: string; updated_at?: string }

const CACHE = "ojas-kitchen-cache";
const OUTBOX = "ojas-kitchen-outbox";


function readCache<T>(uid: string, key: string): T | undefined {
  try {
    const raw = localStorage.getItem(`${CACHE}:${uid}:${key}`);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}
function writeCache(uid: string, key: string, value: unknown): void {
  try { localStorage.setItem(`${CACHE}:${uid}:${key}`, JSON.stringify(value)); } catch { /* storage full: online use still works */ }
}

/** A query whose last good answer is kept on the device for offline use. */
function useCached<T>(key: string, uid: string | undefined, fetcher: () => Promise<T>, enabled = true) {
  return useQuery({
    queryKey: ["kitchen", key, uid],
    enabled: !!uid && enabled,
    initialData: () => (uid ? readCache<T>(uid, key) : undefined),
    initialDataUpdatedAt: 0, // always refresh when online
    queryFn: async () => {
      const v = await fetcher();
      if (uid) writeCache(uid, key, v);
      return v;
    },
    networkMode: "offlineFirst",
  });
}

async function must<T>(p: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as T;
}

const num = (v: unknown) => (v == null ? null : Number(v));

export function usePantry() {
  const uid = useUserId();
  return useCached<PantryRow[]>("pantry", uid, async () =>
    (await must(supabase.from("pantry_items").select("*").order("name"))) .map((p: Record<string, unknown>) => ({
      ...p, quantity: num(p.quantity), price_per_unit: num(p.price_per_unit),
    })) as PantryRow[]);
}

export function useGroceryRows() {
  const uid = useUserId();
  return useCached<GroceryRow[]>("rows", uid, async () =>
    (await must(supabase.from("grocery_items").select("*"))).map((r: Record<string, unknown>) => ({
      ...r, quantity: num(r.quantity), qty_override: num(r.qty_override), cart_qty: num(r.cart_qty),
    })) as GroceryRow[]);
}

/** Current plans from today to `to` (newest per day) and the meals already confirmed as cooked. */
export function usePlannedDays(today: string, to: string) {
  const uid = useUserId();
  return useCached<PlannedDay[]>(`plans:${today}:${to}`, uid, async () => {
    const [plans, used] = await Promise.all([
      must(supabase.from("meal_plans").select("plan_date, content, created_at").contains("member_ids", [uid]).eq("status", "ready")
        .gte("plan_date", addDays(today, -1)).lte("plan_date", to).order("created_at", { ascending: false })),
      must(supabase.from("kitchen_events").select("plan_date, slot").eq("kind", "usage").gte("plan_date", addDays(today, -1)).lte("plan_date", to)),
    ]);
    const byDay = new Map<string, DayPlan>();
    for (const p of plans as { plan_date: string; content: DayPlan }[]) if (!byDay.has(p.plan_date)) byDay.set(p.plan_date, p.content);
    return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, plan]) => ({
      date, plan, usedSlots: (used as { plan_date: string; slot: MealSlot }[]).filter((u) => u.plan_date === date).map((u) => u.slot),
    }));
  });
}

/** Foods behind the plans, stock and list (reference table plus your custom foods). */
export function useFoods(keys: string[]) {
  const sig = [...new Set(keys)].sort().join(",");
  return useQuery({
    queryKey: ["kitchen", "foods", sig],
    queryFn: () => foodsFor(sig ? sig.split(",") : []),
    staleTime: Infinity,
    networkMode: "offlineFirst",
  });
}

export function useGroceryList(today: string, from: string, to: string) {
  const end = to > addDays(today, 1) ? to : addDays(today, 1);
  const days = usePlannedDays(today, end);
  const pantry = usePantry();
  const rows = useGroceryRows();
  const keys = useMemo(() => [
    ...(days.data ?? []).flatMap((d) => d.plan.meals.flatMap((m) => m.dishes.flatMap((x) => x.portions.flatMap((p) => p.ingredients.map((i) => i.food_key)))))
      .flatMap((k) => [k, ...(SHOP_KEYS[k] ?? [])]),
    ...(pantry.data ?? []).flatMap((p) => (p.food_key ? [p.food_key] : [])),
    ...(rows.data ?? []).flatMap((r) => (r.food_key ? [r.food_key] : [])),
  ], [days.data, pantry.data, rows.data]);
  const foods = useFoods(keys);
  const list = useMemo(() => {
    if (!days.data || !pantry.data || !rows.data || !foods.data) return null;
    return buildList({ from, to, today, days: days.data, pantry: pantry.data, rows: rows.data, foods: foods.data });
  }, [days.data, pantry.data, rows.data, foods.data, from, to, today]);
  return {
    list, foods: foods.data, days: days.data, pantry: pantry.data, rows: rows.data,
    loading: !list && (days.isLoading || pantry.isLoading || rows.isLoading || foods.isLoading),
    error: days.error ?? pantry.error ?? rows.error,
    stale: days.isFetching || pantry.isFetching || rows.isFetching,
  };
}
const SHOP_KEYS: Record<string, string[]> = Object.fromEntries(Object.entries(SHOP_AS).map(([k, v]) => [k, v.map((x) => x.food_key)]));

// ---------------------------------------------------------------------------
// Changes, with an offline queue

type Op =
  | { t: "upsert_item"; row: Partial<GroceryRow> & { id: string } }
  | { t: "update_item"; id: string; patch: Partial<GroceryRow> }
  | { t: "plan_choice"; food_key: string; name: string; patch: Partial<GroceryRow> }
  | { t: "delete_item"; id: string }
  | { t: "apply"; key: string; kind: "purchase" | "usage" | "adjust"; changes: (StockChange & { name?: string; unit?: FoodUnit; price_per_unit?: number | null; expires_on?: string | null })[]; clear: string[]; plan_date?: string; slot?: MealSlot }
  | { t: "pantry_upsert"; row: Partial<PantryRow> & { food_key: string | null; name: string } }
  | { t: "pantry_update"; id: string; patch: Partial<PantryRow> }
  | { t: "pantry_delete"; id: string };

const listeners = new Set<() => void>();
const readOutbox = (): Op[] => { try { return JSON.parse(localStorage.getItem(OUTBOX) ?? "[]"); } catch { return []; } };
const writeOutbox = (ops: Op[]) => { localStorage.setItem(OUTBOX, JSON.stringify(ops)); listeners.forEach((l) => l()); };
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export function usePendingChanges(): number {
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(OUTBOX) ?? "[]");
  try { return (JSON.parse(raw) as Op[]).length; } catch { return 0; }
}

async function send(op: Op): Promise<void> {
  switch (op.t) {
    case "upsert_item":
      await must(supabase.from("grocery_items").upsert(op.row, { onConflict: "id" }));
      return;
    case "plan_choice":
      // One row per planned ingredient: the database's unique key makes repeats update the same row.
      await must(supabase.from("grocery_items").upsert({ origin: "plan", food_key: op.food_key, name: op.name, ...op.patch }, { onConflict: "scope_id,origin,food_key" }));
      return;
    case "update_item":
      await must(supabase.from("grocery_items").update(op.patch).eq("id", op.id));
      return;
    case "delete_item":
      await must(supabase.from("grocery_items").delete().eq("id", op.id));
      return;
    case "apply":
      await must(supabase.rpc("kitchen_apply", { p_key: op.key, p_kind: op.kind, p_changes: op.changes, p_clear: op.clear, p_plan_date: op.plan_date ?? null, p_slot: op.slot ?? null }));
      return;
    case "pantry_upsert":
      if (op.row.food_key) await must(supabase.from("pantry_items").upsert(op.row, { onConflict: "scope_id,food_key" }));
      else await must(supabase.from("pantry_items").insert(op.row));
      return;
    case "pantry_update":
      await must(supabase.from("pantry_items").update(op.patch).eq("id", op.id));
      return;
    case "pantry_delete":
      await must(supabase.from("pantry_items").delete().eq("id", op.id));
  }
}

const offlineError = (e: unknown) => !navigator.onLine || (e instanceof TypeError) || /fetch|network|Failed to fetch|Load failed/i.test(String((e as Error)?.message ?? e));

let flushing: Promise<void> | null = null;
export function flushOutbox(): Promise<void> {
  flushing ??= (async () => {
    try {
      for (let ops = readOutbox(); ops.length && navigator.onLine; ops = readOutbox()) {
        try {
          await send(ops[0]);
        } catch (e) {
          if (offlineError(e)) return;
          console.error("kitchen change rejected", e); // a change the server refuses is dropped, not retried forever
        }
        writeOutbox(readOutbox().slice(1));
      }
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

/** Sends a change now, or queues it if there's no connection. Returns "queued" when it will be sent later. */
async function run(op: Op): Promise<"sent" | "queued"> {
  if (readOutbox().length || !navigator.onLine) {
    writeOutbox([...readOutbox(), op]);
    void flushOutbox();
    return "queued";
  }
  try {
    await send(op);
    return "sent";
  } catch (e) {
    if (!offlineError(e)) throw e;
    writeOutbox([...readOutbox(), op]);
    return "queued";
  }
}

/** Keeps the queue moving: sends waiting changes when the phone comes back online. */
export function useKitchenSync() {
  const qc = useQueryClient();
  useEffect(() => {
    const go = () => void flushOutbox().then(() => qc.invalidateQueries({ queryKey: ["kitchen"] }));
    go();
    window.addEventListener("online", go);
    return () => window.removeEventListener("online", go);
  }, [qc]);
}

const uuid = () => crypto.randomUUID();

export function useKitchenActions(today: string) {
  const qc = useQueryClient();
  const uid = useUserId();
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ["kitchen"] }), [qc]);

  /** Optimistic edit of the cached rows so the list reacts instantly (also offline). */
  const patchRows = useCallback((fn: (rows: GroceryRow[]) => GroceryRow[]) => {
    qc.setQueryData<GroceryRow[]>(["kitchen", "rows", uid], (old) => {
      const next = fn(old ?? []);
      if (uid) writeCache(uid, "rows", next);
      return next;
    });
  }, [qc, uid]);
  const patchPantry = useCallback((fn: (rows: PantryRow[]) => PantryRow[]) => {
    qc.setQueryData<PantryRow[]>(["kitchen", "pantry", uid], (old) => {
      const next = fn(old ?? []);
      if (uid) writeCache(uid, "pantry", next);
      return next;
    });
  }, [qc, uid]);

  const after = useCallback(async (r: "sent" | "queued") => { if (r === "sent") await refresh(); return r; }, [refresh]);

  /** Your choice about a line: tick, quantity, unavailable, remove, move to next list. */
  const setLine = useCallback(async (line: GroceryLine, patch: { status?: ItemStatus; qty_override?: number | null; cart_qty?: number | null; hold_until?: string | null }, to: string) => {
    const ops: Op[] = [];
    if (line.key.startsWith("f:") && line.food_key) {
      const p = { status: line.status, ...patch, applies_through: to };
      patchRows((rows) => {
        const i = rows.findIndex((r) => r.origin === "plan" && r.food_key === line.food_key);
        const row: GroceryRow = { ...(i >= 0 ? rows[i] : { id: uuid(), origin: "plan", food_key: line.food_key, name: line.name }), ...p } as GroceryRow;
        return i >= 0 ? rows.map((r, j) => (j === i ? row : r)) : [...rows, row];
      });
      ops.push({ t: "plan_choice", food_key: line.food_key, name: line.name.slice(0, 80), patch: p });
    }
    if (line.manual_row_id) {
      const id = line.manual_row_id;
      // Your own quantity edits on an added item change that item; status follows the line.
      const mp: Partial<GroceryRow> = { ...(patch.status ? { status: patch.status } : {}), ...(patch.hold_until !== undefined ? { hold_until: patch.hold_until } : {}) };
      if (line.key.startsWith("m:") && patch.qty_override !== undefined) mp.quantity = patch.qty_override;
      if (Object.keys(mp).length) {
        patchRows((rows) => rows.map((r) => (r.id === id ? { ...r, ...mp } : r)));
        ops.push({ t: "update_item", id, patch: mp });
      }
    }
    let res: "sent" | "queued" = "sent";
    for (const op of ops) if ((await run(op)) === "queued") res = "queued";
    return after(res);
  }, [patchRows, after]);

  /** Something you add yourself ("dish soap", "eggs 6"). Adding the same thing again adds to it. */
  const addItem = useCallback(async (item: { food: FoodLike | null; name: string; quantity: number | null; unit: FoodUnit }, rows: GroceryRow[]) => {
    const existing = rows.find((r) => r.origin === "manual" && (item.food ? r.food_key === item.food.key : !r.food_key && r.name.toLowerCase() === item.name.toLowerCase()));
    const row: GroceryRow = existing
      ? { ...existing, status: "open", hold_until: null, quantity: item.quantity != null ? (existing.quantity ?? 0) + item.quantity : existing.quantity }
      : { id: uuid(), origin: "manual", food_key: item.food?.key ?? null, name: (item.food?.name ?? item.name).slice(0, 80), status: "open", quantity: item.quantity, unit: item.food?.unit ?? item.unit, section: sectionFor(item.food, item.name) as Section };
    patchRows((rs) => (existing ? rs.map((r) => (r.id === row.id ? row : r)) : [...rs, row]));
    const { created_at: _c, updated_at: _u, ...payload } = row as GroceryRow & { scope_id?: string };
    return after(await run({ t: "upsert_item", row: payload }));
  }, [patchRows, after]);

  const removeItem = useCallback(async (id: string) => {
    patchRows((rows) => rows.filter((r) => r.id !== id));
    return after(await run({ t: "delete_item", id }));
  }, [patchRows, after]);

  /** Confirmed purchase: adds what you bought to the kitchen, keeps the price you paid, and settles those lines. */
  const confirmPurchase = useCallback(async (bought: { line: GroceryLine; qty: number; price: number | null }[]) => {
    const changes = bought.filter((b) => b.line.food_key && b.qty > 0).map((b) => ({
      food_key: b.line.food_key!, name: b.line.name.slice(0, 80), unit: b.line.unit, delta: Math.round(b.qty * 10) / 10,
      ...(b.price != null ? { price_per_unit: b.price } : {}),
    }));
    const clear = bought.flatMap((b) => [b.line.plan_row_id, b.line.manual_row_id]).filter((x): x is string => !!x);
    patchRows((rows) => rows.filter((r) => !clear.includes(r.id) && !(r.origin === "plan" && bought.some((b) => b.line.food_key === r.food_key))));
    patchPantry((rows) => {
      const next = [...rows];
      for (const c of changes) {
        const i = next.findIndex((p) => p.food_key === c.food_key);
        if (i >= 0) next[i] = { ...next[i], quantity: next[i].quantity == null ? null : next[i].quantity! + c.delta, price_per_unit: c.price_per_unit ?? next[i].price_per_unit };
        else next.push({ id: uuid(), food_key: c.food_key, name: c.name, quantity: c.delta, unit: c.unit, price_per_unit: c.price_per_unit ?? null, source: "purchase", updated_at: new Date().toISOString() });
      }
      return next;
    });
    // Plan-line choices without a stored row id yet (made offline) are cleared by food, too.
    const planOnly = bought.filter((b) => b.line.key.startsWith("f:") && !b.line.plan_row_id && b.line.food_key);
    const res = await run({ t: "apply", key: `buy:${uuid()}`, kind: "purchase", changes, clear });
    for (const b of planOnly) await run({ t: "plan_choice", food_key: b.line.food_key!, name: b.line.name, patch: { status: "open", cart_qty: null, applies_through: today } });
    return after(res);
  }, [patchRows, patchPantry, after, today]);

  /** "We cooked it": takes the meal's ingredients off the kitchen stock, once. */
  const confirmCooked = useCallback(async (date: string, slot: MealSlot, plan: DayPlan) => {
    const changes = mealUsage(plan, slot);
    // Hide the meal from the "did you cook it?" list straight away.
    qc.setQueriesData<PlannedDay[]>({ predicate: (q) => q.queryKey[0] === "kitchen" && String(q.queryKey[1]).startsWith("plans:") }, (old) =>
      old?.map((d) => (d.date === date ? { ...d, usedSlots: [...(d.usedSlots ?? []), slot] } : d)));
    patchPantry((rows) => rows.map((p) => {
      const c = changes.find((x) => x.food_key === p.food_key);
      return c && p.quantity != null ? { ...p, quantity: Math.max(0, p.quantity + c.delta) } : p;
    }));
    return after(await run({ t: "apply", key: `use:${date}:${slot}`, kind: "usage", changes, clear: [], plan_date: date, slot }));
  }, [patchPantry, after, qc]);

  /** Add to or set kitchen stock. With a quantity it's added to what's recorded; without, it's marked "we have it". */
  const stockAdd = useCallback(async (items: { food: FoodLike | null; name: string; quantity: number | null; unit: FoodUnit; expires_on?: string | null }[], source: "manual" | "voice" | "photo" = "manual") => {
    let res: "sent" | "queued" = "sent";
    const counted = items.filter((i) => i.food && i.quantity != null);
    if (counted.length) {
      patchPantry((rows) => {
        const next = [...rows];
        for (const i of counted) {
          const k = next.findIndex((p) => p.food_key === i.food!.key);
          if (k >= 0) next[k] = { ...next[k], quantity: next[k].quantity == null ? null : next[k].quantity! + i.quantity!, expires_on: i.expires_on ?? next[k].expires_on };
          else next.push({ id: uuid(), food_key: i.food!.key, name: i.food!.name, quantity: i.quantity, unit: i.food!.unit, expires_on: i.expires_on ?? null, source, updated_at: new Date().toISOString() });
        }
        return next;
      });
      res = await run({ t: "apply", key: `add:${uuid()}`, kind: "adjust", changes: counted.map((i) => ({ food_key: i.food!.key, name: i.food!.name, unit: i.food!.unit, delta: i.quantity!, expires_on: i.expires_on ?? null })), clear: [] });
    }
    for (const i of items.filter((x) => !(x.food && x.quantity != null))) {
      const row = { food_key: i.food?.key ?? null, name: (i.food?.name ?? i.name).slice(0, 80), unit: i.food?.unit ?? i.unit, quantity: i.quantity, expires_on: i.expires_on ?? null, source };
      patchPantry((rows) => {
        const k = rows.findIndex((p) => (row.food_key ? p.food_key === row.food_key : !p.food_key && p.name.toLowerCase() === row.name.toLowerCase()));
        return k >= 0 ? rows.map((p, j) => (j === k ? { ...p, ...row } : p)) : [...rows, { id: uuid(), ...row, updated_at: new Date().toISOString() } as PantryRow];
      });
      if ((await run({ t: "pantry_upsert", row })) === "queued") res = "queued";
    }
    return after(res);
  }, [patchPantry, after]);

  const stockUpdate = useCallback(async (id: string, patch: Partial<PantryRow>) => {
    patchPantry((rows) => rows.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    return after(await run({ t: "pantry_update", id, patch }));
  }, [patchPantry, after]);

  const stockDelete = useCallback(async (id: string) => {
    patchPantry((rows) => rows.filter((p) => p.id !== id));
    return after(await run({ t: "pantry_delete", id }));
  }, [patchPantry, after]);

  return { setLine, addItem, removeItem, confirmPurchase, confirmCooked, stockAdd, stockUpdate, stockDelete, refresh };
}

/** How quantities are typed in: kg, litres or pieces (stored as g, ml, pieces). */
export function shopUnit(unit: FoodUnit): { label: string; factor: number; step: number } {
  return unit === "g" ? { label: "kg", factor: 1000, step: 0.05 } : unit === "ml" ? { label: "L", factor: 1000, step: 0.05 } : { label: "pc", factor: 1, step: 1 };
}

/** Meals from yesterday and today you haven't confirmed as cooked yet. */
export function uncookedMeals(days: PlannedDay[] | undefined, today: string, nowHHMM: string) {
  const out: { date: string; slot: MealSlot; title: string; time: string; plan: DayPlan }[] = [];
  for (const d of days ?? []) {
    if (d.date !== today && d.date !== addDays(today, -1)) continue;
    const used = new Set(d.usedSlots ?? []);
    for (const m of d.plan.meals) {
      if (used.has(m.slot)) continue;
      if (d.date === today && m.time > nowHHMM) continue; // not cooked yet
      out.push({ date: d.date, slot: m.slot, title: m.title, time: m.time, plan: d.plan });
    }
  }
  return out.reverse();
}
