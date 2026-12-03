import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { buildCarrierOrder, type CarrierOrderData } from '../docx/carrier-order';
import { companyFromRow } from '../company-rules';

const company = companyFromRow({
  name: 'TEST SP. Z O.O.', short_name: 'TEST', address: 'ul. Testowa 1, 00-001 Warszawa', city: 'Warszawa',
  nip: '1234567890', regon: '1', eori: 'PL1', bank: 'Bank', account_eur: 'PL00', account_pln: 'PL01',
  email: 'biuro@test.pl', terms: [], telegram_bot: null, legacy_login_domain: null,
});

const base: CarrierOrderData = {
  number: '6941-1',
  issuedAt: new Date('2026-12-03T10:00:00Z'),
  company,
  contact: { name: 'Jan Kowalski', phone: '+48 600 100 200', email: 'jan@test.pl' },
  carrier: { name: 'Kamex', fullName: 'FUPH KAMEX', country: 'Poland', address: 'Siedlce', taxId: 'PL821', contactPerson: 'Kamil', phone: '+48 1', email: 'k@k.pl' },
  vehicle: { truck: 'W5KAMEX / WS9290G', driver: null, bodyType: 'standard', temperature: null, height: null },
  points: [
    { kind: 'loading', date: '2026-12-03', company: 'TIESSE SPA', country: 'Italy', city: 'Coccaglio', postalCode: '25030', address: 'Via Marco Polo 3', gps: { lat: 45.5435, lng: 10.0389 } },
    { kind: 'customs', date: '2026-12-04', company: 'Border Trans', country: 'Italy', city: 'Udine', postalCode: '33100', address: null },
    { kind: 'unloading', date: '2026-12-10', company: 'TLC Brest', country: 'Belarus', city: 'Brest', postalCode: '225038', address: null },
  ],
  cargo: [
    { position: 1, label: 'kawa', type: 'palety', pallets: 20, weight: 12000 },
    { position: 2, label: 'herbata', type: 'palety', pallets: 13, weight: 8000 },
  ],
  freight: { amount: 5000, currency: 'EUR' },
  paymentDays: 30,
  documents: 'originals',
  notes: 'Pasy 12 szt.',
  terms: ['1) Warunek testowy.'],
  stamp: null,
  logo: null,
};

async function text(d: CarrierOrderData) {
  const zip = await JSZip.loadAsync(await buildCarrierOrder(d));
  const xml = await zip.file('word/document.xml')!.async('string');
  const footer = Object.keys(zip.files).filter((f) => f.startsWith('word/footer'));
  const footerXml = footer.length ? await zip.file(footer[0])!.async('string') : '';
  const strip = (s: string) => s.replace(/<[^>]+>/g, '');
  return { body: strip(xml), footer: strip(footerXml) };
}

describe('zlecenie transportowe', () => {
  it('стороны, контакт, маршрут, груз с итогом, фрахт, подписи', async () => {
    const { body, footer } = await text(base);
    for (const s of [
      'ZLECENIE TRANSPORTOWE', 'nr 6941-1', 'ZLECENIODAWCA', 'PRZEWOŹNIK', 'Jan Kowalski', 'FUPH KAMEX',
      'W5KAMEX / WS9290G', 'Plandeka (standard)', 'Załadunek', 'Odprawa celna', 'Rozładunek', '03.12.2026',
      'kawa', 'Razem', '33', '5000 EUR', 'Stawka VAT', '0%', '30 dni', 'oryginały CMR', 'nr zlecenia 6941-1', 'Adres do korespondencji',
      'Pasy 12 szt.', '1) Warunek testowy.', 'GPS: 45.543500, 10.038900', 'AKCEPTACJA ZLECENIA',
    ]) expect(body).toContain(s);
    expect(footer).toContain('Zlecenie nr 6941-1');
  });

  it('пустые поля машины — просьба указать при подтверждении; сканы — без адреса для почты', async () => {
    const { body } = await text({ ...base, documents: 'scans', cargo: [base.cargo[0]], notes: null });
    expect(body).toContain('podać przy potwierdzeniu');
    expect(body).toContain('skany CMR');
    expect(body).not.toContain('Adres do korespondencji');
    expect(body).not.toContain('Razem');
    expect(body).not.toContain('UWAGI');
  });
});
