// The kitchen's weekly food budget, compared with what the grocery list is likely to cost.
// The cost counts only items with a price you've recorded, and says how many that is.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../lib/supabase.ts";
import { useUserId } from "../lib/hooks.ts";
import { Alert, Button, Field, Sheet } from "./ui.tsx";

export function useKitchenBudget() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["kitchen_settings", uid],
    enabled: !!uid,
    queryFn: async () => {
      const { data, error } = await supabase.from("kitchen_settings").select("scope_id, weekly_budget_inr").maybeSingle();
      if (error) throw new Error(error.message);
      return data as { scope_id: string; weekly_budget_inr: number | null } | null;
    },
  });
}

const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

export function KitchenBudget({ estimate, days }: { estimate: { amount: number; priced: number; of: number } | null; days: number }) {
  const budget = useKitchenBudget();
  const [editing, setEditing] = useState(false);
  const weekly = budget.data?.weekly_budget_inr ?? null;
  const forRange = weekly ? (weekly * days) / 7 : null;
  const over = forRange != null && estimate != null && estimate.amount > forRange;
  return (
    <div className="small stack" style={{ ["--gap" as string]: "2px" }}>
      {estimate && (
        <div>
          About <span className="bold tnum">{rupees(estimate.amount)}</span>
          <span className="muted"> · prices known for {estimate.priced} of {estimate.of}</span>
        </div>
      )}
      {forRange != null ? (
        <div style={over ? { color: "var(--warn)" } : undefined}>
          Budget for {days === 7 ? "the week" : `${days} day${days === 1 ? "" : "s"}`}: <span className="bold tnum">{rupees(forRange)}</span>
          {over && " · over budget"}
          <button type="button" className="btn ghost sm" style={{ minHeight: 0, padding: "0 6px" }} onClick={() => setEditing(true)}>Change</button>
        </div>
      ) : !budget.isLoading && (
        <button type="button" className="btn ghost sm" style={{ paddingLeft: 0, alignSelf: "flex-start" }} onClick={() => setEditing(true)}>Set a weekly food budget</button>
      )}
      <Sheet open={editing} onClose={() => setEditing(false)} title="Weekly food budget">
        <BudgetForm current={weekly} onDone={() => setEditing(false)} />
      </Sheet>
    </div>
  );
}

function BudgetForm({ current, onDone }: { current: number | null; onDone: () => void }) {
  const uid = useUserId();
  const qc = useQueryClient();
  const [value, setValue] = useState(current ? String(current) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(clear = false) {
    const n = Math.round(Number(value.replace(/[,₹\s]/g, "")));
    if (!clear && !(n >= 100 && n <= 100000)) return setError("Enter an amount between ₹100 and ₹1,00,000 a week.");
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.from("kitchen_settings").upsert({ weekly_budget_inr: clear ? null : n, updated_by: uid }, { onConflict: "scope_id" });
    setBusy(false);
    if (e) return setError("Couldn't save the budget. Try again.");
    await qc.invalidateQueries({ queryKey: ["kitchen_settings"] });
    onDone();
  }

  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="small muted">For everything your kitchen buys for meals in a week. Shared with everyone who cooks from this kitchen. Meal plans choose more economical foods to stay within it.</p>
      <Field label="Amount per week (₹)">{(id) => <input id={id} className="input num" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. 2500" autoFocus />}</Field>
      {error && <Alert tone="bad">{error}</Alert>}
      <Button type="submit" block loading={busy}>Save budget</Button>
      {current && <Button type="button" variant="ghost" block disabled={busy} onClick={() => save(true)}>Remove budget</Button>}
    </form>
  );
}
