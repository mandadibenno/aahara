// Kitchen AI: ingredient alternatives, swapping an ingredient across the meal plan, and reading a
// voice note or photo into kitchen stock.
//
// The AI only interprets and explains. Safety-critical choices are deterministic: alternatives can only
// come from foods that suit every household member's diet and allergies (core/grocery.ts) and their health
// food rules (core/foodRules.ts), and amounts,
// nutrition and the list are calculated, not guessed. Nothing is saved to the kitchen without the
// person confirming it in the app.
import { z } from "zod";
import type Anthropic from "@anthropic-ai/sdk";
import { checkBudget, structured } from "../_shared/ai.ts";
import { alternativeCandidates, formatQty, replaceInPlan, resolveFood, substituteAmount, toBase } from "../_shared/core/grocery.ts";
import { FOODS } from "../_shared/core/foods-data.ts";
import type { FoodLike } from "../_shared/core/nutrition.ts";
import { roundNutrients } from "../_shared/core/nutrition.ts";
import { memberDayTotals } from "../_shared/core/planner.ts";
import type { DayPlan } from "../_shared/core/planner.ts";
import { addDays, localDate } from "../_shared/core/time.ts";
import { HttpError, json, readJson, serve } from "../_shared/http.ts";
import { hasConsent, requireConsent, requireUser } from "../_shared/supabase.ts";
import type { Admin } from "../_shared/supabase.ts";
import { foodRulesForPeople, loadFoods } from "../_shared/health.ts";
import { restricts } from "../_shared/core/foodRules.ts";
import type { FoodRule } from "../_shared/core/foodRules.ts";
import { kitchenScope } from "../_shared/grocery.ts";

type Food = FoodLike & { aliases: string[]; kind: string; diet?: "vegan" | "veg" | "egg" | "nonveg"; allergens?: string[] };

async function catalogue(a: Admin, userId: string): Promise<Food[]> {
  const foods = await loadFoods(a, [userId]);
  return [...foods.values()].map((f) => {
    const ref = FOODS.find((x) => x.key === f.key);
    return { ...f, aliases: ref?.aliases ?? [], kind: ref?.kind ?? "ingredient" } as Food;
  });
}

/** Everyone the household cooks for: their diets, allergies, goals and budget notes. */
async function people(a: Admin, userId: string) {
  const { data: hm } = await a.from("household_members").select("household_id").eq("user_id", userId).maybeSingle();
  const ids = hm ? ((await a.from("household_members").select("user_id").eq("household_id", hm.household_id)).data ?? []).map((m) => m.user_id) : [userId];
  const [{ data: ps }, { data: goals }] = await Promise.all([
    a.from("profiles").select("id, display_name, diet_type, allergies, dislikes, budget_notes, timezone").in("id", ids),
    a.from("goals").select("user_id, goal_type").in("user_id", ids).eq("active", true),
  ]);
  return (ps ?? []).map((p) => ({ ...p, allergies: (p.allergies ?? []) as string[], goal: goals?.find((g) => g.user_id === p.id)?.goal_type ?? null }));
}

/** Everyone's health food rules, for the household's local "today". */
async function householdRules(a: Admin, userId: string, ppl: { id: string; timezone?: string | null }[]): Promise<Map<string, FoodRule[]>> {
  const tz = ppl.find((p) => p.id === userId)?.timezone || "Asia/Kolkata";
  return foodRulesForPeople(a, ppl.map((p) => p.id), localDate(new Date(), tz));
}

/** Why a stand-in is held back. Only your own rule is named; someone else's health stays theirs. */
function heldBack(foodKey: string, userId: string, rules: Map<string, FoodRule[]>): string | null {
  const mine = (rules.get(userId) ?? []).filter((r) => restricts(foodKey, [r]));
  if (mine.length) return `Not for your ${mine.map((r) => r.title.toLowerCase()).join(" and ")} food rules`;
  for (const [id, rs] of rules) if (id !== userId && restricts(foodKey, rs)) return "Doesn't suit someone's health needs at your table";
  return null;
}

const Ranked = z.object({
  choices: z.array(z.object({ food_key: z.string(), reason: z.string() })),
});

