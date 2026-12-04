// Next-day meal planning for one person or a whole household.
// The AI chooses dishes and rough quantities; code then removes anything that
// breaks an allergy, diet or health food rule (core/foodRules.ts), computes nutrition from the food table, and
// rescales portions to each person's targets (core/planner.ts).
import { z } from "zod";
import { checkBudget, SAFETY_RULES, structured } from "./ai.ts";
import type { Effort } from "./ai.ts";
import { contextText, FOOD_CATALOG, loadFoods, memberContext } from "./health.ts";
import type { MemberContext } from "./health.ts";
import { balancePlan, fixPieceAmounts, MEAL_SLOTS, memberDayTotals, validatePlan } from "./core/planner.ts";
import type { DayPlan, MealSlot, MemberTarget } from "./core/planner.ts";
import { SLOT_LABELS } from "./core/planner.ts";
import { rulesWithOwnFoods } from "./core/ownFoods.ts";
import { currentPlan } from "./plans.ts";
import { foodConflicts } from "./core/safety.ts";
import { enforceFoodRules, foodRulesFor, rulesPromptText } from "./core/foodRules.ts";
import type { FoodRule } from "./core/foodRules.ts";
import { roundNutrients } from "./core/nutrition.ts";
import { weekdayOf } from "./core/time.ts";
import { HttpError } from "./http.ts";
import { hasConsent } from "./supabase.ts";
import type { Admin } from "./supabase.ts";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const PLAN_SYSTEM = `You are the meal-planning engine of Ojas, a personal nutrition app for people in India, mainly Telangana and South Indian home cooking. You plan one day of meals.

How to plan:
- Practical, affordable home-made Indian and South Indian food: idli, dosa, pesarattu, upma, pongal, poha, rice with pappu / sambar / rasam / curd, jonna rotte, ragi, millets, chapati, seasonal vegetables and fruit, and eggs, chicken or fish where the diet allows. No expensive imported or "diet" products. No supplements.
- Shared household: cook once where possible. Each dish has one portion per person, sized to that person's targets. A person may have no portion of a dish that does not suit them (for example a vegetarian and a chicken curry); give them an alternative in the same meal.
- Fit each person's routine: breakfast before work, a lunchbox that travels well if they eat lunch at work, a light dinner 2-3 hours before sleep. Use 5-7 eating occasions (early tea/water, breakfast, mid-morning, lunch, evening snack, dinner; bedtime is optional).
- Aim for each person's calories within ±5%, protein at or above target, fibre at or above target, cooking oil plus ghee about 3-4 teaspoons per person for the whole day, added sugar no more than 1-2 teaspoons. The app rescales staple portions afterwards, so focus on good choices and sensible proportions rather than exact arithmetic.
- Respect allergies and diet type strictly. Use the medical context to choose foods, never to treat: low HDL → more fish, nuts, fibre, fewer refined carbs and fried foods; raised HbA1c or glucose → lower glycaemic load and measured rice; low haemoglobin or ferritin → iron-rich foods with vitamin C; high uric acid → avoid organ meats and very large protein loads.
- Use yesterday's intake, activity and sleep. After an active day or short sleep, keep hunger in check with protein and fibre. Never "make up" for overeating by planning below the calorie floor.
- Vary dishes from the last 7 days.
- Use ONLY food_key values from the catalogue below, or custom foods listed in the request. Amounts are grams for "100 g" foods, millilitres for "100 ml" foods and a number of pieces for "piece" foods. Build home-cooked dishes from raw ingredients (pesarattu = moong_whole + oil + onion; dal = toor_dal + tomato + oil). Piece items such as idli, dosa, phulka, jowar_roti and egg are fine; a piece amount is a count (tea_milk_half_sugar 1 = one cup), never grams or ml. Model tea or coffee as milk_toned + sugar if the person drinks it.
- Meal titles name the actual food ("Pesarattu with curd", "Rice, tomato pappu and beans poriyal"), never vague labels like "Healthy lunch" or "Light dinner".
- Every meal gets a short, practical "swap": a cheaper or quicker alternative with similar nutrition.
- serving_hint is a kitchen measure, e.g. "1 katori (150 ml)", "2 medium", "3 phulkas".
- rationale: one to three short sentences, in plain language, on what you adjusted for today and why.
- steps: for each cooked dish, 2 to 5 short home-cooking steps for the whole household quantity (about 12 words each). Ready-made or raw items (fruit, curd, milk, tea) get no steps.
- prep_ahead: work that must happen ahead, as short spoken-style tasks (under 12 words, no amounts): "night_before" for soaking dals or chana, setting curd, fermenting batter, thawing; "morning" for chopping or packing the lunchbox. Leave it empty if nothing needs doing ahead. Never mention health, weight or medical reasons.

${SAFETY_RULES}

Food catalogue (key | name | nutrition | category | diet | allergens):
${FOOD_CATALOG}`;

