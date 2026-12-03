import 'server-only';
import { splitWindows } from './metrics';
import type { GpsPoint, GpsProvider, GpsTrack } from './types';

// Logisat Connect API (новая система Logisat, https://connect.system.logisat.pl/reference/).
// Переменные: LOGISAT_CONNECT_API_KEY (ключ интеграции «pak_…», заголовок x-api-key)
// и LOGISAT_CONNECT_CODE (код интеграции — какие машины видны, ?code=).
// LOGISAT_CONNECT_API_URL — только для тестов (заглушка вместо https://connect.system.logisat.pl).
//
// Трек — GET /v1/vehicles/{vehicleId}/trackline?from&to&include=telemetry: весь период
// одним ответом; режем на окна по 7 суток, чтобы ответы были небольшими.
// Единицы: telemetry.totalDistance — метры (CAN), totalFuel — миллилитры.
//
// ID машины в CRM (trucks.logisat_device_id) может быть как vehicleId новой системы,
// так и ID устройства (deviceId) — тогда vehicleId находим через /v1/telemetry/latest.
// Лимит API — 100 запросов в минуту.

const MAX_WINDOW_SEC = 7 * 24 * 60 * 60;

export const isLogisatConnectConfigured = () =>
  Boolean(process.env.LOGISAT_CONNECT_API_KEY && process.env.LOGISAT_CONNECT_CODE);

const base = () => process.env.LOGISAT_CONNECT_API_URL || 'https://connect.system.logisat.pl';
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

async function call<T>(path: string, params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams({ code: process.env.LOGISAT_CONNECT_CODE ?? '', ...params });
  const res = await fetch(`${base()}${path}?${qs}`, {
    cache: 'no-store',
    headers: { 'x-api-key': process.env.LOGISAT_CONNECT_API_KEY ?? '', accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    let code = '';
    try {
      const j = (await res.json()) as { error?: string };
      code = j?.error ? ` ${j.error}` : '';
    } catch {
      // тело не JSON — достаточно статуса
    }
    throw new Error(`HTTP ${res.status}${code}`);
  }
  return (await res.json()) as T;
}

/** Точка trackline → общая точка трека. */
export function connectPointToGps(p: any): GpsPoint {
  const t = p?.telemetry ?? {};
  const fuelMl = num(t.totalFuel);
  const ts = Date.parse(String(p?.timestamp ?? ''));
  return {
    ts: Number.isFinite(ts) ? ts : 0,
    lat: num(p?.latitude),
    lng: num(p?.longitude),
    odometerM: num(t.totalDistance),
    fuelUsedL: fuelMl != null ? fuelMl / 1000 : null,
    // уровня бака в trackline нет (есть только в /v1/telemetry/latest)
    fuelLevelPct: null,
    ignition: typeof p?.ignitionSwitch === 'boolean' ? p.ignitionSwitch : null,
  };
}

export type ConnectVehicle = { vehicleId: string; deviceId: string | null; name: string | null; registrationNumber: string | null };

/** Машины интеграции: vehicleId, ID устройства, номер. Для настройки привязки машин в CRM. */
export async function listConnectVehicles(): Promise<ConnectVehicle[]> {
  const out = new Map<string, ConnectVehicle>();
  for (let offset = 0; offset < 10_000; offset += 100) {
    const page = await call<{ data?: any[]; total?: number }>('/v1/vehicles', { limit: '100', offset: String(offset) });
    for (const v of page.data ?? []) {
      out.set(String(v.id), {
        vehicleId: String(v.id),
        deviceId: null,
        name: v.name ?? null,
        registrationNumber: v.registrationNumber ?? null,
      });
    }
    if (!page.data?.length || offset + 100 >= (page.total ?? 0)) break;
  }
  const latest = await call<{ data?: any[] }>('/v1/telemetry/latest', {});
  for (const t of latest.data ?? []) {
    const v = out.get(String(t.vehicleId));
    if (v) v.deviceId = t.deviceId != null ? String(t.deviceId) : null;
  }
  return [...out.values()];
}

/** ID из карточки машины → vehicleId новой системы (vehicleId как есть или по ID устройства). */
export async function resolveVehicleId(id: string): Promise<string> {
  const vehicles = await listConnectVehicles();
  const hit = vehicles.find((v) => v.vehicleId === id) ?? vehicles.find((v) => v.deviceId === id);
  return hit ? hit.vehicleId : id;
}

export const logisatConnect: GpsProvider = {
  id: 'logisat-connect',
  name: 'Logisat Connect',
  async fetchTrack(deviceId, fromSec, toSec): Promise<GpsTrack> {
    const windows = splitWindows(fromSec, toSec, MAX_WINDOW_SEC);
    const track: GpsTrack = { points: [], windows: windows.length, windowsOk: 0, windowsErr: 0, errors: [] };
    let vehicleId = deviceId;
    try {
      vehicleId = await resolveVehicleId(deviceId);
    } catch (e) {
      track.errors.push(`vehicles: ${e instanceof Error ? e.message : String(e)}`);
    }
    for (const w of windows) {
      try {
        const data = await call<{ points?: any[] }>(`/v1/vehicles/${encodeURIComponent(vehicleId)}/trackline`, {
          from: new Date(w.from * 1000).toISOString(),
          to: new Date(w.to * 1000).toISOString(),
          include: 'telemetry',
        });
        track.points.push(...(data.points ?? []).map(connectPointToGps));
        track.windowsOk++;
      } catch (e) {
        track.windowsErr++;
        track.errors.push(`window ${w.from}-${w.to}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    track.points.sort((a, b) => a.ts - b.ts);
    return track;
  },
  async listVehicles() {
    return (await listConnectVehicles()).map((v) => ({ id: v.vehicleId, deviceId: v.deviceId, name: v.name, plate: v.registrationNumber }));
  },
};
