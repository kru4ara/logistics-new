'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  Truck,
  Users,
  Plus,
  Pencil,
  Trash2,
  Loader2,
  MapPin,
  Flag,
  ArrowRight,
  StickyNote,
  Package,
  Calendar,
  Coins,
} from 'lucide-react';
import SegmentForm from './SegmentForm';
import SegmentDocxButton from './SegmentDocxButton';
import SegmentDriverDocxButton from './SegmentDriverDocxButton';
import SendSegmentTaskButton from './SendSegmentTaskButton';
import { deleteSegment } from './segment-actions';
import { useT } from '../../components/I18nProvider';
import { formatDate } from '../../../lib/i18n/format';
import type { MessageKey } from '../../../lib/i18n/translate';
import { confirmDialog, notify } from '../../components/Dialogs';
 
type Location = {
  id: string;
  name: string;
  type: string;
  country: string | null;
  company_name: string | null;
  postal_code: string | null;
  city: string | null;
  address: string | null;
  default_loading_number: string | null;
};

type Option = { id: string; label: string; hint?: string | null; keywords?: string | null };

type CargoOption = {
  id: string;
  position: number;
  label: string;
  from_country: string | null;
  from_city: string | null;
  from_company: string | null;
  from_address: string | null;
  from_postal_code: string | null;
  to_country: string | null;
  to_city: string | null;
  to_company: string | null;
  to_address: string | null;
  to_postal_code: string | null;
};

type CargoLink = {
  cargo_id: string;
  position: number;
  label: string;
};

type StopDb = {
  type: 'load' | 'reload' | 'unload' | 'customs';
  company: string | null;
  country: string | null;
  city: string | null;
  address: string | null;
  postal_code: string | null;
  date: string | null;
};

type StopForm = {
  type: 'load' | 'reload' | 'unload' | 'customs';
  company: string;
  country: string;
  city: string;
  address: string;
  postal_code: string;
  date: string;
};

type Segment = {
  id: string;
  position: number;
  executor_type: string;
  contractor_id: string | null;
  contractor_name: string | null;
  truck_id: string | null;
  truck_reg: string | null;
  driver_id: string | null;
  driver_name: string | null;
  date_from: string | null;
  date_to: string | null;
  notes: string | null;
  price: number | null;
  currency: string | null;
  from_country: string | null;
  from_city: string | null;
  from_company: string | null;
  from_address: string | null;
  from_postal_code: string | null;
  to_country: string | null;
  to_city: string | null;
  to_company: string | null;
  to_address: string | null;
  to_postal_code: string | null;
  contractor_truck_number?: string | null;
  contractor_driver_name?: string | null;
  contractor_payment_days?: number | null;
  contractor_payment_document_type?: string | null;
  contractor_transport_type?: string | null;
  contractor_transport_temperature?: string | null;
  stops: StopDb[] | null;
  cargoLinks: CargoLink[];
};


function fmtPlace(
  company: string | null,
  city: string | null,
  country: string | null,
  address?: string | null
): string {
  const parts = [company, city, country].filter(Boolean);
  const base = parts.join(', ');
  if (address) return base ? `${base} · ${address}` : address;
  return base || '—';
}

function stopDbToForm(s: StopDb): StopForm {
  return {
    type: s.type || 'reload',
    company: s.company || '',
    country: s.country || '',
    city: s.city || '',
    address: s.address || '',
    postal_code: s.postal_code || '',
    date: s.date || '',
  };
}

const STOP_TYPE_LABELS: Record<StopDb['type'], MessageKey> = {
  load: 'seg.stopLoad',
  reload: 'seg.stopReload',
  unload: 'seg.stopUnload',
  customs: 'seg.stopCustoms',
};

const STOP_TYPE_BADGES: Record<StopDb['type'], string> = {
  load: 'bg-green-50 text-green-700 border-green-200',
  reload: 'bg-amber-50 text-amber-700 border-amber-200',
  unload: 'bg-red-50 text-red-700 border-red-200',
  customs: 'bg-blue-50 text-blue-700 border-blue-200',
};

const CURRENCY_SYMBOLS: Record<string, string> = {
  EUR: '€',
  PLN: 'zł',
  BYN: 'Br',
};

