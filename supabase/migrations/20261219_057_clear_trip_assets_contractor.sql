-- Заказ, где не осталось ни одного участка «Мы», не должен показывать нашу
-- машину, прицеп и водителя.
--
-- sync_trip_from_segment переносит в заказ машину/прицеп/водителя участка «Мы»,
-- но когда участок переводят на подрядчика (или удаляют), прежние значения
-- в заказе оставались: заявка 6946 (заказ 35Е) — участок у подрядчика,
-- а в заказе по-прежнему водитель и машина компании.
--
-- Правило: у заказа есть участки, и ни один из них не «Мы» → truck_id,
-- trailer_id, driver_id заказа очищаются. Заказы с участком «Мы» и заказы
-- без участков не трогаем (поведение как раньше).
-- Только create or replace / триггер и очистка подходящих заказов.

create or replace function public.clear_trip_assets_without_us_segment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trip uuid := coalesce(NEW.trip_id, OLD.trip_id);
begin
  if v_trip is null then
    return null;
  end if;
  if exists (select 1 from public.trip_segments where trip_id = v_trip)
     and not exists (select 1 from public.trip_segments where trip_id = v_trip and executor_type = 'us') then
    update public.trips
       set truck_id = null, trailer_id = null, driver_id = null
     where id = v_trip
       and (truck_id is not null or trailer_id is not null or driver_id is not null);
  end if;
  return null;
end;
$$;

revoke all on function public.clear_trip_assets_without_us_segment() from public, anon, authenticated;

drop trigger if exists trg_clear_trip_assets_without_us_segment on public.trip_segments;
create trigger trg_clear_trip_assets_without_us_segment
  after insert or delete or update of executor_type on public.trip_segments
  for each row execute function public.clear_trip_assets_without_us_segment();

-- Разово: заказы, где участки уже только у подрядчиков, а машина/водитель остались.
update public.trips t
   set truck_id = null, trailer_id = null, driver_id = null
 where exists (select 1 from public.trip_segments s where s.trip_id = t.id)
   and not exists (select 1 from public.trip_segments s where s.trip_id = t.id and s.executor_type = 'us')
   and (t.truck_id is not null or t.trailer_id is not null or t.driver_id is not null);
