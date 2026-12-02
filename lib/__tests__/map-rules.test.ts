import { describe, it, expect } from 'vitest';
import { arcPoints, filterTrips, inPeriod, statusCounts, summary, topLanes, type MapTrip } from '../map-rules';

const NOW = Date.parse('2026-11-28');
const trip = (o: Partial<MapTrip>): MapTrip => ({
  id: Math.random().toString(36), trip_number: 1, status: 'paid',
  start_lat: 52, start_lng: 21, end_lat: 48, end_lng: 11,
  start_date: '2026-11-01', end_date: '2026-11-03', revenue_eur: 1000,
  client: null, truck: null, route: null,
  from_city: 'Warszawa', from_country: 'PL', to_city: 'München', to_country: 'DE', ...o,
});

describe('карта: период', () => {
  it('текущие рейсы видны в любом периоде, старые — только в своём', () => {
    expect(inPeriod(trip({ status: 'planned', end_date: '2024-01-01' }), '30', NOW)).toBe(true);
    expect(inPeriod(trip({ end_date: '2026-11-20' }), '30', NOW)).toBe(true);
    expect(inPeriod(trip({ end_date: '2026-09-01' }), '30', NOW)).toBe(false);
    expect(inPeriod(trip({ end_date: '2026-09-01' }), '90', NOW)).toBe(true);
    expect(inPeriod(trip({ end_date: null, start_date: null }), '365', NOW)).toBe(false);
    expect(inPeriod(trip({ end_date: null, start_date: null }), 'all', NOW)).toBe(true);
  });

  it('дата — выгрузка, без неё — загрузка (timestamp тоже)', () => {
    expect(inPeriod(trip({ end_date: null, start_date: '2026-11-20T08:00:00' }), '30', NOW)).toBe(true);
  });

  it('фильтр по статусам, свежие сверху; чипы считают без фильтра статусов', () => {
    const list = [
      trip({ trip_number: 1, end_date: '2026-11-01' }),
      trip({ trip_number: 2, end_date: '2026-11-25' }),
      trip({ trip_number: 3, status: 'invoiced', end_date: '2026-11-26' }),
    ];
    expect(filterTrips(list, '90', new Set(['paid']), NOW).map((t) => t.trip_number)).toEqual([2, 1]);
    expect(statusCounts(list, '90', NOW)).toEqual({ paid: 2, invoiced: 1 });
  });
});

describe('карта: направления и итоги', () => {
  it('топ направлений по числу рейсов, выручка суммируется', () => {
    const lanes = topLanes([
      trip({}), trip({ revenue_eur: 500 }),
      trip({ to_country: 'FR' }),
      trip({ from_country: null }),
    ]);
    expect(lanes[0]).toEqual({ from: 'PL', to: 'DE', trips: 2, revenue: 1500 });
    expect(lanes).toHaveLength(2);
  });

  it('итог: рейсы, выручка, страны', () => {
    expect(summary([trip({}), trip({ to_country: 'FR', revenue_eur: null })])).toEqual({ trips: 2, revenue: 1000, countries: 3 });
  });
});

describe('карта: дуга маршрута', () => {
  it('начинается и кончается в точках маршрута и отходит вбок', () => {
    const pts = arcPoints([52, 21], [48, 11]);
    expect(pts[0]).toEqual([52, 21]);
    expect(pts.at(-1)![0]).toBeCloseTo(48);
    expect(pts.at(-1)![1]).toBeCloseTo(11);
    const mid = pts[16];
    expect(Math.hypot(mid[0] - 50, mid[1] - 16)).toBeGreaterThan(0.5);
  });

  it('совпадающие точки — без деления на ноль', () => {
    expect(arcPoints([1, 1], [1, 1])).toEqual([[1, 1], [1, 1]]);
  });
});

describe('карта: нулевые координаты', () => {
  it('(0, 0) — «неизвестно», не точка; маршрута нет', async () => {
    const { validPoint, cleanPoint, hasRoute } = await import('../map-rules');
    expect(validPoint(0, 0)).toBe(false);
    expect(validPoint(null, 21)).toBe(false);
    expect(validPoint(0, 21)).toBe(true);
    expect(cleanPoint(0, 0)).toEqual([null, null]);
    expect(hasRoute(trip({ end_lat: 0, end_lng: 0 }))).toBe(false);
  });
});
