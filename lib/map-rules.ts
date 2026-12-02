// Правила раздела «Карта» без Supabase и Leaflet — их покрывают юнит-тесты.

export type MapPeriod = '30' | '90' | '365' | 'all';
export const MAP_PERIODS: readonly MapPeriod[] = ['30', '90', '365', 'all'];
export const DEFAULT_PERIOD: MapPeriod = '90';

export type MapStatus = 'planned' | 'active' | 'completed' | 'invoiced' | 'paid';
export const MAP_STATUSES: readonly MapStatus[] = ['planned', 'active', 'completed', 'invoiced', 'paid'];

/** Цвет статуса — один для линии, точки и чипа. */
export const STATUS_COLOR: Record<MapStatus, string> = {
  planned: '#64748b',
  active: '#4f46e5',
  completed: '#0ea5e9',
  invoiced: '#f59e0b',
  paid: '#10b981',
};
export const statusColor = (s: string): string => STATUS_COLOR[s as MapStatus] ?? '#94a3b8';

export type MapTrip = {
  id: string;
  trip_number: number | null;
  status: string;
  start_lat: number | null;
  start_lng: number | null;
  end_lat: number | null;
  end_lng: number | null;
  start_date: string | null;
  end_date: string | null;
  revenue_eur: number | null;
  client: string | null;
  truck: string | null;
  route: string | null;
  from_city: string | null;
  from_country: string | null;
  to_city: string | null;
  to_country: string | null;
  /** Линия по дорогам [lat, lng] (кэш trip_routes); нет — рисуется дуга. */
  road?: [number, number][] | null;
  /** Длина маршрута по дорогам, км. */
  road_km?: number | null;
};

const DAY = 86_400_000;
const isOpen = (s: string) => s === 'planned' || s === 'active';

/** Дата рейса для периода: выгрузка, иначе загрузка. */
export function tripTime(t: Pick<MapTrip, 'start_date' | 'end_date'>): number | null {
  const v = t.end_date || t.start_date;
  if (!v) return null;
  const ms = Date.parse(String(v).slice(0, 10));
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Рейс в периоде: текущие (план, в пути) — всегда, остальные — по дате выгрузки
 * за последние N дней. Без даты — только в «за всё время».
 */
export function inPeriod(t: Pick<MapTrip, 'status' | 'start_date' | 'end_date'>, period: MapPeriod, now: number): boolean {
  if (period === 'all' || isOpen(t.status)) return true;
  const ms = tripTime(t);
  return ms != null && ms >= now - Number(period) * DAY;
}

/**
 * Настоящая точка: есть обе координаты и это не (0, 0). Нули — метка «неизвестно»
 * из старого импорта экспедирования; на карте это точка в Атлантике у Африки,
 * она растягивала общий вид на полмира.
 */
export const validPoint = (lat: number | null | undefined, lng: number | null | undefined): boolean =>
  lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && !(Number(lat) === 0 && Number(lng) === 0);

/** Координаты без «нулевой» точки: (0, 0) → null. */
export function cleanPoint(lat: number | null, lng: number | null): [number | null, number | null] {
  return validPoint(lat, lng) ? [Number(lat), Number(lng)] : [null, null];
}

export const hasRoute = (t: MapTrip) => validPoint(t.start_lat, t.start_lng) && validPoint(t.end_lat, t.end_lng);

export function filterTrips(trips: MapTrip[], period: MapPeriod, statuses: ReadonlySet<string>, now: number): MapTrip[] {
  return trips
    .filter((t) => statuses.has(t.status) && inPeriod(t, period, now))
    .sort((a, b) => (tripTime(b) ?? 0) - (tripTime(a) ?? 0) || (b.trip_number ?? 0) - (a.trip_number ?? 0));
}

/** Сколько рейсов каждого статуса в периоде (для чипов) — без учёта выбранных статусов. */
export function statusCounts(trips: MapTrip[], period: MapPeriod, now: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of trips) if (inPeriod(t, period, now)) out[t.status] = (out[t.status] ?? 0) + 1;
  return out;
}

export type Lane = { from: string; to: string; trips: number; revenue: number };

/** Направления «страна → страна», самые частые сверху. */
export function topLanes(trips: MapTrip[], limit = 5): Lane[] {
  const m = new Map<string, Lane>();
  for (const t of trips) {
    if (!t.from_country || !t.to_country) continue;
    const key = `${t.from_country}→${t.to_country}`;
    const l = m.get(key) ?? { from: t.from_country, to: t.to_country, trips: 0, revenue: 0 };
    l.trips += 1;
    l.revenue += Number(t.revenue_eur) || 0;
    m.set(key, l);
  }
  return [...m.values()].sort((a, b) => b.trips - a.trips || b.revenue - a.revenue).slice(0, limit);
}

export function summary(trips: MapTrip[]) {
  const countries = new Set<string>();
  let revenue = 0;
  for (const t of trips) {
    if (t.from_country) countries.add(t.from_country);
    if (t.to_country) countries.add(t.to_country);
    revenue += Number(t.revenue_eur) || 0;
  }
  return { trips: trips.length, revenue, countries: countries.size };
}

/**
 * Дуга маршрута: квадратичная кривая Безье между точками с изгибом вбок
 * (доля от длины). Прямые пунктиры поверх друг друга не читались.
 */
export function arcPoints(a: [number, number], b: [number, number], bend = 0.18, steps = 32): [number, number][] {
  const [lat1, lng1] = a;
  const [lat2, lng2] = b;
  const dLat = lat2 - lat1;
  const dLng = lng2 - lng1;
  if (dLat === 0 && dLng === 0) return [a, b];
  // Контрольная точка — от середины по перпендикуляру.
  const cLat = (lat1 + lat2) / 2 - dLng * bend;
  const cLng = (lng1 + lng2) / 2 + dLat * bend;
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const u = 1 - s;
    pts.push([u * u * lat1 + 2 * u * s * cLat + s * s * lat2, u * u * lng1 + 2 * u * s * cLng + s * s * lng2]);
  }
  return pts;
}
