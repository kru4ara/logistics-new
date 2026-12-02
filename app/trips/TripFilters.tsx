'use client';

import SearchSelect from '../components/SearchSelect';
import { useRouter } from 'next/navigation';
import { User, Truck, Calendar, ArrowUpDown, Package } from 'lucide-react';
import { useT } from '../components/I18nProvider';

type Option = { id: string; label: string };

export default function TripFilters({
  clients,
  drivers,
  tractors,
  years,
  months,
  currentYear,
  currentMonth,
  currentClient,
  currentDriver,
  currentTruck,
  currentSort,
  currentMode,
}: {
  clients: Option[];
  drivers: Option[];
  tractors: Option[];
  years: number[];
  months: string[];
  currentYear: number;
  currentMonth: number | null;
  currentClient: string | null;
  currentDriver: string | null;
  currentTruck: string | null;
  currentSort: string;
  currentMode: string | null;
}) {
  const { t } = useT();
  const router = useRouter();

  function updateParam(key: string, value: string | null) {
    const params = new URLSearchParams(window.location.search);
    if (value) {
      params.set(key, value);
    } else {
      params.delete(key);
    }
    router.push(`/trips?${params.toString()}`);
  }

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-7 gap-3">
      
      {/* Фильтры одной сеткой: на широком экране — в одну строку */}
      <div className="contents">
        {clients.length > 0 && (
          <div>
            <div className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold mb-1 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5" /> {t('trips.filterClient')}
            </div>
            <SearchSelect ariaLabel={t('trips.filterClient')}
              className="input text-sm py-2"
              value={currentClient || ''}
              onChange={(v) => updateParam('client', v || null)}
              options={clients.map((c) => ({ value: c.id, label: c.label }))}
              emptyLabel={t('trips.allClients')}
              placeholder={t('trips.allClients')}
            />
          </div>
        )}

        {drivers.length > 0 && (
          <div>
            <div className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold mb-1 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5" /> {t('trips.filterDriver')}
            </div>
            <select aria-label={t('trips.filterDriver')}
              className="input text-sm py-2"
              value={currentDriver || ''}
              onChange={(e) => updateParam('driver', e.target.value || null)}
            >
              <option value="">{t('trips.allDrivers')}</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>{d.label}</option>
              ))}
            </select>
          </div>
        )}

        {tractors.length > 0 && (
          <div>
            <div className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold mb-1 flex items-center gap-1.5">
              <Truck className="w-3.5 h-3.5" /> {t('trips.filterTractor')}
            </div>
            <select aria-label={t('trips.filterTractor')}
              className="input text-sm py-2"
              value={currentTruck || ''}
              onChange={(e) => updateParam('truck', e.target.value || null)}
            >
              <option value="">{t('trips.allTractors')}</option>
              {tractors.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="contents">
        <div className="col-span-2 md:col-span-1 xl:col-span-2">
          <div className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold mb-1 flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5" /> {t('trips.filterPeriod')}
          </div>
          <div className="flex gap-2">
            <select aria-label={t('trips.filterPeriod')}
              className="input text-sm py-2 flex-1"
              value={String(currentYear)}
              onChange={(e) => updateParam('year', e.target.value)}
            >
              {years.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            <select aria-label={t('trips.filterPeriod')}
              className="input text-sm py-2 flex-1"
              value={currentMonth || ''}
              onChange={(e) => updateParam('month', e.target.value || null)}
            >
              <option value="">{t('trips.allMonths')}</option>
              {months.map((mn, i) => (
                <option key={i+1} value={i+1}>{mn}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold mb-1 flex items-center gap-1.5">
            <Package className="w-3.5 h-3.5" /> {t('trips.filterMode')}
          </div>
          <select aria-label={t('trips.filterMode')}
            className="input text-sm py-2"
            value={currentMode || ''}
            onChange={(e) => updateParam('mode', e.target.value || null)}
          >
            <option value="">{t('trips.allOrders')}</option>
            <option value="trip">{t('trips.modeTrips')}</option>
            <option value="forwarding">{t('trips.modeForwarding')}</option>
          </select>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold mb-1 flex items-center gap-1.5">
            <ArrowUpDown className="w-3.5 h-3.5" /> {t('trips.sort')}
          </div>
          <select aria-label={t('trips.sort')}
            className="input text-sm py-2"
            value={currentSort}
            onChange={(e) => updateParam('sort', e.target.value === 'created' ? 'created' : null)}
          >
            <option value="start">{t('trips.sortStart')}</option>
            <option value="created">{t('trips.sortCreated')}</option>
          </select>
        </div>
      </div>
    </div>
  );
}
