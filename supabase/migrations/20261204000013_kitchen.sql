-- Smart grocery and kitchen.
--
-- The shopping list itself is never stored: it is worked out from the current meal plans, the kitchen
-- stock below and the person's own choices (core/grocery.ts). That's why a changed or regenerated plan
-- updates the list straight away, can't create duplicates, and never removes items you added.
--
-- Everything is shared by the household (or belongs to the person, if they have no household).
-- Additive only: no existing table or data is changed.

create or replace function public.kitchen_scope(p_user uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce((select m.household_id from public.household_members m where m.user_id = p_user), p_user);
$$;
revoke all on function public.kitchen_scope(uuid) from public;
grant execute on function public.kitchen_scope(uuid) to authenticated, service_role;

-- What's in the kitchen. Quantity is in the food's base unit (g, ml or pieces); null = "we have it", uncounted.
create table public.pantry_items (
  id uuid primary key default gen_random_uuid(),
  scope_id uuid not null default public.kitchen_scope(auth.uid()),
  food_key text check (food_key ~ '^[a-z0-9_]{2,60}$'),
  name text not null check (char_length(name) between 1 and 80),
  quantity numeric check (quantity >= 0 and quantity < 1000000),
  unit text not null default 'g' check (unit in ('g', 'ml', 'pc')),
  expires_on date,
  -- The last price paid, per kg, per litre or per piece (rupees). Only ever typed in by the person.
  price_per_unit numeric check (price_per_unit >= 0 and price_per_unit < 1000000),
  price_updated_at timestamptz,
  source text not null default 'manual' check (source in ('manual', 'purchase', 'voice', 'photo', 'assistant', 'alexa')),
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index pantry_items_food on public.pantry_items (scope_id, food_key); -- blank food keys never clash
create unique index pantry_items_name on public.pantry_items (scope_id, lower(name)) where food_key is null;
create trigger pantry_items_updated before update on public.pantry_items for each row execute function public.set_updated_at();

-- Your choices on the list: ticks, edited quantities, removals, "move to next list", and items you added.
create table public.grocery_items (
  id uuid primary key default gen_random_uuid(),
  scope_id uuid not null default public.kitchen_scope(auth.uid()),
  origin text not null check (origin in ('plan', 'manual')),
  food_key text check (food_key ~ '^[a-z0-9_]{2,60}$'),
  name text not null check (char_length(name) between 1 and 80),
  section text check (section in ('vegetables', 'fruits', 'dairy', 'protein', 'grains', 'nuts', 'spices', 'essentials', 'other')),
  status text not null default 'open' check (status in ('open', 'in_cart', 'unavailable', 'removed')),
  quantity numeric check (quantity >= 0 and quantity < 1000000),
  unit text check (unit in ('g', 'ml', 'pc')),
  qty_override numeric check (qty_override >= 0 and qty_override < 1000000),
  cart_qty numeric check (cart_qty >= 0 and cart_qty < 1000000),
  for_date date,
  hold_until date,
  applies_through date,
  note text check (char_length(note) <= 200),
  source text not null default 'app' check (source in ('app', 'assistant', 'alexa')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (origin = 'manual' or food_key is not null)
);
-- One choice per planned ingredient, and one row per item you added: no duplicates, however often plans change.
create unique index grocery_items_food on public.grocery_items (scope_id, origin, food_key);
create unique index grocery_items_named on public.grocery_items (scope_id, lower(name)) where origin = 'manual' and food_key is null;
create trigger grocery_items_updated before update on public.grocery_items for each row execute function public.set_updated_at();

-- Confirmed changes to the stock (purchases, cooked meals). The key makes each one count once,
-- even if the button is pressed twice or an offline change is sent again.
create table public.kitchen_events (
  id uuid primary key default gen_random_uuid(),
  scope_id uuid not null,
  key text not null check (char_length(key) between 3 and 120),
  kind text not null check (kind in ('purchase', 'usage', 'adjust')),
  plan_date date,
  slot public.meal_slot,
  detail jsonb not null default '[]',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (scope_id, key)
);
create index kitchen_events_usage on public.kitchen_events (scope_id, plan_date) where kind = 'usage';

alter table public.pantry_items enable row level security;
alter table public.grocery_items enable row level security;
alter table public.kitchen_events enable row level security;

create policy "pantry: household" on public.pantry_items for all to authenticated
  using (scope_id = public.kitchen_scope((select auth.uid()))) with check (scope_id = public.kitchen_scope((select auth.uid())));
create policy "grocery items: household" on public.grocery_items for all to authenticated
  using (scope_id = public.kitchen_scope((select auth.uid()))) with check (scope_id = public.kitchen_scope((select auth.uid())));
create policy "kitchen events: household reads" on public.kitchen_events for select to authenticated
  using (scope_id = public.kitchen_scope((select auth.uid())));

grant select, insert, update, delete on public.pantry_items, public.grocery_items to authenticated;
grant select on public.kitchen_events to authenticated;
grant all on public.pantry_items, public.grocery_items, public.kitchen_events to service_role;

-- Applies one confirmed change to the stock, once. p_changes: [{food_key, name, unit, delta, price_per_unit?, expires_on?}].
-- Purchases add stock (creating the item if needed); cooked meals only take from what's recorded.
-- p_clear removes the list rows the change settles (bought items). Returns false if this key was already applied.
create or replace function public.kitchen_apply(
  p_key text, p_kind text, p_changes jsonb, p_clear uuid[] default '{}', p_plan_date date default null, p_slot public.meal_slot default null
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_scope uuid;
  c jsonb;
  v_delta numeric;
begin
  if v_user is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if p_kind not in ('purchase', 'usage', 'adjust') then raise exception 'bad kind'; end if;
  if jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) > 200 then raise exception 'bad changes'; end if;
  v_scope := public.kitchen_scope(v_user);

  insert into public.kitchen_events (scope_id, key, kind, plan_date, slot, detail, created_by)
  values (v_scope, p_key, p_kind, p_plan_date, p_slot, p_changes, v_user)
  on conflict (scope_id, key) do nothing;
  if not found then return false; end if;

  for c in select value from jsonb_array_elements(p_changes) loop
    v_delta := coalesce((c->>'delta')::numeric, 0);
    if c->>'food_key' is null then continue; end if;
    if p_kind = 'usage' then
      update public.pantry_items set quantity = case when quantity is null then null else greatest(0, round(quantity + v_delta, 1)) end, updated_by = v_user
      where scope_id = v_scope and food_key = c->>'food_key';
    else
      insert into public.pantry_items (scope_id, food_key, name, unit, quantity, price_per_unit, price_updated_at, expires_on, source, updated_by)
      values (v_scope, c->>'food_key', left(coalesce(c->>'name', c->>'food_key'), 80), coalesce(c->>'unit', 'g'), greatest(0, round(v_delta, 1)),
        (c->>'price_per_unit')::numeric, case when c ? 'price_per_unit' then now() end, (c->>'expires_on')::date,
        case when p_kind = 'purchase' then 'purchase' else 'manual' end, v_user)
      on conflict (scope_id, food_key) do update set
        quantity = case when public.pantry_items.quantity is null then null else greatest(0, round(public.pantry_items.quantity + v_delta, 1)) end,
        price_per_unit = coalesce((c->>'price_per_unit')::numeric, public.pantry_items.price_per_unit),
        price_updated_at = case when c ? 'price_per_unit' then now() else public.pantry_items.price_updated_at end,
        expires_on = coalesce((c->>'expires_on')::date, public.pantry_items.expires_on),
        updated_by = v_user;
    end if;
  end loop;

  delete from public.grocery_items where scope_id = v_scope and id = any (coalesce(p_clear, '{}'));
  return true;
end;
$$;
revoke all on function public.kitchen_apply(text, text, jsonb, uuid[], date, public.meal_slot) from public;
grant execute on function public.kitchen_apply(text, text, jsonb, uuid[], date, public.meal_slot) to authenticated, service_role;
