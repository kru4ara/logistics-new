import ListSearch from '../components/ListSearch';
import { searchOptions } from '../../lib/search-rules';
import Link from 'next/link';
import { getSessionContext } from '../../lib/session';
import { redirect } from 'next/navigation';
import { createClient } from '../../lib/supabase/admin';
import { scopedClient } from '../../lib/supabase/scoped';
import { deleteContractor } from './actions';
import ContractorCardActions from './ContractorCardActions';
import CountryFlag from '../components/CountryFlag';
import {
  Building2,
  Plus,
  Phone,
  Mail,
  User as UserIcon,
  MapPin,
  FileText,
  Package,
  Truck,
  ArrowRight,
  Trash2,
  Inbox,
} from 'lucide-react';
import { deniedRedirect } from '../../lib/roles';
import { getT } from '../../lib/i18n/server';
import { tPlural } from '../../lib/i18n/translate';

export const dynamic = 'force-dynamic';

export default async function ContractorsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = '' } = await searchParams;
  const { t, locale } = await getT();
  const { role } = await getSessionContext();
  const denied = deniedRedirect(role, 'contractors.view');
  if (denied) redirect(denied);

  const supabase = await createClient();
  const scoped = await scopedClient();

  const { data: allContractors, error } = await supabase
    .from('contractors')
    .select('*')
    .order('name');

  if (error) {
    return <div className="p-8 text-red-500">{t('dir.loadError')}{' '} {error.message}</div>;
  }

  // Поиск: название, полное название, NIP, страна, адрес, контакты (без регистра и диакритики).
  const matched = new Set(
    searchOptions(
      (allContractors ?? []).map((c) => ({
        value: c.id as string,
        label: (c.name as string) ?? '',
        keywords: [c.full_name, c.tax_id, c.country, c.address, c.contact_person, c.phone, c.email].filter(Boolean).join(' '),
      })),
      q,
      Infinity,
    ).map((o) => o.value),
  );
  const contractors = (allContractors ?? []).filter((c) => matched.has(c.id));

  // Считаем сколько заявок экспедирования у каждого подрядчика:
  // сегменты-подрядчики заказов в режиме forwarding.
  const { data: allFc } = await scoped
    .from('trip_segments')
    .select('contractor_id, trips!inner(profit_mode)')
    .eq('executor_type', 'contractor')
    .eq('trips.profit_mode', 'forwarding');

  const ordersCountByContractor: Record<string, number> = {};
  allFc?.forEach((fc: any) => {
    if (!fc.contractor_id) return;
    if (fc.trips?.profit_mode !== 'forwarding') return;
    ordersCountByContractor[fc.contractor_id] =
      (ordersCountByContractor[fc.contractor_id] || 0) + 1;
  });

  // Считаем сколько комбинированных рейсов у каждого подрядчика (участки рейсов)
  const { data: allTs } = await scoped
    .from('trip_segments')
    .select('contractor_id')
    .eq('executor_type', 'contractor')
    .not('contractor_id', 'is', null);

  const tripsCountByContractor: Record<string, number> = {};
  allTs?.forEach((ts) => {
    if (!ts.contractor_id) return;
    tripsCountByContractor[ts.contractor_id] =
      (tripsCountByContractor[ts.contractor_id] || 0) + 1;
  });

  return (
    <main className="min-h-screen bg-slate-50">
      <div className="max-w-[1400px] mx-auto px-4 md:px-6 py-6 md:py-8 space-y-5 md:space-y-6">

        {/* Заголовок */}
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:justify-between sm:items-center">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold text-slate-900 flex items-center gap-2.5 tracking-tight">
              <Building2 className="w-6 h-6 md:w-7 md:h-7 text-brand-600" strokeWidth={2.2} />
              {t('nav.contractors')}
            </h1>
            <p className="text-slate-500 mt-1 text-sm md:text-base">
              {tPlural(t, locale, 'count.firm', allContractors?.length || 0)}
            </p>
          </div>
          <Link
            href="/contractors/new"
            className="btn btn-primary text-sm md:text-base w-full sm:w-auto justify-center"
          >
            <Plus className="w-4 h-4 md:w-[18px] md:h-[18px]" strokeWidth={2.5} />
            {t('ctr.add')}
          </Link>
        </div>

        {(allContractors?.length ?? 0) > 0 && <ListSearch placeholder={t('search.listCtr')} />}

        {(allContractors?.length ?? 0) > 0 && contractors.length === 0 ? (
          <div className="card p-10 text-center text-slate-500">{t('search.nothing')}</div>
        ) : contractors.length === 0 ? (
          <div className="card p-10 md:p-16 text-center">
            <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-slate-50 flex items-center justify-center">
              <Inbox className="w-8 h-8 text-slate-300" strokeWidth={1.5} />
            </div>
            <h2 className="text-xl font-bold text-slate-900 mb-2">{t('ctr.empty')}</h2>
            <p className="text-slate-500 mb-6">{t('ctr.emptyHint')}</p>
            <Link href="/contractors/new" className="btn btn-primary inline-flex">
              <Plus className="w-4 h-4" strokeWidth={2.5} />
              {t('ctr.add')}
            </Link>
          </div>
        ) : (
          <div className="grid gap-4 md:gap-5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
            {contractors.map((c) => {
              const ordersCount = ordersCountByContractor[c.id] || 0;
              const tripsCount = tripsCountByContractor[c.id] || 0;
              const totalWorks = ordersCount + tripsCount;

              return (
                <div
                  key={c.id}
                  className="group card card-hover overflow-hidden flex flex-col"
                >
                  {/* Кликабельная часть — переход в карточку */}
                  <Link
                    href={`/contractors/${c.id}`}
                    className="block flex-1 cursor-pointer"
                    aria-label={t('dir.openCard', { name: c.name })}
                  >
                    {/* Шапка карточки */}
                    <div className="p-5 border-b border-slate-100 relative">
                      <div className="flex items-start gap-3 mb-3">
                        <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-brand-500 to-accent-500
                                        flex items-center justify-center shrink-0 shadow-brand">
                          <Building2 className="w-6 h-6 text-white" strokeWidth={2.2} />
                        </div>
                        <div className="min-w-0 flex-1 pr-5">
                          <div className="font-bold text-slate-900 break-words group-hover:text-brand-600 transition-colors">
                            {c.name}
                          </div>
                          {c.full_name && c.full_name !== c.name && (
                            <div className="text-xs text-slate-500 mt-1 break-words leading-snug">
                              {c.full_name}
                            </div>
                          )}
                          {c.country && (
                            <div className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
                              <CountryFlag country={c.country} />
                              <span>{c.country}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Стрелка — намёк на кликабельность */}
                      <div className="absolute top-5 right-4">
                        <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-brand-500
                                                group-hover:translate-x-0.5 transition-all" strokeWidth={2.5} />
                      </div>

                      {totalWorks > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {ordersCount > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full
                                             bg-violet-50 text-violet-700 border border-violet-200 text-[11px] font-semibold">
                              <Package className="w-3 h-3" strokeWidth={2.2} />
                              {tPlural(t, locale, 'count.order', ordersCount)}
                            </span>
                          )}
                          {tripsCount > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full
                                             bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold">
                              <Truck className="w-3 h-3" strokeWidth={2.2} />
                              {tPlural(t, locale, 'plural.trip', tripsCount)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Контакты и юр. данные */}
                    <div className="p-5 space-y-2.5 text-sm">
                      {c.contact_person && (
                        <div className="flex items-start gap-2 text-slate-700">
                          <UserIcon className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" strokeWidth={2} />
                          <span className="break-words">{c.contact_person}</span>
                        </div>
                      )}

                      {c.phone && (
                        <div className="flex items-start gap-2">
                          <Phone className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" strokeWidth={2} />
                          <span className="text-slate-700 break-all tabular-nums">{c.phone}</span>
                        </div>
                      )}

                      {c.email && (
                        <div className="flex items-start gap-2">
                          <Mail className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" strokeWidth={2} />
                          <span className="text-slate-600 break-all text-xs">{c.email}</span>
                        </div>
                      )}

                      {c.tax_id && (
                        <div className="flex items-start gap-2 text-slate-600">
                          <FileText className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" strokeWidth={2} />
                          <span className="break-words text-xs">
                            NIP: <b className="tabular-nums">{c.tax_id}</b>
                          </span>
                        </div>
                      )}

                      {c.address && (
                        <div className="flex items-start gap-2 text-slate-600">
                          <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" strokeWidth={2} />
                          <span className="break-words text-xs">{c.address}</span>
                        </div>
                      )}

                      {c.notes && (
                        <div className="text-xs text-slate-500 bg-slate-50 rounded-lg p-2.5 mt-3 break-words">
                          {c.notes}
                        </div>
                      )}

                      {!c.contact_person && !c.phone && !c.email && !c.tax_id && !c.address && !c.notes && (
                        <div className="text-xs text-slate-400 italic text-center py-4">
                          {t('ctr.noContacts')}
                        </div>
                      )}
                    </div>
                  </Link>

                  {/* Кнопки — вне ссылки */}
                  <div className="p-3 border-t border-slate-100 bg-slate-50/40 flex gap-2">
                    <ContractorCardActions
                      contractorId={c.id}
                      contractorName={c.name}
                      otherContractors={
                        (contractors || [])
                          .filter((x) => x.id !== c.id)
                          .map((x) => ({ id: x.id, label: x.name }))
                      }
                    />
                    <form action={deleteContractor.bind(null, c.id)} className="flex-1">
                      <button
                        type="submit"
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-red-500/10 text-red-600 border border-red-500/30
                                   text-xs font-medium hover:bg-red-500 hover:text-white transition-all"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={2} />
                        {t('trips.delete')}
                      </button>
                    </form>
                  </div>
                </div>
              );
            })}
          </div>
        )}

      </div>
    </main>
  );
}