async function alternatives(a: Admin, userId: string, foodKey: string) {
  const [cat, ppl, scope] = await Promise.all([catalogue(a, userId), people(a, userId), kitchenScope(a, userId)]);
  const from = cat.find((f) => f.key === foodKey);
  if (!from) throw new HttpError(404, "That ingredient isn't in the food list.");
  const rules = await householdRules(a, userId, ppl);
  const near = alternativeCandidates(from, cat, { diets: ppl.map((p) => p.diet_type), allergies: ppl.flatMap((p) => p.allergies), limit: 14 });
  const held = near.flatMap((c) => { const why = heldBack(c.key, userId, rules); return why ? [{ food_key: c.key, name: c.name, reason: why }] : []; });
  const candidates = near.filter((c) => !held.some((h) => h.food_key === c.key)).slice(0, 8);
  const not_suggested = held.slice(0, 3);
  if (!candidates.length) return { from: foodKey, options: [], ai: false, not_suggested };
  const { data: pantry } = await a.from("pantry_items").select("food_key, quantity, price_per_unit").eq("scope_id", scope).in("food_key", candidates.map((c) => c.key));
  const atHome = new Set((pantry ?? []).filter((p) => p.quantity == null || Number(p.quantity) > 0).map((p) => p.food_key));
  const per = from.unit === "pc" ? 1 : 100;
  const base = candidates.map((c) => ({
    food_key: c.key, name: c.name, amount: substituteAmount(from, c, per), amount_label: formatQty(substituteAmount(from, c, per), c),
    at_home: atHome.has(c.key), protein_g: c.protein_g, reason: null as string | null,
  }));

  // The AI only orders and explains these safe options; with no consent or no AI, the nutrition order stands.
  let ranked = base, ai = false;
  if (await hasConsent(a, userId, "ai_processing")) {
    try {
      await checkBudget(a, userId);
      const { data } = await structured({
        admin: a, task: "grocery_alternatives", billTo: [userId], effort: "low", maxTokens: 2000, timeoutMs: 15_000,
        system: "You help an Indian household swap one ingredient in their meal plan. Choose up to 4 options ONLY from the candidate list, best first. Prefer ones already at home, then ones that keep the dish working and suit the goals and budget. Give each a reason under 12 words, plain text. Never add foods that are not candidates.",
        content: [
          `Replacing: ${from.name} (${per === 1 ? "1 piece" : "100 g"}).`,
          `Household: ${ppl.map((p) => `${p.display_name || "member"}: diet ${p.diet_type ?? "not given"}, goal ${p.goal ?? "none"}, dislikes ${(p.dislikes ?? []).join(", ") || "none"}${p.budget_notes ? `, budget: ${p.budget_notes}` : ""}`).join("; ")}.`,
          `Candidates (key | name | amount to use | protein g/100 | at home):\n${base.map((b) => `${b.food_key} | ${b.name} | ${b.amount_label} | ${b.protein_g} | ${b.at_home ? "yes" : "no"}`).join("\n")}`,
        ].join("\n"),
        schema: Ranked,
      });
      const picked = data.choices.flatMap((c) => {
        const b = base.find((x) => x.food_key === c.food_key);
        return b ? [{ ...b, reason: c.reason.slice(0, 90) }] : [];
      });
      if (picked.length) { ranked = picked; ai = true; }
    } catch (e) {
      console.error("alternatives AI failed, using nutrition order", e instanceof Error ? e.message : e);
    }
  }
  if (!ai) ranked = [...base.filter((b) => b.at_home), ...base.filter((b) => !b.at_home)];
  return { from: foodKey, per_label: formatQty(per, from), options: ranked.slice(0, 4), ai, not_suggested };
}

/** Swaps an ingredient in every current plan of the household between two dates, recalculating nutrition. */
async function swap(a: Admin, userId: string, fromKey: string, toKey: string, fromDate: string, toDate: string) {
  const [cat, ppl] = await Promise.all([catalogue(a, userId), people(a, userId)]);
  const from = cat.find((f) => f.key === fromKey), to = cat.find((f) => f.key === toKey);
  if (!from || !to) throw new HttpError(404, "Unknown ingredient.");
  // Re-check on the server: the stand-in must suit everyone, whatever the app sent.
  const allowed = alternativeCandidates(from, cat, { diets: ppl.map((p) => p.diet_type), allergies: ppl.flatMap((p) => p.allergies), limit: 50 });
  if (!allowed.some((f) => f.key === toKey)) throw new HttpError(422, `${to.name} doesn't suit everyone's diet or allergies here.`);
  const why = heldBack(toKey, userId, await householdRules(a, userId, ppl));
  if (why) throw new HttpError(422, `${to.name}: ${why.toLowerCase()}.`);
  if (toDate < fromDate || addDays(fromDate, 14) < toDate) throw new HttpError(400, "Choose up to two weeks.");

  const { data: plans } = await a.from("meal_plans").select("id, plan_date, content, member_ids, member_totals")
    .contains("member_ids", [userId]).eq("status", "ready").gte("plan_date", fromDate).lte("plan_date", toDate);
  const foods = new Map<string, FoodLike>(cat.map((f) => [f.key, f]));
  let meals = 0, days = 0;
  for (const p of plans ?? []) {
    const { plan, changed } = replaceInPlan(p.content as DayPlan, fromKey, to, from);
    if (!changed) continue;
    const totals = { ...(p.member_totals ?? {}) } as Record<string, Record<string, unknown>>;
    for (const id of p.member_ids as string[]) {
      totals[id] = { ...(totals[id] ?? {}), totals: roundNutrients(memberDayTotals(plan, id, foods)) };
    }
    const { error } = await a.from("meal_plans").update({ content: plan, member_totals: totals }).eq("id", p.id);
    if (error) throw error;
    meals += changed; days++;
  }
  // The old ingredient's list choices (e.g. "unavailable") no longer apply.
  const scope = await kitchenScope(a, userId);
  await a.from("grocery_items").delete().eq("scope_id", scope).eq("origin", "plan").eq("food_key", fromKey);
  return { days, places: meals, to: to.name };
}

