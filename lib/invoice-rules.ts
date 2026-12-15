// Чистые правила фактуры (без сети и Supabase — покрыты тестами): общие для всех
// сервисов фактур (НДС, проверки, реквизиты) и JSON для Fakturownia.
import type { KsefState } from './invoicing/types';

export const EU_COUNTRIES = [
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE',
  'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
] as const;

/** Ставки позиции, которые принимает Fakturownia (и KSeF). */
export const TAX_RATES = ['23', '8', '5', '0', 'np', 'zw'] as const;
export type TaxRate = (typeof TAX_RATES)[number];

/** Вид «не подлежит»: услуга вне ЕС (P_13_8) или в ЕС по art. 100 ust. 1 pkt 4 (P_13_9). */
export type NpKind = 'export_service' | 'export_service_eu';

export type VatTreatment = { tax: TaxRate; npKind: NpKind | null; reverseCharge: boolean };

/** Код страны: 'pl', ' Pl ' → 'PL'; не две латинские буквы → null. */
export function normalizeCountry(v: string | null | undefined): string | null {
  const s = (v ?? '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(s) ? s : null;
}

/** Номер плательщика: без пробелов и дефисов; польский NIP — без префикса PL. */
export function normalizeTaxId(v: string | null | undefined, country: string | null): string | null {
  const s = (v ?? '').replace(/[\s-]/g, '').toUpperCase();
  if (!s) return null;
  if (country === 'PL' && /^PL\d{10}$/.test(s)) return s.slice(2);
  // VAT UE пишется с префиксом страны (у Греции — EL); без префикса — добавляем.
  if (country && country !== 'PL' && (EU_COUNTRIES as readonly string[]).includes(country) && /^\d/.test(s)) {
    return (country === 'GR' ? 'EL' : country) + s;
  }
  return s;
}

/** Контрольная сумма польского NIP. */
export function isValidNip(nip: string): boolean {
  if (!/^\d{10}$/.test(nip)) return false;
  const w = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  const sum = w.reduce((acc, k, i) => acc + k * Number(nip[i]), 0);
  return sum % 11 === Number(nip[9]);
}

/**
 * Предложение НДС по стране покупателя — только значение по умолчанию в форме,
 * офис может поменять. Транспортная услуга B2B облагается по месту покупателя
 * (art. 28b): польский покупатель — 23 %, покупатель из ЕС — «np» с пометкой
 * «odwrotne obciążenie», вне ЕС — «np.» без уточнения основания.
 */
export function suggestVat(country: string | null): VatTreatment {
  if (!country || country === 'PL') return { tax: '23', npKind: null, reverseCharge: false };
  if ((EU_COUNTRIES as readonly string[]).includes(country)) {
    return { tax: 'np', npKind: 'export_service_eu', reverseCharge: true };
  }
  // Вне ЕС — «np.» без уточнения основания (так выставляли и раньше, KSeF принимает).
  return { tax: 'np', npKind: null, reverseCharge: false };
}

/** Язык фактуры: польскому покупателю — польский, остальным — польско-английская. */
export const suggestLang = (country: string | null) => (!country || country === 'PL' ? 'pl' : 'pl/en');

export type InvoiceInput = {
  tripId: string;
  issueDate: string;
  sellDate: string;
  paymentDays: number;
  currency: string;
  netAmount: number;
  tax: TaxRate;
  npKind: NpKind | null;
  reverseCharge: boolean;
  positionName: string;
  lang: string;
  note: string | null;
  buyer: {
    name: string;
    taxId: string | null;
    street: string | null;
    postCode: string | null;
    city: string | null;
    country: string | null;
    email: string | null;
  };
};

export type InvoiceError =
  | 'buyerName'
  | 'buyerTaxId'
  | 'buyerNip'
  | 'buyerAddress'
  | 'amount'
  | 'dates'
  | 'positionName'
  | 'tax';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Проверка перед отправкой: код ошибки (текст подбирает страница) или null. */
export function validateInvoice(i: InvoiceInput): InvoiceError | null {
  if (!i.buyer.name.trim()) return 'buyerName';
  // KSeF: у покупателя-фирмы номер обязателен.
  if (!i.buyer.taxId) return 'buyerTaxId';
  if ((i.buyer.country ?? 'PL') === 'PL' && !isValidNip(i.buyer.taxId)) return 'buyerNip';
  if (!i.buyer.street || !i.buyer.city || !i.buyer.country) return 'buyerAddress';
  if (!(i.netAmount > 0) || !Number.isFinite(i.netAmount)) return 'amount';
  if (!ISO_DATE.test(i.issueDate) || !ISO_DATE.test(i.sellDate)) return 'dates';
  if (!Number.isInteger(i.paymentDays) || i.paymentDays < 0 || i.paymentDays > 365) return 'dates';
  const name = i.positionName.trim();
  if (!name || name.length > POSITION_MAX) return 'positionName';
  if (!(TAX_RATES as readonly string[]).includes(i.tax)) return 'tax';
  return null;
}

const DAY = 86_400_000;
export function addDaysIso(d: string, n: number): string {
  const t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) + n * DAY;
  return new Date(t).toISOString().slice(0, 10);
}

