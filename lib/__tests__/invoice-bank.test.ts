import { describe, it, expect } from 'vitest';
import { parseSellerBank, sellerBankNote, buildInvoicePayload, type InvoiceInput } from '../invoice-rules';
import { buildFakturowoParams } from '../invoicing/fakturowo-rules';

describe('реквизиты банка в фактуре', () => {
  it('разбор поля «Банк» из настроек', () => {
    expect(parseSellerBank('PKO Bank Polski S.A. - SWIFT BPKOPLPW')).toEqual({ name: 'PKO Bank Polski S.A.', swift: 'BPKOPLPW' });
    expect(parseSellerBank('PKO Bank Polski S.A., SWIFT: bpkoplpwxxx')).toEqual({ name: 'PKO Bank Polski S.A.', swift: 'BPKOPLPWXXX' });
    expect(parseSellerBank('PKO BP (BIC BPKOPLPWXXX)')).toEqual({ name: 'PKO BP', swift: 'BPKOPLPWXXX' });
    expect(parseSellerBank('mBank')).toEqual({ name: 'mBank', swift: null });
    expect(parseSellerBank('')).toEqual({ name: null, swift: null });
  });

  it('строка примечания', () => {
    expect(sellerBankNote({ name: 'PKO Bank Polski S.A.', swift: 'BPKOPLPWXXX' }, 'PL25 1020 3206 0000 8302 0215 5406'))
      .toBe('Bank: PKO Bank Polski S.A., SWIFT/BIC: BPKOPLPWXXX, IBAN: PL25 1020 3206 0000 8302 0215 5406');
    expect(sellerBankNote({ name: null, swift: null }, 'PL25')).toBeNull();
  });

  const input = {
    tripId: 't', issueDate: '2026-12-15', sellDate: '2026-12-15', paymentDays: 30, currency: 'EUR', lang: 'pl',
    tax: 'np', npKind: 'export_service', reverseCharge: false, netAmount: 3000, positionName: 'Usługa transportowa',
    note: 'Zlecenie 6941',
    buyer: { name: 'Klient', taxId: 'DE123', street: null, postCode: null, city: null, country: 'DE', email: null },
  } as unknown as InvoiceInput;
  const bank = { name: 'PKO Bank Polski S.A.', swift: 'BPKOPLPWXXX' };

  it('Fakturowo: банк и SWIFT в примечании, номер счёта — как раньше', () => {
    const p = buildFakturowoParams(input, '2027-01-14', 'PL25 1020', bank);
    expect(p.dokument_konto).toBe('PL25 1020');
    expect(p.dokument_uwagi).toBe('Zlecenie 6941\nBank: PKO Bank Polski S.A., SWIFT/BIC: BPKOPLPWXXX, IBAN: PL25 1020');
    expect(buildFakturowoParams(input, '2027-01-14', 'PL25 1020').dokument_uwagi).toBe('Zlecenie 6941');
  });

  it('Fakturownia: название банка в seller_bank и реквизиты в описании', () => {
    const { invoice } = buildInvoicePayload(input, 'PL25 1020', bank);
    expect(invoice.seller_bank).toBe('PKO Bank Polski S.A.');
    expect(String(invoice.description)).toContain('SWIFT/BIC: BPKOPLPWXXX');
  });
});