const Parsed = z.object({
  items: z.array(z.object({
    name: z.string(),
    quantity: z.number().nullable(),
    unit: z.enum(["g", "kg", "ml", "l", "pc"]).nullable(),
    expires_on: z.string().nullable(),
  })),
});
const MIME: Record<string, "image/jpeg" | "image/png" | "image/webp"> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** Reads "2 kg rice, a dozen eggs" or a photo of groceries into a draft list. Saved only after the person confirms. */
async function parse(a: Admin, userId: string, text: string | undefined, photoPath: string | undefined, today: string) {
  if (!text?.trim() && !photoPath) throw new HttpError(400, "Say or snap what you have.");
  await requireConsent(a, userId, ["ai_processing"]);
  await checkBudget(a, userId);
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (photoPath) {
    if (!photoPath.startsWith(`${userId}/`)) throw new HttpError(403, "That photo does not belong to you.");
    const media = MIME[photoPath.split(".").pop()?.toLowerCase() ?? ""];
    if (!media) throw new HttpError(400, "Photos must be JPEG, PNG or WebP.");
    const { data: file, error } = await a.storage.from("food-photos").download(photoPath);
    if (error || !file) throw new HttpError(404, "Photo not found.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    content.push({ type: "image", source: { type: "base64", media_type: media, data: btoa(s) } });
  }
  content.push({ type: "text", text: text?.trim() ? `What the person said (may mix Telugu, Hindi and English): ${text.trim().slice(0, 1000)}` : "List the groceries you can see." });
  const { data } = await structured({
    admin: a, task: photoPath ? "pantry_photo" : "pantry_voice", billTo: [userId], effort: "low", maxTokens: 3000, timeoutMs: 20_000,
    system: `List the grocery items mentioned or visible, one per item, with the quantity only if it was said or is printed on a pack (otherwise null). Use simple English names ("toor dal", "eggs", "tomatoes"). expires_on only if a date was said or is printed (YYYY-MM-DD, today is ${today}), else null. Do not guess quantities.`,
    content,
    schema: Parsed,
  });
  const cat = await catalogue(a, userId);
  return {
    items: data.items.slice(0, 30).map((it) => {
      const f = resolveFood(it.name, cat);
      const qty = it.quantity != null && it.unit ? toBase(it.quantity, it.unit, f ?? null) : null;
      return {
        name: f?.name ?? it.name, food_key: f?.key ?? null, unit: f?.unit ?? (it.unit === "ml" || it.unit === "l" ? "ml" : it.unit === "pc" ? "pc" : "g"),
        quantity: qty == null ? null : Math.round(qty * 10) / 10, quantity_label: qty != null && f ? formatQty(qty, f) : null,
        expires_on: it.expires_on && /^\d{4}-\d{2}-\d{2}$/.test(it.expires_on) && it.expires_on >= today ? it.expires_on : null,
      };
    }),
  };
}

serve(async (req) => {
  const { user, admin: a } = await requireUser(req);
  const body = await readJson<{ action?: string; food_key?: string; to_key?: string; from?: string; to?: string; text?: string; photo_path?: string }>(req);
  const { data: prof } = await a.from("profiles").select("timezone").eq("id", user.id).single();
  const today = localDate(new Date(), prof?.timezone ?? "Asia/Kolkata");
  const date = (s: string | undefined, d: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : d);
  switch (body.action) {
    case "alternatives":
      if (!body.food_key) throw new HttpError(400, "Which ingredient?");
      return json(req, await alternatives(a, user.id, body.food_key));
    case "swap":
      if (!body.food_key || !body.to_key) throw new HttpError(400, "Which ingredients?");
      return json(req, await swap(a, user.id, body.food_key, body.to_key, date(body.from, today), date(body.to, addDays(today, 6))));
    case "parse":
      return json(req, await parse(a, user.id, body.text, body.photo_path, today));
    default:
      throw new HttpError(400, "Unknown action.");
  }
});
