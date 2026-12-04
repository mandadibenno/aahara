// Your recipes: a home dish built from ingredients once, then logged by the serving and used by
// meal plans. Nutrition, diet and allergens come from the ingredients (core/ownFoods.ts).
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FOODS } from "@core/foods-data.ts";
import type { FoodLike } from "@core/nutrition.ts";
import { recipeFood } from "@core/ownFoods.ts";
import type { Recipe } from "@core/ownFoods.ts";
import { supabase } from "../lib/supabase.ts";
import { useUserId } from "../lib/hooks.ts";
import { saveRecipe, useOwnFoods } from "../lib/ownFoods.ts";
import type { OwnFoodRow } from "../lib/ownFoods.ts";
import { fmt } from "../lib/format.ts";
import { ChefHat, Plus, Trash2 } from "../components/icons.tsx";
import { Alert, Button, Chip, Empty, Field, Sheet, Skeleton, useToast } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";

const DIET_LABEL: Record<string, string> = { vegan: "Vegan", veg: "Vegetarian", egg: "Egg", nonveg: "Non-veg" };

export function Recipes() {
  const uid = useUserId();
  const own = useOwnFoods();
  const [editing, setEditing] = useState<OwnFoodRow | "new" | null>(null);
  const recipes = (own.data ?? []).filter((f) => f.recipe);

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Nourish" title="Recipes" sub="Your home dishes, worked out once from the ingredients. Log them by the serving; meal plans can use them too."
        actions={<Button size="sm" onClick={() => setEditing("new")}><Plus size={16} aria-hidden /> New recipe</Button>} />
      {own.isLoading ? <Skeleton height={160} /> : own.isError ? <Alert tone="bad">Couldn't load your recipes. Check your connection and try again.</Alert> : !recipes.length ? (
        <Empty icon={<ChefHat size={30} aria-hidden />} title="No recipes yet" action={<Button onClick={() => setEditing("new")}><Plus size={16} aria-hidden /> Add your first recipe</Button>}>
          Add the dishes you cook often, like your family's sambar or chicken curry, with the amounts you use for the whole pot.
        </Empty>
      ) : (
        <ul className="list-card" role="list">
          {recipes.map((r) => (
            <li key={r.id}>
              <button type="button" className="list-row" style={{ width: "100%", background: "none", border: 0, textAlign: "left", font: "inherit", cursor: "pointer" }} onClick={() => setEditing(r)}>
                <span className="grow">
                  <span className="bold">{r.name}</span>
                  <span className="xs muted" style={{ display: "block" }}>
                    Per serving: {fmt(r.kcal)} kcal · P {fmt(r.protein_g)} g · fibre {fmt(r.fibre_g)} g · {r.recipe!.servings} servings{r.owner_id !== uid ? " · from your household" : ""}
                  </span>
                </span>
                <Chip>{DIET_LABEL[r.diet ?? "nonveg"]}</Chip>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="xs muted">Nutrition is calculated from the food table for the raw ingredients you enter. Your health food rules also apply: a recipe made with something you should avoid isn't put in your plans.</p>

      <Sheet open={!!editing} onClose={() => setEditing(null)} title={editing === "new" ? "New recipe" : editing ? editing.name : ""}>
        {editing && <RecipeForm key={editing === "new" ? "new" : editing.id} existing={editing === "new" ? null : editing} own={own.data ?? []} onDone={() => setEditing(null)} />}
      </Sheet>
    </div>
  );
}

function RecipeForm({ existing, own, onDone }: { existing: OwnFoodRow | null; own: OwnFoodRow[]; onDone: () => void }) {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const readOnly = !!existing && existing.owner_id !== uid;
  const [name, setName] = useState(existing?.name ?? "");
  const [servings, setServings] = useState(String(existing?.recipe?.servings ?? 4));
  const [cooked, setCooked] = useState(existing?.recipe?.cooked_weight_g ? String(existing.recipe.cooked_weight_g) : "");
  const [items, setItems] = useState<{ food_key: string; amount: string }[]>(() => (existing?.recipe?.ingredients ?? []).map((i) => ({ food_key: i.food_key, amount: String(i.amount) })));
  const [steps, setSteps] = useState((existing?.recipe?.steps ?? []).join("\n"));
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Ingredients: reference foods and your packaged foods (not other recipes).
  const foods = useMemo(() => {
    const m = new Map<string, FoodLike & { aliases?: string[] }>(FOODS.map((f) => [f.key, f]));
    for (const f of own) if (!f.recipe) m.set(f.key, f);
    return m;
  }, [own]);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return [...foods.values()].filter((f) => f.name.toLowerCase().includes(q) || f.aliases?.some((a) => a.toLowerCase().includes(q))).slice(0, 8);
  }, [query, foods]);

  const recipe: Recipe = {
    servings: Number(servings),
    cooked_weight_g: cooked.trim() ? Number(cooked) : null,
    ingredients: items.map((i) => ({ food_key: i.food_key, amount: Number(i.amount.replace(",", ".")) })).filter((i) => Number.isFinite(i.amount)),
    steps: steps.split("\n"),
  };
  const result = items.length ? recipeFood(name || "Recipe", recipe, foods) : null;

  async function save() {
    setError(null);
    const r = recipeFood(name, recipe, foods);
    if (!r.ok) return setError(r.error);
    if (recipe.cooked_weight_g != null && !(recipe.cooked_weight_g > 0 && recipe.cooked_weight_g < 50_000)) return setError("Cooked weight should be in grams, e.g. 1200.");
    setBusy(true);
    try {
      await saveRecipe(uid, r, existing);
      await qc.invalidateQueries({ queryKey: ["custom_foods"] });
      toast(existing ? "Recipe saved" : "Recipe added");
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  async function remove() {
    if (!existing) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    setBusy(true);
    const { error: e } = await supabase.from("foods").delete().eq("id", existing.id);
    if (e) { setBusy(false); setError("Couldn't delete the recipe."); return; }
    await qc.invalidateQueries({ queryKey: ["custom_foods"] });
    toast("Recipe deleted");
    onDone();
  }

  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {readOnly && <p className="small muted">Added by someone in your household. Only they can change it.</p>}
      <Field label="Name">{(id) => <input id={id} className="input" maxLength={100} disabled={readOnly} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Tomato pappu" />}</Field>
      <div className="grid-2">
        <Field label="Servings">{(id) => <input id={id} className="input num" inputMode="decimal" disabled={readOnly} value={servings} onChange={(e) => setServings(e.target.value)} />}</Field>
        <Field label="Cooked weight (g)" hint="Optional: weigh the pot's contents">{(id) => <input id={id} className="input num" inputMode="numeric" disabled={readOnly} value={cooked} onChange={(e) => setCooked(e.target.value)} placeholder="e.g. 1200" />}</Field>
      </div>

      <div className="stack" style={{ ["--gap" as string]: "6px" }}>
        <strong className="small">Ingredients for the whole recipe (raw)</strong>
        {items.map((it, i) => {
          const f = foods.get(it.food_key);
          return (
            <div key={`${it.food_key}-${i}`} className="row nowrap" style={{ ["--gap" as string]: "8px" }}>
              <span className="grow small" style={{ minWidth: 0 }}>{f?.name ?? it.food_key}</span>
              <input className="input num" style={{ width: 84 }} inputMode="decimal" aria-label={`Amount of ${f?.name ?? it.food_key}`} disabled={readOnly}
                value={it.amount} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
              <span className="xs muted" style={{ width: 28 }}>{f?.unit === "pc" ? "pcs" : f?.unit}</span>
              {!readOnly && <button type="button" className="btn ghost sm" aria-label={`Remove ${f?.name ?? it.food_key}`} onClick={() => setItems(items.filter((_, j) => j !== i))}><Trash2 size={15} aria-hidden /></button>}
            </div>
          );
        })}
        {!readOnly && (
          <>
            <input className="input" aria-label="Add an ingredient" placeholder="Add an ingredient, e.g. toor dal" value={query} onChange={(e) => setQuery(e.target.value)} />
            {results.length > 0 && (
              <div className="row" style={{ ["--gap" as string]: "6px" }}>
                {results.map((f) => (
                  <button key={f.key} type="button" className="pick" onClick={() => { setItems([...items, { food_key: f.key, amount: f.unit === "pc" ? "1" : "100" }]); setQuery(""); }}>{f.name}</button>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {result && (result.ok ? (
        <div className="card small">
          <span className="bold">Per serving:</span> {fmt(result.per_serving.kcal)} kcal · protein {fmt(result.per_serving.protein_g, 1)} g · carbs {fmt(result.per_serving.carbs_g, 1)} g · fat {fmt(result.per_serving.fat_g, 1)} g · fibre {fmt(result.per_serving.fibre_g, 1)} g
          <span className="xs muted" style={{ display: "block", marginTop: 4 }}>
            {DIET_LABEL[result.food.diet]}{result.food.allergens.length ? ` · contains ${result.food.allergens.join(", ").replace(/_/g, " ")}` : ""}
            {result.food.grams_per_piece ? ` · one serving ≈ ${result.food.grams_per_piece} g` : ""}
          </span>
        </div>
      ) : <Alert tone="warn">{result.error}</Alert>)}

      <Field label="Steps (optional, one per line)">{(id) => <textarea id={id} className="input" rows={3} disabled={readOnly} value={steps} onChange={(e) => setSteps(e.target.value)} />}</Field>
      {error && <Alert tone="bad">{error}</Alert>}
      {!readOnly && <Button type="submit" block loading={busy}>{existing ? "Save recipe" : "Add recipe"}</Button>}
      {!readOnly && existing && <Button type="button" variant="danger" block loading={busy} onClick={remove}><Trash2 size={16} aria-hidden /> {confirmDelete ? "Tap again to delete" : "Delete recipe"}</Button>}
    </form>
  );
}
