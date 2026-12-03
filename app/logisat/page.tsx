import { getSessionContext } from '../../lib/session';
import { can } from '../../lib/roles';
import { redirect } from 'next/navigation';
import { createClient } from '../../lib/supabase/admin';
import LogisatTestForm from './LogisatTestForm';
import {
  Satellite,
  Info,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { getT } from '../../lib/i18n/server';
import { getGpsProvider } from '../../lib/gps';
import type { GpsVehicle } from '../../lib/gps/types';

export const dynamic = 'force-dynamic';

export default async function LogisatPage() {
  const { t: tr } = await getT();
  const { role } = await getSessionContext();
  if (!can(role, 'logisat.sync')) redirect('/driver');

  const supabase = await createClient();

  const { data: trucks, error } = await supabase
    .from('trucks')
    .select('id, registration_number, type, logisat_device_id, logisat_enabled')
    .eq('type', 'tractor')
    .order('registration_number');

  if (error) {
    return <div className="p-8 text-red-500">{tr('dir.loadError')}{' '}{error.message}</div>;
  }

  // Машины в GPS-сервисе (если он умеет их отдавать) — подсказка, какой ID вписать в карточку машины.
  const gps = getGpsProvider();
  let gpsVehicles: GpsVehicle[] | null = null;
  let gpsVehiclesError: string | null = null;
  if (gps?.listVehicles) {
    try {
      gpsVehicles = await gps.listVehicles();
    } catch (e) {
      gpsVehiclesError = e instanceof Error ? e.message : String(e);
    }
  }
  const plateKey = (s: string | null | undefined) => (s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  const connectedTrucks = (trucks || []).filter(
    (t) => t.logisat_enabled && t.logisat_device_id
  );

  const notConnectedTrucks = (trucks || []).filter(
    (t) => !t.logisat_enabled || !t.logisat_device_id
  );

  return (
    <main className="min-h-screen bg-slate-50">
      <div className="max-w-[1400px] mx-auto px-4 md:px-6 py-6 md:py-8 space-y-5 md:space-y-6">

        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-900 flex items-center gap-2.5 tracking-tight">
            <Satellite className="w-6 h-6 md:w-7 md:h-7 text-brand-600" strokeWidth={2.2} />
            GPS
          </h1>
          <p className="text-slate-500 mt-1 text-sm md:text-base">
            {tr('lgs.hint')}
          </p>
        </div>

        {/* Инфо-плашка */}
        <div className="rounded-2xl border border-brand-200 bg-brand-50 p-4 md:p-5">
          <div className="flex items-start gap-3">
            <Info className="w-5 h-5 text-brand-600 shrink-0 mt-0.5" strokeWidth={2} />
            <div className="text-sm text-brand-900">
              <b>{tr('lgs.what')}</b>{' '}{tr('lgs.whatD')}
            </div>
          </div>
        </div>

        {/* Сводка по машинам */}
        <div className="grid gap-3 md:gap-4 grid-cols-1 sm:grid-cols-2">
          <div className="card p-4 md:p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs md:text-sm font-medium text-slate-500">{tr('lgs.connected')}</span>
              <div className="w-9 h-9 rounded-xl bg-green-50 flex items-center justify-center">
                <CheckCircle2 className="w-4 h-4 text-green-600" strokeWidth={2.2} />
              </div>
            </div>
            <div className="text-2xl md:text-3xl font-bold text-green-600 tabular-nums">
              {connectedTrucks.length}
            </div>
            <div className="text-xs text-slate-400 mt-1">
              {tr('lgs.withDevice')}
            </div>
          </div>

          <div className="card p-4 md:p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs md:text-sm font-medium text-slate-500">{tr('lgs.notConnected')}</span>
              <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center">
                <AlertCircle className="w-4 h-4 text-slate-600" strokeWidth={2.2} />
              </div>
            </div>
            <div className="text-2xl md:text-3xl font-bold text-slate-700 tabular-nums">
              {notConnectedTrucks.length}
            </div>
            <div className="text-xs text-slate-400 mt-1">
              {tr('lgs.withoutInt')}
            </div>
          </div>
        </div>

        {(gpsVehicles || gpsVehiclesError) && (
          <div className="card p-4 md:p-5 space-y-3">
            <h2 className="text-base md:text-lg font-bold text-slate-900">
              {tr('lgs.vehiclesTitle', { name: gps?.name ?? 'GPS' })}
            </h2>
            <p className="text-sm text-slate-500">{tr('lgs.vehiclesHint')}</p>
            {gpsVehiclesError ? (
              <p className="text-sm text-red-600">{tr('lgs.vehiclesError')}{' '}{gpsVehiclesError}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                      <th className="py-2 pr-3">{tr('lgs.colPlate')}</th>
                      <th className="py-2 pr-3">{tr('lgs.colGpsId')}</th>
                      <th className="py-2 pr-3">{tr('lgs.colCrm')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(gpsVehicles ?? []).map((v) => {
                      const truck = (trucks || []).find((t) => plateKey(t.registration_number) === plateKey(v.plate));
                      const linked = truck && (truck.logisat_device_id === v.id || (v.deviceId && truck.logisat_device_id === v.deviceId));
                      return (
                        <tr key={v.id}>
                          <td className="py-2 pr-3 font-medium">{v.plate || v.name || '—'}</td>
                          <td className="py-2 pr-3 font-mono text-xs">{v.id}</td>
                          <td className="py-2 pr-3">
                            {!truck ? (
                              <span className="text-slate-400">{tr('lgs.noTruck')}</span>
                            ) : linked ? (
                              <span className="text-green-700">{tr('lgs.linked')}</span>
                            ) : (
                              <span className="text-amber-700">{tr('lgs.notLinked', { plate: truck.registration_number })}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <LogisatTestForm
          connectedTrucks={connectedTrucks.map((t) => ({
            id: t.id,
            registration: t.registration_number,
            deviceId: t.logisat_device_id!,
          }))}
          notConnectedTrucks={notConnectedTrucks.map((t) => ({
            id: t.id,
            registration: t.registration_number,
          }))}
        />

      </div>
    </main>
  );
}
