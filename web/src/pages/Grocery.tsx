import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Printer, Share2, ShoppingBasket } from "lucide-react";
import { addDays } from "@core/time.ts";
import { groceryTotals } from "@core/planner.ts";
import type { FoodLike } from "@core/nutrition.ts";
import { usePlans, useUserId } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { foodsFor } from "../lib/planLog.ts";
import { shortDate } from "../lib/format.ts";
import { Button, Card, Empty, Loading, Segmented, useToast } from "../components/ui.tsx";
import { useToday } from "./Today.tsx";

const AISLES: Record<string, string> = {
  grain: "Grains & millets", millet: "Grains & millets", pulse: "Dals & legumes", soy: "Dals & legumes",
  dairy: "Dairy & eggs", egg: "Dairy & eggs", meat: "Chicken, meat & fish", fish: "Chicken, meat & fish",
  vegetable: "Vegetables", leafy: "Vegetables", fruit: "Fruit", nut_seed: "Nuts, oils & pantry", fat: "Nuts, oils & pantry",
  sugar: "Nuts, oils & pantry", condiment: "Nuts, oils & pantry", beverage: "Nuts, oils & pantry", dish: "Other", snack: "Other",
};
const ORDER = ["Vegetables", "Fruit", "Dairy & eggs", "Chicken, meat & fish", "Dals & legumes", "Grains & millets", "Nuts, oils & pantry", "Other"];

export function buyText(f: FoodLike, amount: number): string {
  const fresh = f.category === "vegetable" || f.category === "leafy" || f.category === "fruit";
  const q = amount * (fresh ? 1.1 : 1);
  if (f.unit === "pc") return `${Math.ceil(q)} ${f.key === "egg" ? "eggs" : "pcs"}`;
  if (f.unit === "ml") return `${Math.ceil(q / 250) * 0.25} L`;
  if (f.category === "fat") return `${Math.ceil(q / 0.92 / 50) * 50} ml`;
  if (q >= 1000) return `${Math.ceil(q / 250) * 0.25} kg`;
  return `${Math.max(50, Math.ceil(q / 50) * 50)} g`;
}

interface Item { key: string; name: string; buy: string; aisle: string }

export function Grocery() {
  const uid = useUserId();
  const today = useToday();
  const qc = useQueryClient();
  const toast = useToast();
  const [start, setStart] = useState<"today" | "tomorrow">("tomorrow");
  const from = start === "today" ? today : addDays(today, 1);
  const to = addDays(from, 6);
  const plans = usePlans(from, to);
  const [foods, setFoods] = useState<Map<string, FoodLike> | null>(null);

  const list = useQuery({
    queryKey: ["grocery", uid, from, to],
    enabled: !!uid,
    queryFn: async () => (await supabase.from("grocery_lists").select("*").contains("member_ids", [uid]).eq("start_date", from).eq("end_date", to).maybeSingle()).data,
  });

  useEffect(() => {
    if (!plans.data?.length) return;
    void foodsFor(plans.data.flatMap((p) => p.content.meals.flatMap((m) => m.dishes.flatMap((d) => d.portions.flatMap((x) => x.ingredients.map((i) => i.food_key)))))).then(setFoods);
  }, [plans.data]);

  const items: Item[] = useMemo(() => {
    if (!plans.data || !foods) return [];
    return groceryTotals(plans.data.map((p) => p.content), foods).flatMap(({ food_key, amount }) => {
      const f = foods.get(food_key);
      return f ? [{ key: food_key, name: f.name, buy: buyText(f, amount), aisle: AISLES[f.category] ?? "Other" }] : [];
    });
  }, [plans.data, foods]);

  const checked = new Set<string>((list.data?.items as { key: string; checked: boolean }[] | undefined)?.filter((i) => i.checked).map((i) => i.key) ?? []);
  const members = [...new Set(plans.data?.flatMap((p) => p.member_ids) ?? [uid])];

  async function toggle(key: string) {
    const next = new Set(checked);
    if (next.has(key)) next.delete(key); else next.add(key);
    const payload = items.map((i) => ({ key: i.key, name: i.name, buy: i.buy, checked: next.has(i.key) }));
    if (list.data) await supabase.from("grocery_lists").update({ items: payload }).eq("id", list.data.id);
    else await supabase.from("grocery_lists").insert({ owner_id: uid, member_ids: members, start_date: from, end_date: to, items: payload });
    void qc.invalidateQueries({ queryKey: ["grocery"] });
  }

  async function share() {
    const text = ORDER.map((a) => {
      const rows = items.filter((i) => i.aisle === a && !checked.has(i.key));
      return rows.length ? `${a}\n${rows.map((i) => `• ${i.name}: ${i.buy}`).join("\n")}` : "";
    }).filter(Boolean).join("\n\n");
    const full = `Grocery list ${shortDate(from)}–${shortDate(to)}\n\n${text}`;
    if (navigator.share) await navigator.share({ text: full }).catch(() => undefined);
    else {
      await navigator.clipboard.writeText(full);
      toast("List copied. Paste it into WhatsApp or notes.");
    }
  }

  return (
    <div className="stack stack-lg">
      <div className="topbar">
        <div><h1>Grocery list</h1><span className="sub">{shortDate(from)} – {shortDate(to)} · {plans.data?.length ?? 0} planned days</span></div>
        <div className="row no-print">
          <button className="icon-btn" onClick={share} aria-label="Share list"><Share2 size={18} aria-hidden /></button>
          <button className="icon-btn" onClick={() => window.print()} aria-label="Print list"><Printer size={18} aria-hidden /></button>
        </div>
      </div>
      <div className="no-print"><Segmented label="Start" value={start} onChange={setStart} options={[{ value: "tomorrow", label: "From tomorrow" }, { value: "today", label: "From today" }]} /></div>
      {plans.isLoading || (plans.data?.length && !foods) ? <Loading /> : !items.length ? (
        <Card><Empty icon={<ShoppingBasket size={32} aria-hidden />} title="No plans in this range yet" action={<Link className="btn secondary" to="/plan">Go to plans</Link>}>
          The list is built from your meal plans for both of you, with about 10% extra on fresh produce.
        </Empty></Card>
      ) : (
        ORDER.filter((a) => items.some((i) => i.aisle === a)).map((a) => (
          <Card key={a} title={a}>
            <div className="list">
              {items.filter((i) => i.aisle === a).map((i) => (
                <label key={i.key} className="list-item" style={{ cursor: "pointer" }}>
                  <input type="checkbox" checked={checked.has(i.key)} onChange={() => toggle(i.key)} style={{ width: 22, height: 22, accentColor: "var(--primary)" }} />
                  <span className="grow" style={{ textDecoration: checked.has(i.key) ? "line-through" : "none", opacity: checked.has(i.key) ? 0.6 : 1 }}>{i.name}</span>
                  <span className="tnum bold small">{i.buy}</span>
                </label>
              ))}
            </div>
          </Card>
        ))
      )}
      {items.length > 0 && <Button variant="secondary" className="no-print" onClick={share}><Share2 size={16} aria-hidden /> Share to WhatsApp</Button>}
    </div>
  );
}
