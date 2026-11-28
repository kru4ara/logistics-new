// Сроки хранения персональных данных (RODO, ст. 5 ust. 1 lit. e) — чистые правила без Supabase.

/** Через сколько месяцев после увольнения стираются документы водителя. */
export const DRIVER_ID_RETENTION_MONTHS = 12;
/** Сколько лет хранится журнал действий. */
export const AUDIT_RETENTION_YEARS = 3;

/** Поля водителя, которые стираются после срока хранения. Имя, телефоны, рейсы и выплаты остаются. */
export const DRIVER_PURGE_FIELDS = [
  'passport_series', 'passport_number', 'passport_issued_date', 'passport_issued_by',
  'license_number', 'tachograph_card_number',
  'date_of_birth', 'address',
] as const;

/** Номера документов и личные данные — в журнале пишем только факт изменения. */
export const AUDIT_MASKED_FIELDS: ReadonlySet<string> = new Set([
  'passport_series', 'passport_number', 'passport_issued_by',
  'license_number', 'tachograph_card_number',
  'date_of_birth', 'address',
]);
export const AUDIT_MASK = '•••';

type Change = { before: unknown; after: unknown };

export function maskAuditChanges(changes: Record<string, Change> | undefined | null): Record<string, Change> | null {
  if (!changes) return null;
  const out: Record<string, Change> = {};
  for (const [k, v] of Object.entries(changes)) {
    out[k] = AUDIT_MASKED_FIELDS.has(k)
      ? { before: v.before == null || v.before === '' ? v.before : AUDIT_MASK, after: v.after == null || v.after === '' ? v.after : AUDIT_MASK }
      : v;
  }
  return out;
}

/** 'YYYY-MM-DD' минус n месяцев (UTC). */
export function monthsBefore(isoDay: string, months: number): string {
  const d = new Date(`${isoDay.slice(0, 10)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

/** Уволенные раньше этой даты и ещё не очищенные — к очистке. */
export function driverPurgeCutoff(today: string): string {
  return monthsBefore(today, DRIVER_ID_RETENTION_MONTHS);
}

export function shouldPurgeDriver(
  d: { dismissed_at: string | null; personal_data_purged_at: string | null },
  today: string,
): boolean {
  return Boolean(d.dismissed_at) && !d.personal_data_purged_at && String(d.dismissed_at).slice(0, 10) < driverPurgeCutoff(today);
}

/** Записи журнала старше этой даты удаляются. */
export function auditCutoff(today: string): string {
  return monthsBefore(today, AUDIT_RETENTION_YEARS * 12);
}

export const isDismissed = (d: { dismissed_at?: string | null }) => Boolean(d.dismissed_at);
