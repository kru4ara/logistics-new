-- 055: остаток топлива на старте следующего рейса пересчитывается сам.
--
-- start_fuel_level рейса заполняется один раз — остатком предыдущего рейса машины
-- (app/trips/[id]/segment-actions.ts → lib/fuel.ts). Если потом у предыдущего рейса
-- меняется остаток (заправку добавили задним числом, пришёл расход по GPS,
-- поправили топливо на старте), следующий рейс так и оставался со старым числом.
--
-- Теперь триггеры на trips и trip_expenses пересчитывают старт следующего рейса
-- той же машины — но только если он был равен старому остатку предыдущего
-- (то есть взят из него, а не введён вручную по замеру бака). Изменение
-- start_fuel_level следующего рейса снова срабатывает триггером — цепочка идёт
-- дальше, пока значения совпадают.
--
-- Формула остатка — та же, что в lib/fuel.ts computeFuelLevel:
--   max(0, round1(старт + заправки − расход)), расход учитывается, если > 0.
-- Только create or replace / create trigger — старый код не затронут.

create or replace function public.trip_fuel_left(p_start numeric, p_refuel numeric, p_actual numeric)
returns numeric
language sql
immutable
as $$
  select greatest(0, round(coalesce(p_start, 0) + coalesce(p_refuel, 0)
    - case when coalesce(p_actual, 0) > 0 then p_actual else 0 end, 1));
$$;

-- Номер рейса — текст; сортируем по числу, нечисловые — в конец.
create or replace function public.trip_number_value(p text)
returns bigint
language sql
immutable
as $$
  select case when p ~ '^\s*\d{1,15}\s*$' then trim(p)::bigint end;
$$;

create or replace function public.cascade_trip_fuel(p_trip_id uuid, p_old_left numeric, p_new_left numeric)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  cur record;
  nxt record;
begin
  if p_old_left is null or p_new_left is null or p_old_left = p_new_left then
    return;
  end if;

  select truck_id, public.trip_number_value(trip_number) as num
    into cur
    from public.trips where id = p_trip_id;
  if cur.truck_id is null or cur.num is null then
    return;
  end if;

  select id, start_fuel_level
    into nxt
    from public.trips
   where truck_id = cur.truck_id
     and id <> p_trip_id
     and public.trip_number_value(trip_number) > cur.num
   order by public.trip_number_value(trip_number)
   limit 1;

  -- Старт следующего был взят из старого остатка → подтягиваем к новому.
  -- Пустой/нулевой или отличающийся (замер вручную) — не трогаем.
  if nxt.id is not null and coalesce(nxt.start_fuel_level, 0) > 0
     and abs(nxt.start_fuel_level - p_old_left) < 0.05 then
    update public.trips set start_fuel_level = p_new_left where id = nxt.id;
  end if;
end;
$$;

-- Рейс: изменились старт или расход → остаток другой.
create or replace function public.trg_trip_fuel_cascade()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  refuel numeric;
begin
  select coalesce(sum(liters), 0) into refuel
    from public.trip_expenses where trip_id = new.id and category = 'fuel';
  perform public.cascade_trip_fuel(
    new.id,
    public.trip_fuel_left(old.start_fuel_level, refuel, old.actual_liters),
    public.trip_fuel_left(new.start_fuel_level, refuel, new.actual_liters)
  );
  return null;
end;
$$;

drop trigger if exists trg_trip_fuel_cascade on public.trips;
create trigger trg_trip_fuel_cascade
  after update of start_fuel_level, actual_liters on public.trips
  for each row
  when (old.start_fuel_level is distinct from new.start_fuel_level
        or old.actual_liters is distinct from new.actual_liters)
  execute function public.trg_trip_fuel_cascade();

-- Заправка: добавили, изменили или удалили расход «топливо».
create or replace function public.trg_fuel_expense_cascade()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  tid uuid;
  t record;
  refuel_now numeric;
  refuel_before numeric;
begin
  for tid in
    select distinct x from unnest(array[
      case when tg_op <> 'INSERT' then old.trip_id end,
      case when tg_op <> 'DELETE' then new.trip_id end
    ]) as x where x is not null
  loop
    select start_fuel_level, actual_liters into t from public.trips where id = tid;
    if not found then
      continue;
    end if;
    select coalesce(sum(liters), 0) into refuel_now
      from public.trip_expenses where trip_id = tid and category = 'fuel';
    refuel_before := refuel_now;
    if tg_op <> 'DELETE' and new.trip_id = tid and new.category = 'fuel' then
      refuel_before := refuel_before - coalesce(new.liters, 0);
    end if;
    if tg_op <> 'INSERT' and old.trip_id = tid and old.category = 'fuel' then
      refuel_before := refuel_before + coalesce(old.liters, 0);
    end if;
    perform public.cascade_trip_fuel(
      tid,
      public.trip_fuel_left(t.start_fuel_level, refuel_before, t.actual_liters),
      public.trip_fuel_left(t.start_fuel_level, refuel_now, t.actual_liters)
    );
  end loop;
  return null;
end;
$$;

-- Только топливные расходы: остальные категории на остаток не влияют.
drop trigger if exists trg_fuel_expense_cascade on public.trip_expenses;
drop trigger if exists trg_fuel_expense_cascade_ins on public.trip_expenses;
create trigger trg_fuel_expense_cascade_ins
  after insert on public.trip_expenses
  for each row when (new.category = 'fuel')
  execute function public.trg_fuel_expense_cascade();
drop trigger if exists trg_fuel_expense_cascade_upd on public.trip_expenses;
create trigger trg_fuel_expense_cascade_upd
  after update of liters, category, trip_id on public.trip_expenses
  for each row when (old.category = 'fuel' or new.category = 'fuel')
  execute function public.trg_fuel_expense_cascade();
drop trigger if exists trg_fuel_expense_cascade_del on public.trip_expenses;
create trigger trg_fuel_expense_cascade_del
  after delete on public.trip_expenses
  for each row when (old.category = 'fuel')
  execute function public.trg_fuel_expense_cascade();
