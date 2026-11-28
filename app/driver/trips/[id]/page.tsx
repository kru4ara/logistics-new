import { redirect } from 'next/navigation';
import {
  Layers,
  ArrowLeft,
  Route as RouteIcon,
  Rocket,
  Flag,
  MapPin,
  Package,
  Settings2,
  Fuel,
  AlertTriangle,
  Paperclip,
  FolderOpen,
  Receipt,
  PlusCircle,
  Trash2,
  Calendar,
  Globe,
  ArrowRight, Lock } from 'lucide-react';
import { createClient as createAuthClient } from '../../../../lib/supabase/server'; // <-- user session (RLS)
import { buildRouteMap, type SegmentRouteRow } from '../../../../lib/trip-route';
import { deleteExpense } from '../../../trip-actions';
import AddExpenseForm from '../../../trips/AddExpenseForm';
import FileUpload from '../../FileUpload';
import DocumentList from '../../DocumentList';
import TripStatusButtons from '../../TripStatusButtons';
import { driverTripLocked } from '../../../../lib/access-rules';
import { isDriverRole } from '../../../../lib/roles';
import { withSignedUrls } from '../../../../lib/storage-urls';
import { getT } from '../../../../lib/i18n/server';
import { INTL_LOCALE } from '../../../../lib/i18n/config';
import { formatEur } from '../../../../lib/i18n/format';

export const dynamic = 'force-dynamic';

const NEGATIVE_FUEL_TOLERANCE = -200;

function pickName(rel: unknown): string | undefined {
  if (!rel) return undefined;
  if (Array.isArray(rel)) return rel[0]?.name;
  if (typeof rel === 'object' && 'name' in rel) {
    return (rel as { name?: string }).name;
  }
  return undefined;
}

function pickOne<T>(rel: unknown): T | null {
  if (!rel) return null;
  if (Array.isArray(rel)) return (rel[0] as T) ?? null;
  return rel as T;
}

type CargoLink = {
  cargo_id: string;
  position: number;
  label: string;
};

type StopDb = {
  type: 'load' | 'reload' | 'unload';
  company: string | null;
  country: string | null;
  city: string | null;
  address: string | null;
  postal_code: string | null;
  date: string | null;
};

