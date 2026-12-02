import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { routeKey, keyPoints, simplifyLine, parseLine } from '../route-rules';
import { parseGeoapify, geoapify } from '../routing/geoapify';

vi.mock('server-only', () => ({}));

describe('route-rules', () => {
  it('ключ маршрута и обратно', () => {
    const k = routeKey(52.163612, 22.279511, 52.138, 23.6194)!;
    expect(k).toBe('52.16361,22.27951>52.13800,23.61940');
    expect(keyPoints(k)).toEqual([[52.16361, 22.27951], [52.138, 23.6194]]);
    expect(routeKey(0, 0, 52, 23)).toBeNull();
    expect(routeKey(52, 23, null, 23)).toBeNull();
    expect(keyPoints('мусор')).toBeNull();
  });

  it('упрощение: прямая схлопывается, изгиб и концы остаются', () => {
    const straight: [number, number][] = Array.from({ length: 50 }, (_, i) => [50 + i * 0.01, 20 + i * 0.01]);
    expect(simplifyLine(straight)).toEqual([[50, 20], [50.49, 20.49]]);
    const bend: [number, number][] = [[50, 20], [50.5, 20], [51, 20], [51, 20.5], [51, 21]];
    expect(simplifyLine(bend)).toEqual([[50, 20], [51, 20], [51, 21]]);
    expect(simplifyLine([[1, 2]])).toEqual([[1, 2]]);
  });

  it('линия из БД', () => {
    expect(parseLine([[1, 2], ['3', 4]])).toEqual([[1, 2], [3, 4]]);
    expect(parseLine([[1, 2]])).toBeNull();
    expect(parseLine([[1, 'x'], [1, 2]])).toBeNull();
    expect(parseLine(null)).toBeNull();
  });
});

describe('geoapify', () => {
  it('GeoJSON → [lat, lng], метры, секунды', () => {
    const r = parseGeoapify({
      features: [{ geometry: { type: 'MultiLineString', coordinates: [[[22.27, 52.16], [22.5, 52.1]], [[23.6, 52.13]]] },
        properties: { distance: 98765.4, time: 4321.2 } }],
    });
    expect(r).toEqual({ line: [[52.16, 22.27], [52.1, 22.5], [52.13, 23.6]], meters: 98765, seconds: 4321 });
    expect(parseGeoapify({ features: [] })).toBeNull();
    expect(parseGeoapify(null)).toBeNull();
  });

  let server: http.Server;
  const hits: string[] = [];
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      hits.push(req.url!);
      res.setHeader('Content-Type', 'application/json');
      if (!req.url!.includes('apiKey=k%26ey')) { res.statusCode = 401; return res.end('{}'); }
      res.end(JSON.stringify({ features: [{ geometry: { type: 'LineString', coordinates: [[21, 52], [23, 52.1]] }, properties: { distance: 150000, time: 7200 } }] }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    process.env.GEOAPIFY_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
    delete process.env.GEOAPIFY_API_URL;
    delete process.env.GEOAPIFY_API_KEY;
  });

  it('запрос: точки lat,lon через |, режим truck; без ключа — null', async () => {
    delete process.env.GEOAPIFY_API_KEY;
    expect(await geoapify.route([[52, 21], [52.1, 23]])).toBeNull();
    process.env.GEOAPIFY_API_KEY = 'k&ey';
    const r = await geoapify.route([[52, 21], [52.1, 23]]);
    expect(r).toEqual({ line: [[52, 21], [52.1, 23]], meters: 150000, seconds: 7200 });
    expect(decodeURIComponent(hits.at(-1)!)).toContain('waypoints=52,21|52.1,23&mode=truck');
  });

  it('ошибка сервиса — null', async () => {
    process.env.GEOAPIFY_API_KEY = 'wrong';
    expect(await geoapify.route([[52, 21], [52.1, 23]])).toBeNull();
  });
});

describe('geoapify geocode', () => {
  it('ответ → точка, точность по типу результата', async () => {
    const { parseGeoapifyGeocode } = await import('../routing/geoapify');
    expect(parseGeoapifyGeocode({ results: [{ lat: 52.1, lon: 23.6, result_type: 'building' }] }))
      .toEqual({ lat: 52.1, lng: 23.6, precise: true });
    expect(parseGeoapifyGeocode({ results: [{ lat: 52.1, lon: 23.6, result_type: 'postcode' }] }))
      .toEqual({ lat: 52.1, lng: 23.6, precise: false });
    expect(parseGeoapifyGeocode({ results: [] })).toBeNull();
    expect(parseGeoapifyGeocode({ results: [{ lat: 'x', lon: 1 }] })).toBeNull();
  });
});
