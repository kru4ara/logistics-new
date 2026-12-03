import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

vi.mock('server-only', () => ({}));

let server: http.Server;
const hits: { url: string; key: string | undefined }[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    hits.push({ url: req.url!, key: req.headers['x-api-key'] as string | undefined });
    res.setHeader('Content-Type', 'application/json');
    if (req.headers['x-api-key'] !== 'pak_test') { res.statusCode = 401; return res.end('{"error":"UNAUTHORIZED"}'); }
    if (url.searchParams.get('code') !== 'C1') { res.statusCode = 403; return res.end('{"error":"FORBIDDEN"}'); }
    if (url.pathname === '/v1/vehicles') {
      return res.end(JSON.stringify({ data: [{ id: 'veh-1', name: 'DAF', registrationNumber: 'LRA59818' }], total: 1, limit: 100, offset: 0 }));
    }
    if (url.pathname === '/v1/telemetry/latest') {
      return res.end(JSON.stringify({ data: [{ vehicleId: 'veh-1', deviceId: '358000111' }] }));
    }
    if (url.pathname === '/v1/vehicles/veh-1/trackline') {
      return res.end(JSON.stringify({ vehicleId: 'veh-1', points: [
        { timestamp: '2026-11-17T10:00:00Z', latitude: 52.1, longitude: 23.6, ignitionSwitch: true, telemetry: { totalDistance: 1_000_000, totalFuel: 400_000_000 } },
        { timestamp: '2026-11-17T08:00:00Z', latitude: 52.0, longitude: 23.5, ignitionSwitch: false, telemetry: { totalDistance: 900_000, totalFuel: 399_960_000 } },
      ] }));
    }
    res.statusCode = 404; res.end('{"error":"NOT_FOUND"}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  process.env.LOGISAT_CONNECT_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.LOGISAT_CONNECT_CODE = 'C1';
});
afterAll(() => {
  server.close();
  for (const k of ['LOGISAT_CONNECT_API_URL', 'LOGISAT_CONNECT_CODE', 'LOGISAT_CONNECT_API_KEY']) delete process.env[k];
});

describe('Logisat Connect', () => {
  it('настроен только с ключом и кодом', async () => {
    const { isLogisatConnectConfigured } = await import('../gps/logisat-connect');
    delete process.env.LOGISAT_CONNECT_API_KEY;
    expect(isLogisatConnectConfigured()).toBe(false);
    process.env.LOGISAT_CONNECT_API_KEY = 'pak_test';
    expect(isLogisatConnectConfigured()).toBe(true);
  });

  it('трек по ID устройства: находит vehicleId, метры и мл → общие единицы, по времени', async () => {
    process.env.LOGISAT_CONNECT_API_KEY = 'pak_test';
    const { logisatConnect } = await import('../gps/logisat-connect');
    const from = Date.UTC(2026, 10, 17) / 1000;
    const track = await logisatConnect.fetchTrack('358000111', from, from + 86_399);
    expect(track.errors).toEqual([]);
    expect(track.windowsOk).toBe(1);
    expect(track.points.map((p) => [p.odometerM, p.fuelUsedL, p.ignition])).toEqual([[900_000, 399_960, false], [1_000_000, 400_000, true]]);
    const tl = hits.find((h) => h.url.startsWith('/v1/vehicles/veh-1/trackline'))!;
    expect(tl.key).toBe('pak_test');
    expect(decodeURIComponent(tl.url)).toContain('code=C1');
    expect(decodeURIComponent(tl.url)).toContain('include=telemetry');
    expect(decodeURIComponent(tl.url)).toContain('from=2026-11-17T00:00:00.000Z');
  });

  it('список машин: vehicleId, устройство, номер', async () => {
    process.env.LOGISAT_CONNECT_API_KEY = 'pak_test';
    const { listConnectVehicles } = await import('../gps/logisat-connect');
    expect(await listConnectVehicles()).toEqual([{ vehicleId: 'veh-1', deviceId: '358000111', name: 'DAF', registrationNumber: 'LRA59818' }]);
  });

  it('ошибка доступа — в errors, без исключения', async () => {
    process.env.LOGISAT_CONNECT_API_KEY = 'wrong';
    const { logisatConnect } = await import('../gps/logisat-connect');
    const track = await logisatConnect.fetchTrack('veh-1', 0, 3600);
    expect(track.windowsErr).toBe(1);
    expect(track.errors.join(' ')).toContain('HTTP 401 UNAUTHORIZED');
  });

  it('автовыбор: новая система раньше старой', async () => {
    process.env.LOGISAT_CONNECT_API_KEY = 'pak_test';
    const { getGpsProvider } = await import('../gps');
    expect(getGpsProvider()?.id).toBe('logisat-connect');
  });
});