/** Вид номера покупателя для Fakturownia: польский NIP — пусто, ЕС — nip_ue, иначе other. */
export function taxNoKind(country: string | null, taxId: string): '' | 'nip_ue' | 'other' {
  if (!country || country === 'PL') return '';
  if ((EU_COUNTRIES as readonly string[]).includes(country) && /^[A-Z]{2}/.test(taxId)) return 'nip_ue';
  return 'other';
}

/** Банк продавца для фактуры: название и SWIFT/BIC (номер счёта передаётся отдельно). */
export type SellerBank = { name: string | null; swift: string | null };

/**
 * Поле «Банк» из настроек компании → название и SWIFT:
 * «PKO Bank Polski S.A. - SWIFT BPKOPLPWXXX», «PKO BP, SWIFT: BPKOPLPW», «PKO BP (BIC BPKOPLPW)».
 */
export function parseSellerBank(raw: string | null | undefined): SellerBank {
  const s = (raw ?? '').trim();
  if (!s) return { name: null, swift: null };
  const m = /(?:SWIFT|BIC)(?:\s*\/\s*(?:SWIFT|BIC))?\s*[:-]?\s*([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/i.exec(s);
  const swift = m ? m[1].toUpperCase() : null;
  const name = (m ? s.slice(0, m.index) : s).replace(/[\s,;\-–(]+$/, '').trim() || null;
  return { name, swift };
}

/** Строка реквизитов банка для примечания фактуры (сервисы фактур не печатают SWIFT сами). */
export function sellerBankNote(bank: SellerBank | null | undefined, account: string | null): string | null {
  if (!bank?.name && !bank?.swift) return null;
  return [
    bank.name ? `Bank: ${bank.name}` : null,
    bank.swift ? `SWIFT/BIC: ${bank.swift}` : null,
    account ? `IBAN: ${account}` : null,
  ].filter(Boolean).join(', ');
}

/** JSON фактуры для POST /invoices.json. Продавец — из настроек аккаунта Fakturownia. */
export function buildInvoicePayload(i: InvoiceInput, bankAccount: string | null, bank?: SellerBank | null) {
  const tax = i.tax === 'np' || i.tax === 'zw' ? i.tax : Number(i.tax);
  const net = Math.round(i.netAmount * 100) / 100;
  const position: Record<string, unknown> = {
    name: i.positionName.trim(),
    quantity: 1,
    quantity_unit: 'usł.',
    tax,
    price_net: net,
  };
  const invoice: Record<string, unknown> = {
    kind: 'vat',
    number: null,
    issue_date: i.issueDate,
    sell_date: i.sellDate,
    payment_to: addDaysIso(i.issueDate, i.paymentDays),
    payment_type: 'transfer',
    currency: i.currency,
    lang: i.lang,
    oid: i.tripId,
    oid_unique: 'yes',
    buyer_company: true,
    buyer_name: i.buyer.name.trim(),
    buyer_tax_no: i.buyer.taxId,
    buyer_tax_no_kind: taxNoKind(i.buyer.country, i.buyer.taxId ?? ''),
    buyer_street: i.buyer.street,
    buyer_post_code: i.buyer.postCode,
    buyer_city: i.buyer.city,
    buyer_country: i.buyer.country,
    reverse_charge: i.reverseCharge,
    positions: [position],
  };
  // Фактура в валюте: НДС в злотых по курсу NBP — считает сама Fakturownia.
  if (i.currency !== 'PLN') {
    invoice.exchange_currency = 'PLN';
    invoice.exchange_kind = 'nbp';
  }
  if (i.tax === 'np' && i.npKind) invoice.np_tax_kind = i.npKind;
  if (i.buyer.email) invoice.buyer_email = i.buyer.email;
  if (bankAccount) invoice.seller_bank_account = bankAccount;
  if (bank?.name) invoice.seller_bank = bank.name;
  const note = [i.reverseCharge ? 'Odwrotne obciążenie' : null, i.note?.trim() || null, sellerBankNote(bank, bankAccount)]
    .filter(Boolean)
    .join('\n');
  if (note) invoice.description = note.slice(0, 1000);
  return { invoice };
}

/** gov_status Fakturownia → наше состояние KSeF. */
export function fakturowniaKsefState(govStatus: string | null | undefined): KsefState {
  switch (govStatus) {
    case null:
    case undefined:
    case '':
      return 'none';
    case 'ok':
    case 'demo_ok':
      return 'ok';
    case 'processing':
    case 'demo_processing':
    case 'offline':
      return 'processing';
    case 'not_connected':
      return 'notConnected';
    case 'not_applicable':
      return 'notApplicable';
    default:
      return 'error';
  }
}

/** Ошибки KSeF из ответа Fakturownia — одной строкой (они бывают массивом или строкой). */
export function govErrors(v: unknown): string | null {
  if (!v) return null;
  if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean).join('; ') || null;
  return String(v);
}

export const POSITION_MAX = 512;

/**
 * Текст позиции в несколько строк — как в фактурах компании:
 *   Usługa transportowa
 *   Zlecenie klienta: 6877
 *   Załadunek: Trud village, Bulgaria
 *   Rozładunek: Brest, Belarus
 */
export function positionName(p: {
  requestNo: string | null;
  tripNumber: string | null;
  load: string | null;
  unload: string | null;
}): string {
  const lines = ['Usługa transportowa'];
  if (p.requestNo) lines.push(`Zlecenie klienta: ${p.requestNo}`);
  else if (p.tripNumber) lines.push(`Zlecenie nr ${p.tripNumber}`);
  if (p.load) lines.push(`Załadunek: ${p.load}`);
  if (p.unload) lines.push(`Rozładunek: ${p.unload}`);
  return lines.join('\n').slice(0, POSITION_MAX);
}

/** «Город, страна» из частей адреса; пустые части пропускаем. */
export const placeOf = (city: string | null | undefined, country: string | null | undefined) =>
  [city, country].map((x) => (x ?? '').trim()).filter(Boolean).join(', ') || null;

/**
 * «Dane pojazdu: РВ7970ТН / РВ6190ЕС --- WI042NM / WI652AX» — машины всех участков рейса
 * (свои — тягач / прицеп, у перевозчика — номер из заявки), без повторов.
 */
export function vehicleNote(
  segments: { truck: string | null; trailer: string | null; contractorTruck: string | null }[],
): string | null {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const s of segments) {
    const v = s.contractorTruck?.trim() || [s.truck, s.trailer].map((x) => x?.trim()).filter(Boolean).join(' / ');
    if (v && !seen.has(v)) {
      seen.add(v);
      parts.push(v);
    }
  }
  return parts.length ? `Dane pojazdu: ${parts.join(' --- ')}` : null;
}

export type ClientRequisites = {
  tax_id: string | null;
  street: string | null;
  post_code: string | null;
  city: string | null;
  country: string | null;
};

/** Реквизиты клиента из формы. Пустая страна — можно; не код из двух букв — ошибка. */
export function parseClientRequisites(get: (k: string) => string | null): ClientRequisites | 'badCountry' {
  const v = (k: string) => (get(k) ?? '').trim() || null;
  const countryRaw = v('country');
  const country = countryRaw ? normalizeCountry(countryRaw) : null;
  if (countryRaw && !country) return 'badCountry';
  return {
    tax_id: normalizeTaxId(v('tax_id'), country),
    street: v('street'),
    post_code: v('post_code'),
    city: v('city'),
    country,
  };
}
