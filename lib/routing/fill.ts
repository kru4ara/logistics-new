import 'server-only';
import { createClient } from '../supabase/admin';
import { fetchAll } from '../fetch-all';
import { routeKey, keyPoints, simplifyLine } from '../route-rules';
import { getRoutingProvider } from './index';

export type FillResult = { built: number; reused: number; failed: number; left: number; configured: boolean };

/**
 * Достраивает маршруты по дорогам для заказов, у которых их нет или сменились
 * координаты. Одинаковые пары «откуда → куда» считаются один раз: маршрут
 * берётся у другого заказа с тем же ключом. За вызов — не больше `limit` запросов к сервису.
 * tripIds — только эти заказы (после пересчёта координат); без него — все.
 */
export async function fillRoutes(limit: number, tripIds?: string[]): Promise<FillResult> {
  const provider = getRoutingProvider();
  const res: FillResult = { built: 0, reused: 0, failed: 0, left: 0, configured: Boolean(provider) };
  if (!provider) return res;

  const supabase = await createClient();
  let q = supabase.from('trips').select('id, start_lat, start_lng, end_lat, end_lng');
  if (tripIds?.length) q = q.in('id', tripIds);
  const [{ data: trips, error }, { data: routes, error: rErr }] = await Promise.all([
    fetchAll(q),
    // У trip_routes нет колонки id — порядок страниц по trip_id.
    fetchAll(supabase.from('trip_routes').select('trip_id, route_key, line, meters, seconds, provider'), { tieBreaker: 'trip_id' }),
  ]);
  // Миграции ещё нет (минуты между деплоем и миграцией) — выходим, но с записью в лог.
  if (error || rErr) {
    console.error('[routing] fill: load failed', error?.message, rErr?.message);
    res.failed = -1;
    return res;
  }

  const byTrip = new Map((routes ?? []).map((r) => [r.trip_id as string, r]));
  const byKey = new Map((routes ?? []).map((r) => [r.route_key as string, r]));

  const todo = (trips ?? [])
    .map((t) => ({ id: t.id as string, key: routeKey(t.start_lat, t.start_lng, t.end_lat, t.end_lng) }))
    .filter((t): t is { id: string; key: string } => Boolean(t.key) && byTrip.get(t.id)?.route_key !== t.key);

  let calls = 0;
  for (const t of todo) {
    let r = byKey.get(t.key);
    if (r) {
      res.reused++;
    } else {
      if (calls >= limit) { res.left++; continue; }
      calls++;
      const pts = keyPoints(t.key)!;
      const road = await provider.route(pts);
      if (!road) { res.failed++; continue; }
      r = {
        trip_id: t.id, route_key: t.key, line: simplifyLine(road.line),
        meters: road.meters, seconds: road.seconds, provider: provider.id,
      };
      byKey.set(t.key, r);
      res.built++;
    }
    const { error: upErr } = await supabase.from('trip_routes').upsert({
      trip_id: t.id, route_key: t.key, line: r.line, meters: r.meters, seconds: r.seconds,
      provider: r.provider, updated_at: new Date().toISOString(),
    });
    if (upErr) { res.failed++; console.error('[routing] save', t.id, upErr.message); }
  }
  return res;
}