function planSchema(labels: [string, ...string[]]) {
  return z.object({
    rationale: z.string(),
    meals: z.array(z.object({
      slot: z.enum(MEAL_SLOTS),
      time: z.string().describe("Local time, HH:MM"),
      title: z.string(),
      swap: z.string(),
      dishes: z.array(z.object({
        name: z.string(),
        notes: z.string().nullable(),
        steps: z.array(z.string()).max(6),
        portions: z.array(z.object({
          person: z.enum(labels),
          serving_hint: z.string().nullable(),
          ingredients: z.array(z.object({ food_key: z.string(), amount: z.number() })),
        })),
      })),
    })),
    prep_ahead: z.array(z.object({
      when: z.enum(["night_before", "morning"]),
      task: z.string(),
      for_slot: z.enum(MEAL_SLOTS).nullable(),
    })).max(6),
  });
}

export interface PlanRequest {
  memberIds: string[];
  ownerId: string;
  householdId: string | null;
  date: string;
  origin: "agent" | "user";
  notes?: string | null;
  availableIngredients?: string | null;
  /** Change only this meal of the existing plan for the date; the rest of the day stays. */
  onlySlot?: MealSlot | null;
}

/** What's recorded in the kitchen (soonest to expire first), so plans use what's at home before buying more. */
async function kitchenStockText(a: Admin, userId: string, date: string): Promise<string> {
  try {
    const { data: scope } = await a.rpc("kitchen_scope", { p_user: userId });
    if (!scope) return "";
    const { data } = await a.from("pantry_items").select("food_key, name, quantity, expires_on").eq("scope_id", scope)
      .not("food_key", "is", null).order("expires_on", { ascending: true, nullsFirst: false }).limit(40);
    const rows = (data ?? []).filter((p) => p.quantity == null || Number(p.quantity) > 0);
    if (!rows.length) return "";
    const item = (p: { food_key: string; name: string; quantity: number | null; expires_on: string | null }) =>
      `${p.name.split(/[,(]/)[0].trim()} [${p.food_key}]${p.quantity != null ? ` ${Math.round(Number(p.quantity))}` : ""}${p.expires_on && p.expires_on <= date ? " (use today)" : p.expires_on ? ` (use by ${p.expires_on})` : ""}`;
    return `Kitchen stock (use these first where they fit, especially items to use soon; food_key in brackets, amount in the food's unit): ${rows.map(item).join(", ")}.`;
  } catch {
    return "";
  }
}

/** Instruction for changing one meal and keeping the rest of the day. */
function changeOneText(plan: DayPlan, slot: MealSlot): string {
  const current = plan.meals.find((m) => m.slot === slot);
  const rest = plan.meals.filter((m) => m.slot !== slot).map((m) => `${m.time} ${SLOT_LABELS[m.slot]}: ${m.title}`).join("; ");
  return `Change only the ${SLOT_LABELS[slot].toLowerCase()} (${slot}). Return exactly one meal, with slot "${slot}", that is clearly different from the current "${current?.title ?? ""}" and fits the rest of the day, which stays as it is: ${rest || "nothing else planned"}. Keep its time near ${current?.time ?? "the usual time"}. Put prep_ahead tasks only for this meal (for_slot "${slot}"); keep the rationale short.`;
}

/** The kitchen's weekly food budget, if someone set one. */
async function budgetText(a: Admin, userId: string, people: number): Promise<string> {
  try {
    const { data: scope } = await a.rpc("kitchen_scope", { p_user: userId });
    if (!scope) return "";
    const { data } = await a.from("kitchen_settings").select("weekly_budget_inr").eq("scope_id", scope).maybeSingle();
    const week = data?.weekly_budget_inr;
    if (!week) return "";
    return `Food budget: about ₹${week} a week for this kitchen (${people === 1 ? "one person" : `${people} people`}), roughly ₹${Math.round(week / 7)} a day for everything bought. Choose economical everyday foods (dals, seasonal vegetables, eggs, millets, curd) and keep costly items (paneer, nuts, mutton, prawns, imported fruit) occasional so the week stays within it.`;
  } catch {
    return "";
  }
}

