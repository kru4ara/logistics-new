-- 052: увольнение водителя и сроки хранения его документов (RODO, ст. 5 ust. 1 lit. e).
--
-- dismissed_at — дата увольнения: водитель уходит из выбора на рейсы, напоминания
-- о его документах отключаются. Через срок из lib/retention-rules.ts ежедневная
-- очистка (/api/cron/retention) стирает номера документов, дату рождения, адрес
-- и сканы, а момент очистки пишет в personal_data_purged_at.
-- Только добавление колонок — старый код их не читает.

alter table public.drivers add column if not exists dismissed_at date;
alter table public.drivers add column if not exists personal_data_purged_at timestamptz;

create index if not exists drivers_dismissed_at_idx on public.drivers (dismissed_at) where dismissed_at is not null;
