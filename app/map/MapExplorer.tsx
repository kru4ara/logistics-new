'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { buildMapRoutes } from './actions';
import { ArrowRight, Map as MapIcon, MapPin, Route, Search, X } from 'lucide-react';
import { useT } from '../components/I18nProvider';
import { formatDate, formatEur } from '../../lib/i18n/format';
import { tripStatusKey } from '../../lib/i18n/labels';
import {
  DEFAULT_PERIOD, MAP_PERIODS, MAP_STATUSES, filterTrips, hasRoute, statusColor, statusCounts, summary, topLanes,
  type MapPeriod, type MapTrip,
} from '../../lib/map-rules';
import MapCanvas from './MapViewWrapper';

const PERIOD_KEY = { '30': 'mapx.p30', '90': 'mapx.p90', '365': 'mapx.p365', all: 'mapx.pAll' } as const;

export default function MapExplorer({ trips, now, canBuildRoads = false }: { trips: MapTrip[]; now: number; canBuildRoads?: boolean }) {
  const { t, locale } = useT();
  const router = useRouter();
  const [building, startBuild] = useTransition();
  const [buildMsg, setBuildMsg] = useState<string | null>(null);
  const noRoad = useMemo(() => trips.filter((tr) => hasRoute(tr) && !tr.road).length, [trips]);
  const buildRoads = () =>
    startBuild(async () => {
      const r = await buildMapRoutes();
      setBuildMsg(
        r.ok && r.failed >= 0
          ? t('mapx.roadsDone', { n: r.built + r.reused, left: r.left }) + (r.failed ? ' ' + t('mapx.roadsFailed', { n: r.failed }) : '')
          : t('mapx.roadsError'),
      );
      router.refresh();
    });
  const [period, setPeriod] = useState<MapPeriod>(DEFAULT_PERIOD);
  const [statuses, setStatuses] = useState<Set<string>>(() => new Set(MAP_STATUSES));
  const [lane, setLane] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);

  const inScope = useMemo(() => filterTrips(trips, period, statuses, now), [trips, period, statuses, now]);
  const counts = useMemo(() => statusCounts(trips, period, now), [trips, period, now]);
  const lanes = useMemo(() => topLanes(inScope), [inScope]);
  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return inScope.filter((tr) => {
      if (lane && `${tr.from_country}→${tr.to_country}` !== lane) return false;
      if (!needle) return true;
      return [tr.trip_number, tr.client, tr.truck, tr.from_city, tr.to_city, tr.route]
        .some((v) => v != null && String(v).toLowerCase().includes(needle));
    });
  }, [inScope, lane, q]);
  const totals = useMemo(() => summary(visible), [visible]);
  const maxLane = lanes[0]?.trips || 1;

  const statusLabel = (s: string) => (tripStatusKey(s) ? t(tripStatusKey(s)!) : s);
  const toggleStatus = (s: string) =>
    setStatuses((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next.size ? next : new Set(MAP_STATUSES);
    });

  if (trips.length === 0) {
    return (
      <main className="min-h-[calc(100dvh-3.5rem)] md:min-h-dvh flex items-center justify-center p-6 bg-slate-50">
        <div className="card p-10 md:p-14 text-center max-w-md">
          <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-brand-50 flex items-center justify-center">
            <MapPin className="w-8 h-8 text-brand-600" strokeWidth={1.5} />
          </div>
          <h1 className="text-lg font-bold text-slate-900 mb-1">{t('mapx.noTrips')}</h1>
          <p className="text-sm text-slate-500">{t('mapx.noTripsHint')}</p>
        </div>
      </main>
    );
  }

  return (
    <main className="flex flex-col md:flex-row md:h-dvh bg-slate-50">
      {/* Карта: на телефоне сверху, на компьютере справа во всю высоту.
          isolate — z-index Leaflet (400–1000) не вылезает поверх меню. */}
      <section className="relative isolate z-0 h-[55dvh] md:h-auto md:flex-1 md:order-2 min-w-0">
        <MapCanvas
          trips={visible}
          selectedId={selected}
          hoveredId={hovered}
          onSelect={setSelected}
          fitKey={`${period}|${[...statuses].sort().join(',')}|${lane ?? ''}|${q}`}
          labels={{ openTrip: t('mapx.openTrip'), fit: t('mapx.fit'), noUnload: t('mapx.noUnload'), status: statusLabel }}
          locale={locale}
        />
        <div className="pointer-events-none absolute left-3 bottom-3 z-[500] flex items-center gap-3 rounded-full bg-white/90 backdrop-blur px-3 py-1.5 text-xs text-slate-600 shadow-soft ring-1 ring-slate-200">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-white ring-2 ring-slate-700" />
            {t('seg.optLoad')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-800 ring-2 ring-white shadow" />
            {t('seg.optUnload')}
          </span>
        </div>
      </section>

      {/* Панель */}
      <aside className="md:order-1 md:w-[380px] lg:w-[420px] shrink-0 bg-white md:border-r border-slate-200 flex flex-col md:min-h-0">
        <div className="p-4 md:p-5 space-y-4 border-b border-slate-100">
          <div>
            <h1 className="text-xl md:text-2xl font-bold text-slate-900 flex items-center gap-2 tracking-tight">
              <MapIcon className="w-6 h-6 text-brand-600" strokeWidth={2.2} />
              {t('mapx.title')}
            </h1>
            <p className="text-sm text-slate-500 mt-0.5">{t('mapx.subtitle')}</p>
          </div>

          <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1" role="tablist">
            {MAP_PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                role="tab"
                aria-selected={period === p}
                onClick={() => { setPeriod(p); setLane(null); setSelected(null); }}
                className={`rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors ${
                  period === p ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {t(PERIOD_KEY[p])}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5" aria-label={t('mapx.statuses')}>
            {MAP_STATUSES.filter((s) => counts[s]).map((s) => {
              const on = statuses.has(s);
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleStatus(s)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all ${
                    on ? 'border-slate-200 bg-white text-slate-700' : 'border-transparent bg-slate-100 text-slate-400 line-through'
                  }`}
                >
                  <span className="w-2 h-2 rounded-full" style={{ background: on ? statusColor(s) : '#cbd5e1' }} />
                  {statusLabel(s)}
                  <span className="tabular-nums text-slate-400">{counts[s]}</span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <Kpi label={t('mapx.trips')} value={String(totals.trips)} />
            <Kpi label={t('mapx.revenue')} value={formatEur(totals.revenue)} />
            <Kpi label={t('mapx.countries')} value={String(totals.countries)} />
          </div>

          {canBuildRoads && noRoad > 0 && (
            <button
              type="button"
              onClick={buildRoads}
              disabled={building}
              className="mt-3 w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <Route className="w-4 h-4 text-brand-600" strokeWidth={2.2} />
              {building ? t('mapx.roadsBuilding') : t('mapx.roadsBuild', { n: noRoad })}
            </button>
          )}
          {buildMsg && <p className="mt-2 text-xs text-slate-500">{buildMsg}</p>}
        </div>

        <div className="md:flex-1 md:min-h-0 md:overflow-y-auto">
          {lanes.length > 0 && (
            <div className="p-4 md:px-5 border-b border-slate-100">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">{t('mapx.lanes')}</div>
              <div className="space-y-1">
                {lanes.map((l) => {
                  const key = `${l.from}→${l.to}`;
                  const on = lane === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => { setLane(on ? null : key); setSelected(null); }}
                      className={`w-full rounded-lg px-2 py-1.5 text-left transition-colors ${on ? 'bg-brand-50 ring-1 ring-brand-200' : 'hover:bg-slate-50'}`}
                    >
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
                          {l.from} <ArrowRight className="w-3.5 h-3.5 text-slate-400" strokeWidth={2.5} /> {l.to}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {l.trips} · {formatEur(l.revenue)}
                        </span>
                      </div>
                      <div className="mt-1 h-1 rounded-full bg-slate-100 overflow-hidden">
                        <div className="h-full rounded-full bg-brand-500" style={{ width: `${(l.trips / maxLane) * 100}%` }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="sticky top-0 z-10 bg-white/95 backdrop-blur px-4 md:px-5 py-2.5 border-b border-slate-100">
            <label className="relative block">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" strokeWidth={2} />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t('mapx.search')}
                aria-label={t('mapx.search')}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-8 py-1.5 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
              />
              {q && (
                <button type="button" onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600" aria-label="×">
                  <X className="w-4 h-4" />
                </button>
              )}
            </label>
          </div>

          {visible.length === 0 ? (
            <div className="p-8 text-center">
              <div className="font-semibold text-slate-700">{t('mapx.empty')}</div>
              <div className="text-sm text-slate-500 mt-1">{t('mapx.emptyHint')}</div>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {visible.map((tr) => {
                const on = selected === tr.id;
                return (
                  <li key={tr.id}>
                    <button
                      type="button"
                      onClick={() => setSelected(on ? null : tr.id)}
                      onMouseEnter={() => setHovered(tr.id)}
                      onMouseLeave={() => setHovered(null)}
                      className={`relative w-full text-left px-4 md:px-5 py-3 transition-colors ${on ? 'bg-brand-50/70' : 'hover:bg-slate-50'}`}
                    >
                      <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r" style={{ background: statusColor(tr.status) }} />
                      <div className="flex items-baseline justify-between gap-3">
                        <div className="min-w-0 truncate">
                          <span className="font-bold text-slate-900 tabular-nums">№{tr.trip_number ?? '—'}</span>
                          {tr.client && <span className="text-slate-600"> · {tr.client}</span>}
                        </div>
                        {tr.revenue_eur ? (
                          <span className="text-sm font-semibold text-slate-800 tabular-nums shrink-0">{formatEur(tr.revenue_eur)}</span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 text-sm text-slate-600 truncate">
                        {tr.from_city || '—'} <span className="text-slate-300">→</span>{' '}
                        {hasRoute(tr) ? tr.to_city || '—' : <span className="italic text-slate-400">{t('mapx.noUnload')}</span>}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-400 flex items-center gap-2 tabular-nums">
                        <span>{formatDate(tr.end_date || tr.start_date, locale)}</span>
                        {tr.truck && <span>· {tr.truck}</span>}
                        <span className="ml-auto" style={{ color: statusColor(tr.status) }}>{statusLabel(tr.status)}</span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </main>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 ring-1 ring-slate-100 px-3 py-2">
      <div className="text-[11px] font-medium text-slate-400">{label}</div>
      <div className="text-base font-bold text-slate-900 tabular-nums truncate">{value}</div>
    </div>
  );
}
