import { describe, it, expect } from 'vitest';
import { decodeMt940, parseLine61, parseLine86, parseMt940 } from '../bank/mt940-rules';
import { classifyTx } from '../bank/match-rules';

// Вымышленная выписка в формате ZBP (как у mBank / ING): два дня, один счёт.
const ZBP = [
  ':20:MT940',
  ':25:/PL61109010140000071219812874',
  ':28C:212/1',
  ':60F:C261126PLN10000,00',
  ':61:2611261126C4090,00N051NONREF//CEN2611260001',
  ':86:051~00VE02PRZELEW PRZYCHODZĄCY~20FV 45/11/2026~21zlecenie 15E~3010901014~310000071219812999~32POLBALT SP. Z O.O.~33UL. PORTOWA 1~38PL37109010140000071219812999',
  ':61:2611261126D1,50NCHGNONREF//CHG1',
  ':86:099~00OPŁATA ZA PRZELEW',
  ':62F:C261126PLN14088,50',
  '-',
  ':20:MT940',
  ':25:/PL61109010140000071219812874',
  ':28C:213/1',
  ':60F:C261127PLN14088,50',
  ':61:2611271127D2850,00N020NONREF//ZEN2611270007',
  ':86:020~00VE01PRZELEW WYCHODZĄCY~20FV 5/09/2026~32TIRSERWIS24H BARTŁOMIEJ~33BORYSIUK~38PL21114020040000310211111111',
  ':62F:C261127PLN11238,50',
  '-',
].join('\r\n');

describe('MT940: разбор', () => {
  it('дни одного счёта — одна выписка за период, остатки сходятся', () => {
    const r = parseMt940(ZBP);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.statements).toHaveLength(1);
    const s = r.statements[0];
    expect(s).toMatchObject({
      account: '61109010140000071219812874',
      currency: 'PLN',
      periodFrom: '2026-11-26',
      periodTo: '2026-11-27',
      openingBalance: 10000,
      closingBalance: 11238.5,
    });
    expect(s.transactions).toHaveLength(3);
    const [inc, fee, out] = s.transactions;
    expect(inc).toMatchObject({
      seq: 1, bookingDate: '2026-11-26', amount: 4090, operationId: 'CEN2611260001',
      type: 'PRZELEW PRZYCHODZĄCY', counterparty: 'POLBALT SP. Z O.O.UL. PORTOWA 1',
      counterpartyAccount: '37109010140000071219812999', title: 'FV 45/11/2026zlecenie 15E',
    });
    expect(fee).toMatchObject({ amount: -1.5, type: 'OPŁATA ZA PRZELEW' });
    expect(out).toMatchObject({ amount: -2850, counterpartyAccount: '21114020040000310211111111' });
  });

  it('операции распознаются общими правилами (клиент, комиссия, поставщик)', () => {
    const r = parseMt940(ZBP);
    if (!r.ok) throw new Error('parse');
    const kinds = r.statements[0].transactions.map((t) => classifyTx(t, []));
    expect(kinds).toEqual(['client', 'fee', 'supplier']);
  });

  it('другой разделитель подполей («^», как у части банков) и без кода операции', () => {
    expect(parseLine86('020^00PRZELEW^20FAKTURA 1/2026^32ORLEN S.A.')).toMatchObject({ code: '020', '00': 'PRZELEW', '20': 'FAKTURA 1/2026', '32': 'ORLEN S.A.' });
    expect(parseLine86('Wpłata gotówkowa')).toEqual({ '20': 'Wpłata gotówkowa' });
    expect(parseLine86('020~20FAKTURA\n~211/2026')['21']).toBe('1/2026');
  });

  it(':61: — сторно, дата проводки на стыке лет, без даты проводки', () => {
    expect(parseLine61('2612310102RC100,00NTRFNONREF')).toMatchObject({ valueDate: '2026-12-31', bookingDate: '2027-01-02', amount: -100 });
    expect(parseLine61('261126D10,00NMSCNONREF')).toMatchObject({ bookingDate: '2026-11-26', amount: -10, code: 'MSC' });
  });

  it('несколько счетов в файле — отдельные выписки; без :20:/:61: — не MT940', () => {
    const two = ZBP + '\r\n' + ZBP.replace(/PL61109010140000071219812874/g, 'PL10105000997603123456789123');
    const r = parseMt940(two);
    expect(r.ok && r.statements.map((s) => s.account)).toEqual(['61109010140000071219812874', '10105000997603123456789123']);
    expect(parseMt940('just text')).toEqual({ ok: false, error: 'notMt940' });
  });

  it('остатки не сходятся — ошибка, а не тихая потеря операций', () => {
    expect(parseMt940(ZBP.replace(':62F:C261127PLN11238,50', ':62F:C261127PLN11000,00'))).toEqual({ ok: false, error: 'balance' });
  });

  it('кодировка: Windows-1250 раскодируется, UTF-8 остаётся как есть', () => {
    expect(decodeMt940(Uint8Array.from([0x50, 0x52, 0x5a, 0x45, 0x4c, 0x45, 0x57, 0x20, 0xb9, 0xea]))).toBe('PRZELEW ąę');
    expect(decodeMt940(new TextEncoder().encode('OPŁATA'))).toBe('OPŁATA');
  });
});