export default async function DriverTripDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { t, locale } = await getT();
  const { id: tripId } = await params;
  if (!tripId) return <div className="p-6">{t('trip.noId')}</div>;

  // RLS-клиент вместо service_role: политики RLS теперь реально
  // ограничивают выборку — водитель видит только свой рейс, его
  // сегменты, расходы и документы по нему.
  const supabase = await createAuthClient();

  // 1. Определяем водителя через Supabase Auth + profiles.
  //    Источник правды — profiles.driver_id (как в app/driver/page.tsx),
  //    а не cookie 'driver_id': значение в куке могло разойтись с базой.
  const authClient = await createAuthClient();
  const { data: { user } } = await authClient.auth.getUser();

  if (!user) redirect('/login');

  const { data: profile } = await authClient
    .from('profiles')
    .select('role, driver_id')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !isDriverRole(profile.role) || !profile.driver_id) {
    redirect('/login');
  }

  const driverId = profile.driver_id;

  // 2. Получаем рейс
  const { data: trip, error: tripError } = await supabase
    .from('trips')
    .select('*, clients(name)')
    .eq('id', tripId)
    .maybeSingle(); // <-- maybeSingle вместо single

  if (tripError) {
    return <div className="p-6 text-red-500">{t('dir.error')}{' '}{tripError.message}</div>;
  }

  if (!trip) {
    return <div className="p-6 text-red-500">{t('task.tripNotFound')}</div>;
  }

  // 3. УНИФИЦИРОВАННАЯ проверка владения:
  //    водитель владеет рейсом, если trips.driver_id = его driver_id
  //    ИЛИ он назначен хотя бы на один сегмент.
  const isTripOwner = trip.driver_id === driverId;

  let isSegmentOwner = false;
  if (!isTripOwner) {
    const { data: segs } = await supabase
      .from('trip_segments')
      .select('id')
      .eq('trip_id', tripId)
      .eq('driver_id', driverId)
      .limit(1);
    isSegmentOwner = Boolean(segs && segs.length > 0);
  }

  if (!isTripOwner && !isSegmentOwner) {
    return <div className="p-6 text-red-500">{t('drvApp.noAccess')}</div>;
  }

  // ============================================================
  // ЗАГРУЗКА ДАННЫХ
  // ============================================================
  const { data: expenses } = await supabase
    .from('trip_expenses')
    .select('*')
    .eq('trip_id', tripId)
    // ЗП менеджера водителю не показываем.
    .neq('category', 'manager_salary');

  const { data: documentRows } = await supabase
    .from('trip_documents')
    .select('*')
    .eq('trip_id', tripId)
    .order('uploaded_at', { ascending: false });
  // Бакет закрытый: ссылки на файлы — временные, только для документов,
  // которые этот пользователь уже смог прочитать (lib/storage-urls.ts).
  const documents = await withSignedUrls(documentRows || []);

  // Сборный рейс (048, 054): водитель ведущего заказа грузит CMR каждого клиента группы.
  type GroupMember = { id: string; trip_number: number | string | null; client: string; cargo: string; hasCmr: boolean };
  let groupMembers: GroupMember[] = [];
  if ((trip as any).group_id === tripId) {
    const { data: mem } = await supabase
      .from('trips')
      .select('id, trip_number, clients(name)')
      .eq('group_id', tripId)
      .neq('id', tripId)
      .order('trip_number');
    const ids = (mem || []).map((m: any) => m.id as string);
    if (ids.length) {
      const [{ data: memCargo }, { data: memDocs }] = await Promise.all([
        supabase.from('trip_cargo').select('trip_id, label, position').in('trip_id', ids).order('position'),
        supabase.from('trip_documents').select('trip_id').eq('document_type', 'cmr').in('trip_id', ids),
      ]);
      const withCmr = new Set((memDocs || []).map((d: any) => d.trip_id));
      groupMembers = (mem || []).map((m: any) => {
        const c = Array.isArray(m.clients) ? m.clients[0] : m.clients;
        return {
          id: m.id,
          trip_number: m.trip_number,
          client: c?.name || '—',
          cargo: (memCargo || []).filter((x: any) => x.trip_id === m.id).map((x: any) => x.label).filter(Boolean).join(', '),
          hasCmr: withCmr.has(m.id),
        };
      });
    }
  }

  const { data: segmentsRaw } = await supabase
    .from('trip_segments')
    .select('*')
    .eq('trip_id', tripId)
    .order('position', { ascending: true });

  const routeMap = buildRouteMap(
    (segmentsRaw || []).map((s: any) => ({
      trip_id: s.trip_id,
      position: s.position,
      from_city: s.from_city,
      from_country: s.from_country,
      to_city: s.to_city,
      to_country: s.to_country,
    })) as SegmentRouteRow[]
  );
  const routeDisplay = routeMap.get(tripId)?.route ?? '—';

  const usSegmentsRaw = (segmentsRaw || []).filter((s: any) => s.executor_type === 'us');
  const segmentIds = usSegmentsRaw.map((s: any) => s.id);
  const segmentCargoRes = segmentIds.length > 0
    ? await supabase
        .from('trip_segment_cargo')
        .select('segment_id, cargo_id, trip_cargo(position, label)')
        .in('segment_id', segmentIds)
    : { data: [] };

  const cargoLinksBySegment: Record<string, CargoLink[]> = {};
  (segmentCargoRes.data || []).forEach((sc: any) => {
    if (!sc.segment_id || !sc.cargo_id) return;
    const meta = pickOne<{ position: number; label: string | null }>(sc.trip_cargo);
    if (!cargoLinksBySegment[sc.segment_id]) cargoLinksBySegment[sc.segment_id] = [];
    cargoLinksBySegment[sc.segment_id].push({
      cargo_id: sc.cargo_id,
      position: meta?.position || 0,
      label: meta?.label || '—',
    });
  });

  const usSegments = usSegmentsRaw.map((s: any) => ({
    id: s.id,
    position: s.position,
    date_from: s.date_from,
    date_to: s.date_to,
    from_country: s.from_country,
    from_city: s.from_city,
    from_company: s.from_company,
    from_address: s.from_address,
    from_postal_code: s.from_postal_code,
    to_country: s.to_country,
    to_city: s.to_city,
    to_company: s.to_company,
    to_address: s.to_address,
    to_postal_code: s.to_postal_code,
    stops: Array.isArray(s.stops) ? s.stops : [],
    cargoLinks: cargoLinksBySegment[s.id] || [],
  }));

  const refuelLiters = expenses?.filter(e => e.category === 'fuel' && e.liters).reduce((sum, e) => sum + e.liters, 0) || 0;
  const fuelLeft = (trip.start_fuel_level || 0) + refuelLiters - (trip.actual_liters || 0);

  const fuelLeftIsNegative = fuelLeft < 0;
  const fuelLeftIsCritical = fuelLeft < NEGATIVE_FUEL_TOLERANCE;

  const clientName = pickName(trip.clients) || t('trips.overlapNoClient');

  const statusLabels: Record<string, string> = {
    planned: t('status.planned'),
    active: t('status.active'),
    completed: t('status.completed'),
    invoiced: t('status.invoiced'),
    paid: t('status.paid'),
  };

  const statusColors: Record<string, string> = {
    planned: 'bg-slate-100 text-slate-700 border-slate-200',
    active: 'bg-brand-50 text-brand-700 border-brand-200',
    completed: 'bg-green-50 text-green-700 border-green-200',
    invoiced: 'bg-yellow-50 text-yellow-700 border-yellow-200',
    paid: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  };

  const expenseCategories: { value: string; label: string; emoji: string }[] = [
    { value: 'fuel', label: t('trip.fuel'), emoji: '⛽' },
    { value: 'epi', label: 'EPI', emoji: '📄' },
    { value: 'border', label: t('expenseCat.border'), emoji: '🛂' },
    { value: 'contractor', label: t('expenseCat.contractor'), emoji: '🚛' },
    { value: 'permit', label: t('expenseCat.permit'), emoji: '📋' },
    { value: 'tlc', label: t('expenseCat.tlc'), emoji: '🏭' },
    { value: 'waiting', label: t('expenseCat.waiting'), emoji: '⏳' },
    { value: 'repair', label: t('expenseCat.repair'), emoji: '🔧' },
    { value: 'parking', label: t('expenseCat.parking'), emoji: '🅿️' },
    { value: 'disinfection', label: t('expenseCat.disinfection'), emoji: '🧴' },
    { value: 'ex1', label: t('expenseCat.ex1'), emoji: '🧾' },
    { value: 'otkat', label: t('expenseCat.otkat'), emoji: '🔄' },
    { value: 'gps_seal', label: t('expenseCat.gps_seal'), emoji: '📡' },
    { value: 'other', label: t('expenseCat.other'), emoji: '📌' },
  ];

  function categoryLabel(cat: string): string {
    return expenseCategories.find((c) => c.value === cat)?.label || cat;
  }


  // Счёт выставлен / оплачен — рейс водителю только для чтения (lib/access-rules.ts).
  const locked = driverTripLocked(trip.status);
  const fuelCardClass = fuelLeftIsCritical
    ? 'bg-gradient-to-br from-red-600 to-red-800'
    : fuelLeftIsNegative
      ? 'bg-gradient-to-br from-amber-500 to-amber-700'
      : 'bg-gradient-to-br from-brand-600 to-brand-800';

  const stopTypeLabel: Record<StopDb['type'], string> = {
    load: t('drvApp.loading'),
    reload: t('seg.optReload'),
    unload: t('seg.optUnload'),
  };

  return (
    <main className="min-h-screen bg-slate-50">
      <div className="max-w-[900px] mx-auto px-4 py-6 space-y-5">

        <a
          href="/driver"
          className="inline-flex items-center gap-2 text-slate-600 hover:text-brand-600 transition-colors text-sm font-medium"
        >
          <ArrowLeft className="w-4 h-4" strokeWidth={2} />
          {t('nav.myTrips')}
        </a>

        {/* Заголовок */}
        <div className="card p-5">
          <div className="flex items-start justify-between gap-3 mb-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs text-slate-400 font-medium tabular-nums">
                {t('trips.colTripNo')}{' '}{trip.trip_number || '—'}
              </div>
              <h1 className="text-xl font-bold text-slate-900 mt-1 break-words">
                {clientName}
              </h1>
            </div>
            <span className={`shrink-0 px-3 py-1 rounded-full text-xs font-semibold border whitespace-nowrap
                              ${statusColors[trip.status] || 'bg-slate-100 text-slate-700 border-slate-200'}`}>
              {statusLabels[trip.status] || trip.status}
            </span>
          </div>

          <div className="flex items-start gap-2 text-sm text-slate-600 mb-3">
            <RouteIcon className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" strokeWidth={2} />
            <span className="break-words">{routeDisplay}</span>
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <span className="text-slate-600 inline-flex items-center gap-1.5">
              <Rocket className="w-3.5 h-3.5 text-slate-400" strokeWidth={2} />
              {t('trips.start')}{' '}<b className="text-slate-800 tabular-nums">
                {trip.start_date ? new Date(trip.start_date).toLocaleDateString(INTL_LOCALE[locale]) : '—'}
              </b>
            </span>
            {trip.end_date ? (
              <span className="text-emerald-700 inline-flex items-center gap-1.5">
                <Flag className="w-3.5 h-3.5" strokeWidth={2} />
                {t('trips.finish')}{' '}<b className="tabular-nums">{new Date(trip.end_date).toLocaleDateString(INTL_LOCALE[locale])}</b>
              </span>
            ) : (
              <span className="text-slate-400 inline-flex items-center gap-1.5">
                <Flag className="w-3.5 h-3.5" strokeWidth={2} />
                {t('trips.finishNone')}
              </span>
            )}
          </div>
        </div>

        {/* Кнопки статуса — у закрытого рейса (счёт выставлен) только пометка */}
        {locked ? (
          <div className="card p-5 flex items-start gap-3 bg-slate-50">
            <Lock className="w-5 h-5 text-slate-500 shrink-0 mt-0.5" strokeWidth={2} />
            <p className="text-sm text-slate-600">{t('drvLock.note')}</p>
          </div>
        ) : (
        <div className="card p-5">
          <h2 className="text-sm font-bold text-slate-700 mb-3 flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-slate-500" strokeWidth={2} />
            {t('drvApp.actions')}
          </h2>
          <TripStatusButtons
            tripId={tripId}
            currentStatus={trip.status}
            showAdminStatuses={false}
            needCmr={!(documentRows ?? []).some((d) => d.document_type === 'cmr')}
          />
        </div>
        )}

        {/* Остаток топлива */}
        <div className={`${fuelCardClass} rounded-2xl p-5 shadow-lg text-white`}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm text-white/80">{t('drvApp.fuelInTank')}</div>
              <div className="text-3xl font-bold mt-1 tabular-nums">{fuelLeft.toFixed(1)}{' '}{t('units.l')}</div>
            </div>
            <div className="shrink-0 w-14 h-14 rounded-2xl bg-white/15 flex items-center justify-center">
              <Fuel className="w-7 h-7" strokeWidth={2} />
            </div>
          </div>

          {fuelLeftIsNegative && (
            <div className="mt-3 rounded-xl px-3 py-2 text-xs font-medium bg-white/15 text-white flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" strokeWidth={2.2} />
              <span>
                {fuelLeftIsCritical
                  ? t('drvApp.fuelCritical')
                  : t('drvApp.fuelNegative')}
              </span>
            </div>
          )}

          {trip.actual_liters && trip.actual_km ? (
            <div className="text-xs text-white/80 mt-3 tabular-nums">
              {t('drvApp.lastData')}{' '}{trip.actual_km}{' '}{t('drvApp.kmSlash')}{' '}{trip.actual_liters}{' '}{t('drvApp.lCons')}{' '}{((trip.actual_liters / trip.actual_km) * 100).toFixed(1)}{' '}{t('drvApp.l100')}
            </div>
          ) : null}
        </div>

        {/* Задание */}
        <div className="card p-5 space-y-4">
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Package className="w-5 h-5 text-brand-600" strokeWidth={2} />
            {t('seg.task')}
          </h2>

          {usSegments.length === 0 ? (
            <div className="text-slate-400 text-sm text-center py-6">
              {t('drvApp.noRoute')}
            </div>
          ) : (
            <div className="space-y-5">
              {usSegments.map((seg, segIdx) => (
                <div key={seg.id} className="space-y-3">
                  {usSegments.length > 1 && (
                    <div className="text-xs font-bold text-slate-500 uppercase tracking-wide">
                      {t('drvApp.leg')}{' '}{segIdx + 1}
                    </div>
                  )}

                  {(seg.date_from || seg.date_to) && (
                    <div className="text-xs text-slate-500 inline-flex items-center gap-1.5 tabular-nums">
                      <Calendar className="w-3.5 h-3.5" strokeWidth={2} />
                      {seg.date_from && new Date(seg.date_from).toLocaleDateString(INTL_LOCALE[locale])}
                      {seg.date_from && seg.date_to && ' → '}
                      {seg.date_to && new Date(seg.date_to).toLocaleDateString(INTL_LOCALE[locale])}
                    </div>
                  )}

                  <div className="border-l-4 border-green-500 pl-3 py-1">
                    <div className="text-xs uppercase tracking-wide text-slate-400 font-semibold mb-1 inline-flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5" strokeWidth={2} />
                      {t('drvApp.loading')}
                    </div>
                    <div className="font-bold text-slate-900 text-sm break-words">
                      {seg.from_company || t('drvApp.noSender')}
                    </div>
                    <div className="text-sm text-slate-600 mt-1 break-words">
                      {[seg.from_postal_code, seg.from_city].filter(Boolean).join(', ') || '—'}
                    </div>
                    {seg.from_address && (
                      <div className="text-sm text-slate-600 mt-1 break-words">
                        {seg.from_address}
                      </div>
                    )}
                    {seg.from_country && (
                      <div className="text-sm text-slate-500 mt-1 inline-flex items-center gap-1.5">
                        <Globe className="w-3.5 h-3.5" strokeWidth={2} />
                        {seg.from_country}
                      </div>
                    )}
                  </div>

                  {seg.stops.length > 0 && (
                    <div className="space-y-2">
                      {seg.stops.map((stop: StopDb, idx: number) => (
                        <div key={idx} className="border-l-4 border-amber-500 pl-3 py-1 ml-2">
                          <div className="text-xs uppercase tracking-wide text-amber-700 font-semibold mb-1">
                            {stopTypeLabel[stop.type] || t('drvApp.stop')}
                            {stop.date && ` · ${new Date(stop.date).toLocaleDateString(INTL_LOCALE[locale])}`}
                          </div>
                          <div className="text-sm font-medium text-slate-800 break-words">
                            {stop.company || '—'}
                          </div>
                          <div className="text-sm text-slate-600 mt-0.5 break-words">
                            {[stop.postal_code, stop.city, stop.country].filter(Boolean).join(', ') || '—'}
                          </div>
                          {stop.address && (
                            <div className="text-sm text-slate-600 mt-0.5 break-words">
                              {stop.address}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {(seg.to_city || seg.to_company || seg.to_country) && (
                    <div className="border-l-4 border-brand-500 pl-3 py-1">
                      <div className="text-xs uppercase tracking-wide text-slate-400 font-semibold mb-1 inline-flex items-center gap-1.5">
                        <Flag className="w-3.5 h-3.5" strokeWidth={2} />
                        {t('seg.optUnload')}
                      </div>
                      <div className="font-bold text-slate-900 text-sm break-words">
                        {seg.to_company || t('drvApp.noReceiver')}
                      </div>
                      <div className="text-sm text-slate-600 mt-1 break-words">
                        {[seg.to_postal_code, seg.to_city].filter(Boolean).join(', ') || '—'}
                      </div>
                      {seg.to_address && (
                        <div className="text-sm text-slate-600 mt-1 break-words">
                          {seg.to_address}
                        </div>
                      )}
                      {seg.to_country && (
                        <div className="text-sm text-slate-500 mt-1 inline-flex items-center gap-1.5">
                          <Globe className="w-3.5 h-3.5" strokeWidth={2} />
                          {seg.to_country}
                        </div>
                      )}
                    </div>
                  )}

                  {seg.cargoLinks.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap pt-1">
                      <Package className="w-3.5 h-3.5 text-slate-400 shrink-0" strokeWidth={2} />
                      {seg.cargoLinks.map((cl) => (
                        <span
                          key={cl.cargo_id}
                          className="inline-flex items-center gap-1 text-xs bg-slate-100 border border-slate-200 rounded-full px-2 py-0.5"
                        >
                          <span className="font-bold text-brand-600 tabular-nums">#{cl.position}</span>
                          <span className="text-slate-700">{cl.label}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {segIdx < usSegments.length - 1 && (
                    <div className="flex justify-center">
                      <ArrowRight className="w-4 h-4 text-slate-300 rotate-90" strokeWidth={2} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Загрузка документов */}
        <div id="upload-docs" className="card p-5 scroll-mt-20 transition-shadow">
          <h2 className="text-lg font-bold text-slate-900 mb-3 flex items-center gap-2">
            <Paperclip className="w-5 h-5 text-brand-600" strokeWidth={2} />
            {t('trip.uploadDocs')}
          </h2>
          <p className="text-sm text-slate-500 mb-4">
            {t('drvApp.uploadHint')}
          </p>
          <FileUpload tripId={tripId} />
        </div>

        {/* Сборный рейс: CMR по каждому клиенту */}
        {groupMembers.length > 0 && (
          <div className="card p-5 space-y-4 border-l-4 border-indigo-400">
            <div>
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Layers className="w-5 h-5 text-indigo-500" strokeWidth={2} />
                {t('drvApp.groupTitle')}
              </h2>
              <p className="text-sm text-slate-500 mt-1">{t('drvApp.groupHint')}</p>
            </div>
            {groupMembers.map((m) => (
              <div key={m.id} className="rounded-xl border border-slate-200 p-3 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">№{m.trip_number ?? '—'} · {m.client}</div>
                    {m.cargo && <div className="text-sm text-slate-500 truncate">{m.cargo}</div>}
                  </div>
                  <span className={`shrink-0 text-xs font-semibold rounded-full px-2 py-0.5 ${m.hasCmr ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                    {m.hasCmr ? t('drvApp.groupCmrOk') : t('drvApp.groupCmrMissing')}
                  </span>
                </div>
                <FileUpload tripId={m.id} />
              </div>
            ))}
          </div>
        )}

        {/* Загруженные документы */}
        <div className="card p-5">
          <h2 className="text-lg font-bold text-slate-900 mb-4 flex items-center gap-2">
            <FolderOpen className="w-5 h-5 text-brand-600" strokeWidth={2} />
            {t('trip.uploadedFiles')}
          </h2>
          <DocumentList
            documents={documents || []}
            tripId={tripId}
            canDelete={!locked}
          />
        </div>

        {/* Расходы */}
        <div className="card p-5">
          <h2 className="text-lg font-bold text-slate-900 mb-4 flex items-center gap-2">
            <Receipt className="w-5 h-5 text-brand-600" strokeWidth={2} />
            {t('expense.listTitle')}
          </h2>

          {expenses?.length === 0 ? (
            <div className="text-slate-400 text-sm text-center py-6">{t('expense.empty')}</div>
          ) : (
            <div className="space-y-2">
              {expenses?.map((exp) => (
                <div key={exp.id} className="border border-slate-100 rounded-xl p-3 bg-slate-50/40">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="font-semibold text-slate-800 text-sm flex-1 min-w-0 flex items-center gap-2 flex-wrap">
                      {categoryLabel(exp.category)}
                      {exp.paid_by_driver && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200 whitespace-nowrap">
                          {t('expense.driverPaid')}
                        </span>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs text-slate-400 tabular-nums">
                        {exp.original_amount} {exp.currency}
                      </div>
                      <div className="font-bold text-red-500 text-sm tabular-nums">
                        {formatEur(exp.amount_eur, 'auto')}
                      </div>
                    </div>
                  </div>

                  {exp.description && (
                    <div className="text-xs text-slate-600 mb-2 break-words">
                      {exp.description}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/60">
                    <span className="text-xs text-slate-400 inline-flex items-center gap-1.5 tabular-nums">
                      <Calendar className="w-3 h-3" strokeWidth={2} />
                      {exp.expense_date ? new Date(exp.expense_date).toLocaleDateString(INTL_LOCALE[locale]) : '—'}
                    </span>
                    {!locked && (
                    <form action={async () => {
                      'use server';
                      await deleteExpense(exp.id, tripId);
                    }}>
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1 text-red-500 hover:text-red-700 hover:bg-red-50 text-xs font-medium px-3 py-1 rounded-lg transition-colors"
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={2} />
                        {t('trips.delete')}
                      </button>
                    </form>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Добавить расход */}
        {!locked && (
        <div className="card p-5">
          <h2 className="text-lg font-bold text-slate-900 mb-4 flex items-center gap-2">
            <PlusCircle className="w-5 h-5 text-brand-600" strokeWidth={2} />
            {t('trip.addExpense')}
          </h2>
          <p className="text-xs text-slate-500 mb-4">
            {t('drvApp.paidSelfHint')}
          </p>
          <AddExpenseForm
            tripId={tripId}
            hasDriver={true}
            allowSalary={false}
            defaultPaidByDriver={true}
            paidByDriverHint={t('drvApp.paidSelfDebt')}
          />
        </div>
        )}
      </div>
    </main>
  );
}
