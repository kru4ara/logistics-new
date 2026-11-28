-- 054: водитель сборного рейса видит заказы своей группы (CMR каждого клиента).
--
-- В сборном рейсе (048) водитель назначен только на ведущий заказ; заказы
-- других клиентов (trips.group_id = id ведущего) не имели водителя и сегментов,
-- поэтому водитель не мог загрузить CMR по каждому из них, и они висели в
-- «ждём CMR». Теперь владение рейсом включает заказы группы, ведущий которой
-- принадлежит водителю (назначен целиком или на участок).
-- Только create or replace — прежние условия не меняются, добавлено третье.

create or replace function public.driver_owns_trip(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select exists (
    select 1 from public.trips t
    where t.id = p_trip_id
      and t.driver_id = public.current_driver_id()
  )
  or exists (
    select 1 from public.trip_segments s
    where s.trip_id = p_trip_id
      and s.driver_id = public.current_driver_id()
  )
  or exists (
    select 1 from public.trips m
    where m.id = p_trip_id
      and m.group_id is not null
      and m.group_id <> m.id
      and (
        exists (select 1 from public.trips l where l.id = m.group_id and l.driver_id = public.current_driver_id())
        or exists (select 1 from public.trip_segments s where s.trip_id = m.group_id and s.driver_id = public.current_driver_id())
      )
  );
$$;
