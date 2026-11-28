import { describe, it, expect } from 'vitest';
import { auditCutoff, driverPurgeCutoff, maskAuditChanges, shouldPurgeDriver, AUDIT_MASK } from '../retention-rules';

describe('сроки хранения (RODO)', () => {
  it('документы уволенного водителя — через 12 месяцев, один раз', () => {
    expect(driverPurgeCutoff('2026-11-28')).toBe('2025-11-28');
    expect(shouldPurgeDriver({ dismissed_at: '2025-11-27', personal_data_purged_at: null }, '2026-11-28')).toBe(true);
    expect(shouldPurgeDriver({ dismissed_at: '2025-11-28', personal_data_purged_at: null }, '2026-11-28')).toBe(false);
    expect(shouldPurgeDriver({ dismissed_at: '2024-01-01', personal_data_purged_at: '2025-01-02T00:00:00Z' }, '2026-11-28')).toBe(false);
    expect(shouldPurgeDriver({ dismissed_at: null, personal_data_purged_at: null }, '2026-11-28')).toBe(false);
  });

  it('журнал — 3 года; конец месяца не ломает дату', () => {
    expect(auditCutoff('2026-11-28')).toBe('2023-11-28');
    expect(auditCutoff('2026-02-28')).toBe('2023-02-28');
  });

  it('журнал не хранит номера документов, только факт изменения', () => {
    const m = maskAuditChanges({
      passport_number: { before: 'AB123', after: 'CD456' },
      date_of_birth: { before: null, after: '1990-01-01' },
      phone_pl: { before: '1', after: '2' },
    })!;
    expect(m.passport_number).toEqual({ before: AUDIT_MASK, after: AUDIT_MASK });
    expect(m.date_of_birth).toEqual({ before: null, after: AUDIT_MASK });
    expect(m.phone_pl).toEqual({ before: '1', after: '2' });
    expect(maskAuditChanges(undefined)).toBeNull();
  });
});
