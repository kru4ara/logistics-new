import type { RoutingProvider, RoadRoute } from './types';
import type { LatLng } from '../route-rules';

// Geoapify Routing API (OpenStreetMap), режим truck. Ключ — GEOAPIFY_API_KEY.
// Бесплатный тариф разрешает коммерческое использование (3000 запросов в сутки);
// маршрут считается один раз на заказ и кэшируется в trip_routes.
// GEOAPIFY_API_URL — только для тестов (заглушка вместо https://api.geoapify.com).

export const isGeoapifyConfigured = () => Boolean(process.env.GEOAPIFY_API_KEY);

/** Ответ GeoJSON → линия [lat, lng] (у GeoJSON порядок [lng, lat]). */
export function parseGeoapify(json: unknown): RoadRoute | null {
  const f = (json as { features?: unknown[] })?.features?.[0] as
    | { geometry?: { type?: string; coordinates?: unknown }; properties?: { distance?: number; time?: number } }
    | undefined;
  if (!f?.geometry) return null;
  const { type, coordinates } = f.geometry;
  const parts: unknown[] =
    type === 'MultiLineString' && Array.isArray(coordinates) ? coordinates
      : type === 'LineString' && Array.isArray(coordinates) ? [coordinates]
        : [];
  const line: LatLng[] = [];
  for (const part of parts) {
    if (!Array.isArray(part)) continue;
    for (const c of part) {
      if (Array.isArray(c) && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1]))) {
        line.push([Number(c[1]), Number(c[0])]);
      }
    }
  }
  if (line.length < 2) return null;
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
  return { line, meters: n(f.properties?.distance), seconds: n(f.properties?.time) };
}

export const geoapify: RoutingProvider = {
  id: 'geoapify',
  name: 'Geoapify',
  async route(points) {
    const key = process.env.GEOAPIFY_API_KEY;
    if (!key || points.length < 2) return null;
    const base = process.env.GEOAPIFY_API_URL || 'https://api.geoapify.com';
    const waypoints = points.map(([lat, lng]) => `${lat},${lng}`).join('|');
    const url = `${base}/v1/routing?waypoints=${encodeURIComponent(waypoints)}&mode=truck&apiKey=${encodeURIComponent(key)}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) {
        console.error('[routing] geoapify', res.status, (await res.text()).slice(0, 200));
        return null;
      }
      return parseGeoapify(await res.json());
    } catch (e) {
      console.error('[routing] geoapify error:', e);
      return null;
    }
  },
};
