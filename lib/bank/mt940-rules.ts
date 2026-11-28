// Выписка MT940 (SWIFT) → операции. Формат выгружают почти все польские банки
// (mBank, ING, Santander, Pekao, Millennium, PKO, Alior…); поле :86: — по
// стандарту ZBP: подполя ~00 (вид операции), ~20–~25 (назначение), ~27–~28 и
// ~32–~33 (контрагент), ~30+~31 или ~38 (его счёт). Разделитель подполей у
// банков разный («~», «^», «<»…) — берём символ после трёхзначного кода.
// Чистые правила: на вход — текст файла (уже раскодированный, см. decodeMt940).

import { compactAccount, type ParsedStatement } from './pko-rules';

export type Mt940Error = 'notMt940' | 'noAccount' | 'empty' | 'balance';

/** Текст файла: UTF-8, а если в нём битые символы — Windows-1250 (так отдают польские банки). */
export function decodeMt940(bytes: Uint8Array): string {
  const utf = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return utf.includes('\uFFFD') ? new TextDecoder('windows-1250').decode(bytes) : utf;
}

export const looksLikeMt940 = (text: string) => /(^|\n)\s*:20:/.test(text) && /(^|\n)\s*:61:/.test(text);

type Tag = { tag: string; value: string };

/** «:61:…» + строки продолжения → список тегов по порядку. */
function tags(text: string): Tag[] {
  const out: Tag[] = [];
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    const m = line.match(/^:(\d{2}[A-Z]?):(.*)$/);
    if (m) out.push({ tag: m[1], value: m[2] });
    else if (out.length && line && !/^-\}?$|^\{[0-9]:/.test(line)) out[out.length - 1].value += '\n' + line;
  }
  return out;
}

const yymmdd = (s: string) => `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 6)}`;
const swiftMoney = (s: string) => Number(s.replace(',', '.'));

/** :60F:/:62F: «C201101PLN1234,56» → дата, валюта, остаток со знаком. */
function balance(v: string): { date: string; currency: string; amount: number } | null {
  const m = v.replace(/\s/g, '').match(/^([CD])(\d{6})([A-Z]{3})([\d,]+)/);
  if (!m) return null;
  return { date: yymmdd(m[2]), currency: m[3], amount: (m[1] === 'D' ? -1 : 1) * swiftMoney(m[4]) };
}

/** :61: «2011011101C1000,00NTRFNONREF//1234» → даты, сумма со знаком, код, ссылки. */
export function parseLine61(v: string) {
  const first = v.split('\n')[0];
  const m = first.match(/^(\d{6})(\d{4})?(R?[CD])([A-Z])?([\d,]+)N?([A-Z0-9]{3})?([^/]*)(?:\/\/(.*))?$/);
  if (!m) return null;
  const valueDate = yymmdd(m[1]);
  let bookingDate = valueDate;
  if (m[2]) {
    // Год у даты проводки не пишут: декабрь/январь на стыке лет.
    let y = Number(valueDate.slice(0, 4));
    const mm = Number(m[2].slice(0, 2));
    const vm = Number(valueDate.slice(5, 7));
    if (vm === 12 && mm === 1) y += 1;
    if (vm === 1 && mm === 12) y -= 1;
    bookingDate = `${y}-${m[2].slice(0, 2)}-${m[2].slice(2, 4)}`;
  }
  const dc = m[3];
  // RC/RD — сторно: деньги идут в обратную сторону от буквы.
  const sign = dc === 'D' || dc === 'RC' ? -1 : 1;
  return {
    valueDate,
    bookingDate,
    amount: sign * swiftMoney(m[5]),
    code: m[6] ?? '',
    customerRef: (m[7] ?? '').trim(),
    bankRef: (m[8] ?? '').trim(),
  };
}

