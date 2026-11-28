-- 053: удалить разовые копии таблиц от 31.10–01.11.2026 (RODO, минимизация данных).
-- contract: эти таблицы никогда не читал код приложения — это копии перед переносом
-- данных, с тех пор прошёл месяц, данные перенесены. В них лишние копии адресов и имён.

drop table if exists public.bak_forwarding_contractors_20261031;
drop table if exists public.bak_forwarding_expenses_20261031;
drop table if exists public.bak_forwarding_orders_20261031;
drop table if exists public.bak_forwarding_points_20261031;
drop table if exists public.bak_fwd_segment_stops_20261031;
drop table if exists public.bak_trips_20261031;
drop table if exists public.bak_trips_profit_mode_20261101;
