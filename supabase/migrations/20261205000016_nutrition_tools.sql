-- Phase 5: packaged foods (barcode and nutrition label), recipes, and a weekly food budget.
--
-- Packaged foods and recipes are the person's own foods (owner_id set, key 'u_...'), so the
-- existing search, logging and planning use them like any other food.

alter table public.foods
  add column barcode text check (barcode ~ '^[0-9]{8,14}$'),
  -- Per 100 g / 100 ml (or per piece). Used to apply health food rules to packaged foods.
  add column sugar_g numeric check (sugar_g >= 0 and sugar_g <= 100),
  add column salt_g numeric check (salt_g >= 0 and salt_g <= 100),
  add column brand text check (char_length(brand) <= 80),
  -- For recipes: {"servings": n, "ingredients": [{"food_key": "...", "amount": n}], "cooked_weight_g": n|null, "steps": [...]}
  add column recipe jsonb check (recipe is null or (jsonb_typeof(recipe) = 'object' and jsonb_typeof(recipe -> 'ingredients') = 'array'
    and jsonb_array_length(recipe -> 'ingredients') between 1 and 40)),
  add column updated_at timestamptz not null default now();

-- Reference foods never carry these; only a person's own foods do.
alter table public.foods add constraint foods_own_extras check (owner_id is not null or (barcode is null and recipe is null));
create unique index foods_owner_barcode on public.foods (owner_id, barcode) where barcode is not null;
create trigger foods_updated before update on public.foods for each row execute function public.set_updated_at();

-- Shared by everyone who cooks from the same kitchen (the household, or just you).
create table public.kitchen_settings (
  scope_id uuid primary key default public.kitchen_scope(auth.uid()),
  weekly_budget_inr integer check (weekly_budget_inr between 100 and 100000),
  updated_by uuid references auth.users (id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now()
);
create trigger kitchen_settings_updated before update on public.kitchen_settings for each row execute function public.set_updated_at();
alter table public.kitchen_settings enable row level security;
create policy "kitchen settings: household" on public.kitchen_settings for all to authenticated
  using (scope_id = public.kitchen_scope((select auth.uid()))) with check (scope_id = public.kitchen_scope((select auth.uid())));
grant select, insert, update, delete on public.kitchen_settings to authenticated;
grant all on public.kitchen_settings to service_role;
