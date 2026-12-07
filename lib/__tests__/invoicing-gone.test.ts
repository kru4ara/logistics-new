import { describe, it, expect } from 'vitest';
import { InvoicingError, INVOICE_GONE, KSEF_LOCKED, isInvoiceGone } from '../invoicing/types';

describe('фактура удалена в сервисе', () => {
  it('распознаётся по коду и по 404, но не по другим ошибкам', () => {
    expect(isInvoiceGone(new InvoicingError(INVOICE_GONE, 404))).toBe(true);
    const e404 = Object.assign(new Error('Not Found'), { status: 404 });
    expect(isInvoiceGone(e404)).toBe(true);
    expect(isInvoiceGone(new InvoicingError(KSEF_LOCKED, 409))).toBe(false);
    expect(isInvoiceGone(new InvoicingError('HTTP 500', 500))).toBe(false);
    expect(isInvoiceGone('x')).toBe(false);
  });
});
