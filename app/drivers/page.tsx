import Link from 'next/link';
import Image from 'next/image';
import { getSessionContext } from '../../lib/session';
import { redirect } from 'next/navigation';
import { createClient } from '../../lib/supabase/admin';
import { scopedClient } from '../../lib/supabase/scoped';
import {
  UserCircle,
  UserPlus,
  BarChart3,
  Phone,
  User as UserIcon,
  AlertTriangle,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { fetchAll } from '../../lib/fetch-all';
import { deniedRedirect } from '../../lib/roles';
import { getT } from '../../lib/i18n/server';
import { formatDate } from '../../lib/i18n/format';

export const dynamic = 'force-dynamic';

export default async function DriversPage() {
  const { t, locale } = await getT();
  const { role } = await getSessionContext();
  const denied = deniedRedirect(role, 'drivers.view');
  if (denied) redirect(denied);

  const supabase = await createClient();
  const scoped = await scopedClient();

  const { data: drivers, error } = await supabase
    .from('drivers')
    .select('*')
    .order('last_name', { ascending: true });

  if (error) {
    return <div className="p-8 text-red-500">{t('trip.loadError', { msg: error.message })}</div>;
  }

  // Считаем количество рейсов у каждого водителя
  const { data: allTrips } = await fetchAll(scoped
    .from('trips')
    .select('driver_id'));

  const tripsCountByDriver: Record<string, number> = {};
  allTrips?.forEach((t) => {
    if (!t.driver_id) return;
    tripsCountByDriver[t.driver_id] = (tripsCountByDriver[t.driver_id] || 0) + 1;
  });

  // Загружаем фото паспортов (signed URLs)
  const driverIds = (drivers || []).map((d) => d.id);
  const passportUrlByDriver: Record<string, string> = {};

  if (driverIds.length > 0) {
    const { data: passportDocs } = await supabase
      .from('documents')
      .select('entity_id, file_path, uploaded_at')
      .eq('entity_type', 'driver')
      .eq('document_type', 'passport')
      .in('entity_id', driverIds)
      .order('uploaded_at', { ascending: false });

    // Берём только последний паспорт на каждого водителя
    const lastPassportByDriver: Record<string, string> = {};
    for (const doc of passportDocs || []) {
      if (!doc.entity_id || !doc.file_path) continue;
      if (!lastPassportByDriver[doc.entity_id]) {
        lastPassportByDriver[doc.entity_id] = doc.file_path;
      }
    }

    // Генерируем signed URLs пачкой
    const paths = Object.values(lastPassportByDriver);
    if (paths.length > 0) {
      const { data: signedUrls } = await supabase
        .storage
        .from('documents')
        .createSignedUrls(paths, 60 * 60); // 1 час

      if (signedUrls) {
        const urlByPath: Record<string, string> = {};
        for (const s of signedUrls) {
          if (s.path && s.signedUrl) urlByPath[s.path] = s.signedUrl;
        }
        for (const [driverId, path] of Object.entries(lastPassportByDriver)) {
          if (urlByPath[path]) passportUrlByDriver[driverId] = urlByPath[path];
        }
      }
    }
  }

  function getDaysUntil(dateString: string | null) {
    if (!dateString) return null;
    const today = new Date();
    const target = new Date(dateString);
    return Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  }

  function getMinDays(driver: any) {
    const dates = [
      driver.passport_expiry,
      driver.visa_expiry,
      driver.license_expiry,
      driver.tachograph_card_expiry,
      driver.code_95_expiry,
      driver.adr_expiry,
    ].filter(Boolean);
    if (dates.length === 0) return null;
    const days = dates.map((d) => getDaysUntil(d)).filter((d) => d !== null) as number[];
    return Math.min(...days);
  }

  return (
    <main className="min-h-screen bg-slate-50">
      <div className="max-w-[1600px] mx-auto px-4 md:px-6 py-6 md:py-8 space-y-5 md:space-y-6">

        {/* Заголовок */}
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:justify-between sm:items-center">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold text-slate-900 flex items-center gap-2.5 tracking-tight">
              <UserCircle className="w-6 h-6 md:w-7 md:h-7 text-brand-600" strokeWidth={2.2} />
              {t('drv.title')}
            </h1>
            <p className="text-slate-500 mt-1 text-sm md:text-base">
              {t('drv.total')} <b className="text-slate-700">{drivers?.length || 0}</b>
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 md:gap-3">
            <Link href="/drivers/kpi" className="btn btn-secondary text-sm md:text-base justify-center">
              <BarChart3 className="w-4 h-4 md:w-[18px] md:h-[18px]" strokeWidth={2} />
              {t('drv.kpi')}
            </Link>
            <Link href="/drivers/new" className="btn btn-primary text-sm md:text-base justify-center">
              <UserPlus className="w-4 h-4 md:w-[18px] md:h-[18px]" strokeWidth={2.5} />
              {t('drv.add')}
            </Link>
          </div>
        </div>

        {/* Сетка */}
        {drivers?.length === 0 ? (
          <div className="card p-10 md:p-16 text-center">
            <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-slate-50 flex items-center justify-center">
              <UserIcon className="w-8 h-8 text-slate-300" strokeWidth={1.5} />
            </div>
            <h2 className="text-xl font-bold text-slate-900 mb-2">{t('drv.empty')}</h2>
            <p className="text-slate-500 mb-6">{t('drv.emptyHint')}</p>
            <Link href="/drivers/new" className="btn btn-primary inline-flex">
              <UserPlus className="w-4 h-4" strokeWidth={2.5} />
              {t('drv.add')}
            </Link>
          </div>
        ) : (
          <div className="grid gap-4 md:gap-5 md:grid-cols-2 lg:grid-cols-3">
            {[...(drivers || [])].sort((a: any, b: any) => Number(Boolean(a.dismissed_at)) - Number(Boolean(b.dismissed_at))).map((driver) => {
              const dismissed = Boolean(driver.dismissed_at);
              const minDays = dismissed ? null : getMinDays(driver);
              const isExpired = minDays !== null && minDays < 0;
              const isSoon = minDays !== null && minDays >= 0 && minDays < 30;

              const statusColor =
                minDays === null ? 'bg-slate-50 text-slate-600 border-slate-200' :
                isExpired ? 'bg-red-50 text-red-700 border-red-200' :
                isSoon ? 'bg-orange-50 text-orange-700 border-orange-200' :
                'bg-green-50 text-green-700 border-green-200';

              const StatusIcon =
                minDays === null ? Clock :
                isExpired ? AlertTriangle :
                isSoon ? Clock :
                CheckCircle2;

              const statusLabel =
                dismissed ? t('drv.dismissedOn', { date: formatDate(driver.dismissed_at, locale) }) :
                minDays === null ? t('drv.noData') :
                isExpired ? t('drv.expired', { n: Math.abs(minDays) }) :
                isSoon ? t('drv.soon', { n: minDays }) :
                t('drv.ok', { n: minDays });

              const initials = `${driver.first_name?.[0] || ''}${driver.last_name?.[0] || ''}`.toUpperCase();
              const tripsCount = tripsCountByDriver[driver.id] || 0;
              const photoUrl = passportUrlByDriver[driver.id];

              return (
                <Link
                  key={driver.id}
                  href={`/drivers/${driver.id}`}
                  className={`group card card-hover overflow-hidden ${dismissed ? 'opacity-60' : ''}`}
                >
                  <div className="p-4 md:p-5">
                    <div className="flex items-center gap-4 mb-4">
                      {photoUrl ? (
                        <Image
                          src={photoUrl}
                          alt={`${driver.first_name} ${driver.last_name}`}
                          width={56}
                          height={56}
                          unoptimized
                          className="w-14 h-14 rounded-full object-cover shrink-0 shadow-brand border border-slate-200"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-full bg-gradient-to-br from-brand-500 to-accent-500
                                        flex items-center justify-center text-white font-bold text-lg shrink-0 shadow-brand">
                          {initials || <UserIcon className="w-6 h-6" strokeWidth={2} />}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-lg font-bold text-slate-900 group-hover:text-brand-600 transition-colors truncate">
                          {driver.first_name} {driver.last_name}
                        </div>
                        <div className="flex items-center gap-1.5 text-sm text-slate-500 truncate">
                          <Phone className="w-3.5 h-3.5 shrink-0 text-slate-400" strokeWidth={2} />
                          <span className="truncate">
                            {driver.phone_pl || driver.phone_by || t('drv.noPhone')}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border ${statusColor}`}>
                      <StatusIcon className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                      <span>{statusLabel}</span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 mt-4 pt-4 border-t border-slate-100">
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-slate-400 font-medium">{t('drv.visa')}</div>
                        <div className="text-xs sm:text-sm font-semibold text-slate-800 tabular-nums">
                          {formatDate(driver.visa_expiry, locale)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-slate-400 font-medium">{t('drv.license')}</div>
                        <div className="text-xs sm:text-sm font-semibold text-slate-800 tabular-nums">
                          {formatDate(driver.license_expiry, locale)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-slate-400 font-medium">{t('drv.trips')}</div>
                        <div className={`text-xs sm:text-sm font-bold tabular-nums ${tripsCount > 0 ? 'text-brand-600' : 'text-slate-400'}`}>
                          {tripsCount > 0 ? tripsCount : '—'}
                        </div>
                      </div>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}

      </div>
    </main>
  );
}