/** :86: по ZBP → подполя. Без подполей — весь текст в назначение. */
export function parseLine86(v: string): Record<string, string> {
  const flat = v.replace(/\n/g, '');
  const m = flat.match(/^(\d{3})?([~^<>?@#|*])(\d{2})/);
  if (!m) return { '20': flat.trim() };
  const sep = m[2];
  const out: Record<string, string> = {};
  if (m[1]) out.code = m[1];
  for (const part of flat.slice(m[1]?.length ?? 0).split(sep)) {
    const k = part.slice(0, 2);
    if (!/^\d{2}$/.test(k)) continue;
    out[k] = (out[k] ?? '') + part.slice(2);
  }
  return out;
}

const join = (f: Record<string, string>, keys: string[]) =>
  keys.map((k) => f[k] ?? '').join('').replace(/\s+/g, ' ').trim() || null;

/** Счёт контрагента: IBAN из ~38, иначе номер банка ~30 + счёт ~31. */
function counterpartyAccount(f: Record<string, string>): string | null {
  const iban = (f['38'] ?? '').replace(/\s/g, '');
  if (iban.length >= 15) return compactAccount(iban);
  const local = `${f['30'] ?? ''}${f['31'] ?? ''}`.replace(/\s/g, '');
  if (/^\d{26}$/.test(local)) return local;
  if (/^\d{8}$/.test(f['30'] ?? '') && /^\d{16,18}$/.test(f['31'] ?? '')) return local;
  return local.length >= 10 ? local : null;
}

/** Своп кода SWIFT в понятный вид, если ~00 нет: комиссии и снятия так распознаёт classifyTx. */
const SWIFT_TYPE: Record<string, string> = {
  CHG: 'OPŁATA', COM: 'PROWIZJA', INT: 'ODSETKI', CHK: 'CZEK', CMI: '', TRF: 'PRZELEW', MSC: '',
};

function account25(v: string): string | null {
  const s = v.replace(/\s/g, '').replace(/^\//, '');
  const iban = s.match(/PL\d{26}/)?.[0];
  if (iban) return iban.slice(2);
  const d = s.match(/\d{26}/)?.[0];
  return d ?? null;
}

/**
 * Файл MT940 → выписки по счетам. В одном файле бывает много дневных выписок
 * (:20: … :62F:) и даже несколько счетов: дни одного счёта сливаются в одну
 * выписку за период, разные счета — отдельные выписки.
 */
export function parseMt940(text: string): { ok: true; statements: ParsedStatement[] } | { ok: false; error: Mt940Error } {
  if (!looksLikeMt940(text)) return { ok: false, error: 'notMt940' };
  const byAccount = new Map<string, ParsedStatement & { _sum: number; _opening: number | null }>();

  let acct: string | null = null;
  let number: string | null = null;
  let pending: { line: NonNullable<ReturnType<typeof parseLine61>>; details: Record<string, string> } | null = null;
  let st: (ParsedStatement & { _sum: number; _opening: number | null }) | null = null;

  const flush = () => {
    if (!pending || !st) return;
    const { line, details } = pending;
    const swift = SWIFT_TYPE[line.code.slice(-3)] ?? '';
    const type = (join(details, ['00']) ?? '').replace(/^[A-Z]{2}\d{2}\s*/, '') || swift || line.code;
    const title = join(details, ['20', '21', '22', '23', '24', '25', '26']);
    const counterparty = join(details, ['32', '33', '27', '28']);
    const seq = st.transactions.length + 1;
    st.transactions.push({
      seq,
      bookingDate: line.bookingDate,
      valueDate: line.valueDate,
      operationId: line.bankRef || (line.customerRef && line.customerRef !== 'NONREF' ? line.customerRef : '') || `${line.bookingDate}-${seq}`,
      type: type.toUpperCase(),
      amount: line.amount,
      balance: null,
      description: [type, counterparty, title].filter(Boolean).join(' · '),
      counterparty,
      counterpartyAccount: counterpartyAccount(details),
      title,
    });
    st._sum += line.amount;
    pending = null;
  };

  for (const { tag, value } of tags(text)) {
    switch (tag) {
      case '20':
        flush();
        acct = null;
        number = null;
        break;
      case '25': {
        flush();
        acct = account25(value);
        if (!acct) return { ok: false, error: 'noAccount' };
        break;
      }
      case '28C':
      case '28':
        number = value.trim() || null;
        break;
      case '60F':
      case '60M': {
        flush();
        const b = balance(value);
        if (!acct) return { ok: false, error: 'noAccount' };
        st = byAccount.get(acct) ?? null;
        if (!st) {
          st = {
            account: acct,
            currency: b?.currency ?? 'PLN',
            periodFrom: b?.date ?? '',
            periodTo: b?.date ?? '',
            number,
            openingBalance: b?.amount ?? null,
            closingBalance: null,
            transactions: [],
            _sum: 0,
            _opening: b?.amount ?? null,
          };
          byAccount.set(acct, st);
        }
        break;
      }
      case '61': {
        flush();
        const line = parseLine61(value);
        if (line && st) pending = { line, details: {} };
        break;
      }
      case '86':
        if (pending) pending.details = parseLine86(value);
        break;
      case '62F':
      case '62M': {
        flush();
        const b = balance(value);
        if (st && b) {
          st.closingBalance = b.amount;
          if (b.date > st.periodTo) st.periodTo = b.date;
        }
        break;
      }
      default:
        break;
    }
  }
  flush();

  const statements: ParsedStatement[] = [];
  for (const s of byAccount.values()) {
    if (!s.transactions.length) continue;
    for (const t of s.transactions) {
      if (!s.periodFrom || t.bookingDate < s.periodFrom) s.periodFrom = t.bookingDate;
      if (t.bookingDate > s.periodTo) s.periodTo = t.bookingDate;
    }
    // Остатки сходятся с операциями — иначе файл прочитан не целиком.
    if (s._opening != null && s.closingBalance != null && Math.round((s._opening + s._sum - s.closingBalance) * 100) !== 0) {
      return { ok: false, error: 'balance' };
    }
    const { _sum, _opening, ...clean } = s;
    void _sum;
    void _opening;
    statements.push(clean);
  }
  if (!statements.length) return { ok: false, error: 'empty' };
  return { ok: true, statements };
}
