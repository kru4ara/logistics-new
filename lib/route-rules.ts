/**
 * Чистые правила маршрутов по дорогам (без сети и Supabase) — покрыты тестами.
 */
import { isGps } from './geo-rules';

export type LatLng = [number, number];

/** Ключ маршрута: координаты концов с точностью ~1 м. Сменились — маршрут устарел. */
export function routeKey(
  sLat: number | null | undefined, sLng: number | null | undefined,
  eLat: number | null | undefined, eLng: number | null | undefined,
): string | null {
  if (!isGps(sLat, sLng) || !isGps(eLat, eLng)) return null;
  const f = (n: number) => Number(n).toFixed(5);
  return `${f(sLat!)},${f(sLng!)}>${f(eLat!)},${f(eLng!)}`;
}

/** Точки ключа обратно: [старт, финиш]. */
export function keyPoints(key: string): [LatLng, LatLng] | null {
  const m = key.match(/^(-?[\d.]+),(-?[\d.]+)>(-?[\d.]+),(-?[\d.]+)$/);
  if (!m) return null;
  return [[Number(m[1]), Number(m[2])], [Number(m[3]), Number(m[4])]];
}

function perpDist(p: LatLng, a: LatLng, b: LatLng): number {
  const [x, y] = [p[1], p[0]];
  const [x1, y1] = [a[1], a[0]];
  const [x2, y2] = [b[1], b[0]];
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return Math.hypot(x - x1, y - y1);
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

/**
 * Упрощение линии (Дуглас — Пейкер, без рекурсии): для карты Европы хватает
 * допуска ~0.005° (≈500 м). Тысячи точек трассы → пара сотен, концы сохраняются.
 */
export function simplifyLine(line: LatLng[], tolerance = 0.005): LatLng[] {
  if (line.length <= 2) return line.slice();
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = perpDist(line[i], line[s], line[e]);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx !== -1 && maxD > tolerance) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return line.filter((_, i) => keep[i]).map(([a, b]) => [round5(a), round5(b)] as LatLng);
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

/** Линия из БД (jsonb) → точки; мусор → null. */
export function parseLine(v: unknown): LatLng[] | null {
  if (!Array.isArray(v) || v.length < 2) return null;
  const out: LatLng[] = [];
  for (const p of v) {
    if (!Array.isArray(p) || p.length < 2) return null;
    const lat = Number(p[0]);
    const lng = Number(p[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    out.push([lat, lng]);
  }
  return out;
}
