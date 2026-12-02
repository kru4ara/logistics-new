-- Маршрут заказа по дорогам (для карты): линия от точки погрузки до выгрузки,
-- посчитанная сервисом маршрутов (lib/routing/). Кэш: пересчитывается, только
-- когда меняются координаты заказа (route_key). Пишет только сервер (service_role);
-- читать можно тем, кто видит сам заказ — видимость наследуется от RLS trips.

create table if not exists public.trip_routes (
  trip_id uuid primary key references public.trips(id) on delete cascade,
  route_key text not null,
  line jsonb not null,
  meters integer,
  seconds integer,
  provider text not null,
  updated_at timestamptz not null default now()
);

create index if not exists trip_routes_route_key_idx on public.trip_routes (route_key);

alter table public.trip_routes enable row level security;

drop policy if exists trip_routes_select_visible_trip on public.trip_routes;
create policy trip_routes_select_visible_trip on public.trip_routes
  for select to authenticated
  using (exists (select 1 from public.trips t where t.id = trip_routes.trip_id));