export async function generateDayPlan(a: Admin, req: PlanRequest): Promise<{ planId: string; members: string[]; warnings: string[] }> {
  // Only people who consented to AI processing and finished onboarding are planned for.
  const eligible: string[] = [];
  for (const id of req.memberIds) {
    const { data: prof } = await a.from("profiles").select("onboarded_at").eq("id", id).maybeSingle();
    if (prof?.onboarded_at && (await hasConsent(a, id, "ai_processing"))) eligible.push(id);
  }
  if (!eligible.length) throw new HttpError(403, "Nobody in this plan has turned on AI planning.", "consent_ai_processing");
  for (const id of eligible) await checkBudget(a, id);

  const labels = ["A", "B", "C", "D"].slice(0, eligible.length) as [string, ...string[]];
  const contexts: MemberContext[] = [];
  for (let i = 0; i < eligible.length; i++) contexts.push(await memberContext(a, eligible[i], req.date, labels[i]));
  const foods = await loadFoods(a, eligible);
  // Food rules from each person's labs and conditions, enforced below whatever the AI returns.
  // Own foods (recipes, packaged foods) inherit the rules through their ingredients, sugar and salt.
  const rules = new Map<string, FoodRule[]>(contexts.map((c) => [c.id, rulesWithOwnFoods(foodRulesFor({ labs: c.labs, conditions: c.conditions, today: req.date, vitals: c.readings }), foods.values())]));
  const custom = [...foods.values()].filter((f) => f.key.startsWith("u_"));
  const base = req.onlySlot ? await currentPlan(a, req.ownerId, req.date) : null;
  if (req.onlySlot && !base?.content.meals.some((m) => m.slot === req.onlySlot)) throw new HttpError(404, "That meal isn't in the plan any more. Refresh and try again.", "no_meal");

  const content = [
    `Plan the meals for ${WEEKDAYS[weekdayOf(req.date)]}, ${req.date}, for ${eligible.length === 1 ? "one person" : `${eligible.length} people who live together and want to share meals where it suits both`}.`,
    ...contexts.map(contextText),
    ...contexts.map((c) => rulesPromptText(c.label, rules.get(c.id) ?? [])),
    custom.length ? `Custom foods (per 100 g or 100 ml; "pc" means per piece or, for recipes, per serving): ${custom.map((f) => `${f.key} | ${f.name}${f.recipe ? " (home recipe)" : f.barcode || f.brand ? " (packaged)" : ""} | P ${f.protein_g} C ${f.carbs_g} F ${f.fat_g} fibre ${f.fibre_g} | ${f.unit} | ${f.diet ?? "nonveg"}${f.allergens?.length ? ` | allergens: ${f.allergens.join(",")}` : ""}`).join("; ")}` : "",
    req.notes ? `Requests from the household: ${req.notes.slice(0, 600)}` : "",
    req.availableIngredients ? `Ingredients at home to use up: ${req.availableIngredients.slice(0, 600)}` : "",
    await kitchenStockText(a, eligible[0], req.date),
    await budgetText(a, eligible[0], eligible.length),
    base ? changeOneText(base.content, req.onlySlot!) : "",
  ].filter(Boolean).join("\n\n");

  const { data, model } = await structured({
    admin: a,
    task: "daily_plan",
    billTo: eligible,
    system: PLAN_SYSTEM,
    content,
    schema: planSchema(labels),
    // Lower to "low" on the Supabase free plan if plans hit the 150-second function limit.
    effort: (Deno.env.get("AI_EFFORT_PLAN") as Effort) || "medium",
    maxTokens: 16000,
  });

  // Map labels to people and drop anything unsafe or unknown.
  const warnings: string[] = [];
  // Logs are readable by the plan owner, so they say that a health rule applied, not which one.
  const healthNote = (name: string, notes: string[]) => { if (notes.length) warnings.push(`${name}: ${notes.length} change${notes.length === 1 ? "" : "s"} for their health food rules.`); };
  const labelToId = new Map(labels.map((l, i) => [l, eligible[i]]));
  const plan: DayPlan = {
    rationale: data.rationale,
    meals: data.meals.map((m) => ({
      slot: m.slot,
      time: /^\d{2}:\d{2}$/.test(m.time) ? m.time : "12:00",
      title: m.title,
      swap: m.swap,
      dishes: m.dishes.map((d) => ({
        name: d.name,
        notes: d.notes,
        steps: (d.steps ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 6),
        portions: d.portions.map((p) => ({
          member_id: labelToId.get(p.person) ?? "",
          serving_hint: p.serving_hint,
          ingredients: p.ingredients.filter((i) => {
            if (!foods.has(i.food_key)) {
              warnings.push(`Removed unknown food "${i.food_key}" from ${d.name}.`);
              return false;
            }
            return i.amount > 0 && i.amount < 2000;
          }),
        })),
      })),
    })),
    prep_ahead: (data.prep_ahead ?? []).map((p) => ({ when: p.when, task: p.task.trim().slice(0, 120), for_slot: p.for_slot ?? null })).filter((p) => p.task),
  };

  if (base && req.onlySlot) {
    const fresh = plan.meals.find((m) => m.slot === req.onlySlot);
    if (!fresh) throw new HttpError(502, "The new meal didn't come back. Try again.", "plan_invalid");
    plan.meals = [...structuredClone(base.content.meals).filter((m) => m.slot !== req.onlySlot), fresh];
    plan.rationale = base.content.rationale;
    plan.prep_ahead = [...(base.content.prep_ahead ?? []).filter((p) => p.for_slot !== req.onlySlot), ...(plan.prep_ahead ?? []).filter((p) => p.for_slot === req.onlySlot)];
  }
  for (const ctx of contexts) {
    const keys = plan.meals.flatMap((m) => m.dishes.flatMap((d) => d.portions.filter((p) => p.member_id === ctx.id).flatMap((p) => p.ingredients.map((i) => i.food_key))));
    const conflicts = foodConflicts(keys, foods, { allergies: ctx.profile.allergies, diet: ctx.profile.diet_type });
    if (!conflicts.length) continue;
    const bad = new Set(conflicts.map((c) => c.food_key));
    for (const m of plan.meals) for (const d of m.dishes) for (const p of d.portions) {
      if (p.member_id === ctx.id) p.ingredients = p.ingredients.filter((i) => !bad.has(i.food_key));
    }
    warnings.push(...conflicts.map((c) => `Removed ${foods.get(c.food_key)?.name ?? c.food_key} for ${ctx.profile.display_name}: ${c.reason}.`));
  }
  for (const ctx of contexts) {
    healthNote(ctx.profile.display_name, enforceFoodRules(plan, ctx.id, rules.get(ctx.id) ?? [], foods));
  }
  for (const m of plan.meals) {
    for (const d of m.dishes) d.portions = d.portions.filter((p) => p.member_id && p.ingredients.length);
    m.dishes = m.dishes.filter((d) => d.portions.length);
  }
  plan.meals = plan.meals.filter((m) => m.dishes.length).sort((x, y) => x.time.localeCompare(y.time));

  const errors = validatePlan(plan, foods, eligible).filter((i) => i.level === "error");
  if (errors.length) throw new HttpError(502, `Generated plan failed checks: ${errors.map((e) => e.message).join("; ")}`, "plan_invalid");

  const targets: MemberTarget[] = contexts.map((c) => ({
    member_id: c.id,
    kcal: c.targets.targets.kcal,
    protein_g: c.targets.targets.protein_g,
    fibre_g: c.targets.targets.fibre_g,
    kcal_floor: c.targets.floor,
  }));
  warnings.push(...fixPieceAmounts(plan, foods));
  const balanced = balancePlan(plan, foods, targets);
  // Rescaling may enlarge a limited staple (white rice) again: limits win over calorie targets.
  // Nothing about the rules is stored in the plan, which the whole household can read.
  for (const c of contexts) {
    healthNote(c.profile.display_name, enforceFoodRules(balanced.plan, c.id, rules.get(c.id) ?? [], foods));
    for (const m of balanced.plan.meals) for (const d of m.dishes) d.portions = d.portions.filter((p) => p.member_id !== c.id || p.ingredients.length);
  }
  const memberTotals: Record<string, unknown> = {};
  for (const c of contexts) {
    const r = balanced.report[c.id];
    memberTotals[c.id] = {
      name: c.profile.display_name,
      totals: roundNutrients(memberDayTotals(balanced.plan, c.id, foods)),
      target: c.targets.targets,
      target_source: c.targets.source,
      adjustments: r.changes,
    };
  }

  const row = {
    plan_date: req.date,
    household_id: req.householdId,
    owner_id: req.ownerId,
    member_ids: eligible,
    origin: req.origin,
    content: balanced.plan,
    member_totals: memberTotals,
    rationale: plan.rationale,
    model,
  };
  // The database allows one ready plan per household (or person) and day. If another plan job
  // finished between our supersede and insert, replace that one too instead of failing the job.
  for (let attempt = 0; ; attempt++) {
    await supersedePlans(a, req.date, req.householdId, req.ownerId);
    const { data, error } = await a.from("meal_plans").insert(row).select("id").single();
    if (!error) return { planId: data.id, members: eligible, warnings };
    if (error.code !== "23505" || attempt >= 2) throw error;
  }
}

async function supersedePlans(a: Admin, date: string, householdId: string | null, ownerId: string): Promise<void> {
  const q = a.from("meal_plans").update({ status: "superseded" }).eq("plan_date", date).eq("status", "ready");
  const { error } = householdId ? await q.eq("household_id", householdId) : await q.is("household_id", null).eq("owner_id", ownerId);
  if (error) throw error;
}