export default function TripSegmentsBlock({
  tripId,
  segments,
  contractors,
  trucks,
  trailers,
  drivers,
  loadingLocations,
  unloadingLocations,
  customsLocations,
  cargoList,
  readOnly = false,
}: {
  /** только просмотр (бухгалтер): без добавления, правки и удаления */
  readOnly?: boolean;
  tripId: string;
  segments: Segment[];
  contractors: Option[];
  trucks: Option[];
  trailers: Option[];
  drivers: Option[];
  loadingLocations: Location[];
  unloadingLocations: Location[];
  customsLocations: Location[];
  cargoList: CargoOption[];
}) {
  const { t, locale } = useT();
  const router = useRouter();
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
 
  function handleAdd() {
    setEditingId(null);
    setIsFormOpen(true);
  }

  function handleEdit(id: string) {
    setEditingId(id);
    setIsFormOpen(true);
  }

  function handleClose() {
    setIsFormOpen(false);
    setEditingId(null);
  }

  async function handleDelete(id: string, position: number) {
    if (!(await confirmDialog(t('seg.deleteConfirm', { n: position }), { danger: true }))) return;
    setIsDeletingId(id);
    startTransition(async () => {
      try {
        await deleteSegment(id, tripId);
        router.refresh();
      } catch (e) {
        notify(t('trip.deleteError', { msg: (e as Error).message }), 'error');
      } finally {
        setIsDeletingId(null);
      }
    });
  }

  const editingSegment = editingId
    ? segments.find((s) => s.id === editingId)
    : null;

  const editingInitialData = editingSegment
    ? {
        executor_type: editingSegment.executor_type,
        contractor_id: editingSegment.contractor_id,
        truck_id: editingSegment.truck_id,
        driver_id: editingSegment.driver_id,
        date_from: editingSegment.date_from,
        date_to: editingSegment.date_to,
        notes: editingSegment.notes,
        price: editingSegment.price,
        currency: editingSegment.currency,
        from_country: editingSegment.from_country,
        from_city: editingSegment.from_city,
        from_company: editingSegment.from_company,
        from_address: editingSegment.from_address,
        from_postal_code: editingSegment.from_postal_code,
        to_country: editingSegment.to_country,
        to_city: editingSegment.to_city,
        to_company: editingSegment.to_company,
        to_address: editingSegment.to_address,
        to_postal_code: editingSegment.to_postal_code,
              contractor_truck_number: editingSegment.contractor_truck_number ?? null,
      contractor_driver_name: editingSegment.contractor_driver_name ?? null,
      contractor_payment_days: editingSegment.contractor_payment_days ?? null,
      contractor_payment_document_type: editingSegment.contractor_payment_document_type ?? null,
      contractor_transport_type: editingSegment.contractor_transport_type ?? null,
      contractor_transport_temperature: editingSegment.contractor_transport_temperature ?? null,
        stops: (editingSegment.stops || []).map(stopDbToForm),
      }
    : undefined;

  return (
    <div className="card p-5 md:p-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
          <ArrowRight className="w-5 h-5 text-brand-600" strokeWidth={2.2} />
          {t('seg.title')}
          {segments.length > 0 && (
            <span className="text-xs bg-brand-100 text-brand-700 px-2 py-0.5 rounded-full font-medium tabular-nums">
              {segments.length}
            </span>
          )}
        </h2>
        {!readOnly && (
<button
          type="button"
          onClick={handleAdd}
          className="btn btn-primary text-sm py-2"
        >
          <Plus className="w-4 h-4" strokeWidth={2.5} />
          {t('seg.add')}
        </button>
)}
      </div>

      <p className="text-xs text-slate-500 mb-4">
        {t('seg.hint')}
      </p>

      {segments.length === 0 ? (
        <div className="text-center py-8 text-slate-400 text-sm">
          {t('seg.empty')}
        </div>
      ) : (
        <div className="space-y-3">
          {segments.map((s) => {
            const isUs = s.executor_type === 'us';
            const executorLabel = isUs
              ? t('seg.us', { truck: `${s.truck_reg || '—'}${s.driver_name ? ` · ${s.driver_name}` : ''}` })
              : t('seg.contractorLabel', { name: s.contractor_name || '—' });

            const stops = s.stops || [];
            const currencySymbol = CURRENCY_SYMBOLS[s.currency || 'EUR'] || s.currency || '€';

            return (
              <div
                key={s.id}
                className="border border-slate-200 rounded-xl p-4 bg-slate-50/40 space-y-3"
              >
                <div className="flex items-start gap-3">
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 tabular-nums
                    ${isUs ? 'bg-brand-100 text-brand-700' : 'bg-violet-100 text-violet-700'}`}>
                    {s.position}
                  </div>

                  <div className="min-w-0 flex-1 space-y-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold
                        ${isUs ? 'bg-brand-50 text-brand-700 border border-brand-200' : 'bg-violet-50 text-violet-700 border border-violet-200'}`}>
                        {isUs ? (
                          <Truck className="w-3 h-3" strokeWidth={2.2} />
                        ) : (
                          <Users className="w-3 h-3" strokeWidth={2.2} />
                        )}
                        {executorLabel}
                      </span>

                      {(s.date_from || s.date_to) && (
                        <span className="text-xs text-slate-500 tabular-nums">
                          {s.date_from && formatDate(s.date_from, locale)}
                          {s.date_from && s.date_to && ' → '}
                          {s.date_to && formatDate(s.date_to, locale)}
                        </span>
                      )}

                      {!isUs && s.price != null && s.price > 0 && (
                        <span className="ml-auto inline-flex items-center gap-1 text-sm font-bold text-red-600 bg-red-50 border border-red-200 px-2.5 py-0.5 rounded-full tabular-nums">
                          <Coins className="w-3.5 h-3.5" strokeWidth={2.2} />
                          {s.price} {currencySymbol}
                        </span>
                      )}
                    </div>

                    <div className="space-y-2">
                      {(s.from_city || s.from_country || s.from_company) && (
                        <div className="flex items-start gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-green-600 mt-1 shrink-0" strokeWidth={2.2} />
                          <div className="text-sm text-slate-700 break-words">
                            {fmtPlace(s.from_company, s.from_city, s.from_country, s.from_address)}
                          </div>
                        </div>
                      )}

                      {stops.length > 0 && (
                        <div className="pl-5 space-y-1.5">
                          {stops.map((stop, idx) => (
                            <div
                              key={idx}
                              className="flex items-start gap-2 text-xs bg-white rounded-lg border border-amber-200 p-2"
                            >
                              <span className={`shrink-0 text-[10px] uppercase tracking-wide font-semibold px-1.5 py-0.5 rounded border ${STOP_TYPE_BADGES[stop.type] || STOP_TYPE_BADGES.reload}`}>
                                {STOP_TYPE_LABELS[stop.type] ? t(STOP_TYPE_LABELS[stop.type]) : stop.type}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="text-slate-700 break-words font-medium">
                                  {fmtPlace(stop.company, stop.city, stop.country, stop.address)}
                                </div>
                                {stop.date && (
                                  <div className="text-[10px] text-slate-400 mt-0.5 inline-flex items-center gap-1 tabular-nums">
                                    <Calendar className="w-2.5 h-2.5" strokeWidth={2} />
                                    {formatDate(stop.date, locale)}
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {(s.to_city || s.to_country || s.to_company) && (
                        <div className="flex items-start gap-1.5">
                          <Flag className="w-3.5 h-3.5 text-red-600 mt-1 shrink-0" strokeWidth={2.2} />
                          <div className="text-sm text-slate-700 break-words">
                            {fmtPlace(s.to_company, s.to_city, s.to_country, s.to_address)}
                          </div>
                        </div>
                      )}
                    </div>

                    {s.cargoLinks.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap pt-2 border-t border-slate-200/60">
                        <Package className="w-3 h-3 text-slate-400 shrink-0" strokeWidth={2} />
                        {s.cargoLinks.map((cl) => (
                          <span
                            key={cl.cargo_id}
                            className="inline-flex items-center gap-1 text-[11px] bg-white border border-slate-200 rounded-full px-2 py-0.5"
                          >
                            <span className="font-bold text-brand-600 tabular-nums">#{cl.position}</span>
                            <span className="text-slate-600 truncate max-w-[140px]">{cl.label}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    {s.notes && (
                      <div className="flex items-start gap-1.5 text-xs text-slate-500 bg-white rounded-lg p-2 border border-slate-100 break-words">
                        <StickyNote className="w-3 h-3 mt-0.5 shrink-0" strokeWidth={2} />
                        <span>{s.notes}</span>
                      </div>
                    )}

                    {/* Кнопки */}
                    <div className="flex items-center gap-1.5 flex-wrap pt-2 border-t border-slate-200/60">
                      {!isUs && s.contractor_id && (
                        <SegmentDocxButton
                          tripId={tripId}
                          segmentId={s.id}
                          contractorName={s.contractor_name || 'contractor'}
                          segmentPosition={s.position}
                        />
                      )}
                      {isUs && (
                        <>
                          <SendSegmentTaskButton
                            tripId={tripId}
                            segmentId={s.id}
                            disabled={!s.driver_id}
                            disabledHint={t('seg.needDriver')}
                          />
                          <SegmentDriverDocxButton
                            tripId={tripId}
                            segmentId={s.id}
                            driverName={s.driver_name || 'driver'}
                            segmentPosition={s.position}
                          />
                        </>
                      )}
                      {!readOnly && (
<>
<button
                        type="button"
                        onClick={() => handleEdit(s.id)}
                        disabled={isPending}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600
                                   hover:bg-white text-xs font-medium transition-all active:scale-[0.97] disabled:opacity-50 ml-auto"
                        title={t('trip.change')}
                      >
                        <Pencil className="w-3 h-3" strokeWidth={2.2} />
                        {t('trip.change')}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(s.id, s.position)}
                        disabled={isDeletingId === s.id || isPending}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-red-50 text-red-600 border border-red-200
                                   hover:bg-red-100 text-xs font-medium transition-all active:scale-[0.97] disabled:opacity-50"
                        title={t('trip.delete')}
                      >
                        {isDeletingId === s.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Trash2 className="w-3 h-3" strokeWidth={2.2} />
                        )}
                        {t('trip.delete')}
                      </button>
</>
)}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {isFormOpen && (
        <SegmentForm
          key={editingId || 'new'}
          tripId={tripId}
          segmentId={editingId || undefined}
          initialData={editingInitialData}
          initialCargoIds={editingSegment?.cargoLinks.map((cl) => cl.cargo_id) || []}
          contractors={contractors}
          trucks={trucks}
          trailers={trailers}
          drivers={drivers}
          loadingLocations={loadingLocations}
          unloadingLocations={unloadingLocations}
          customsLocations={customsLocations}
          cargoList={cargoList}
          onClose={handleClose}
          onSaved={() => {
            handleClose();
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
