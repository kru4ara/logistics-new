import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  ImageRun,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import { FONT, LINE, fmtDate } from './helpers';
import type { Company } from '../company-rules';

/**
 * Заявка перевозчику (Zlecenie transportowe) — сборка документа из готовых данных.
 * Без Supabase и сети: данные собирает роут, здесь только оформление (тест — на буфере).
 * Язык документа — польский (рынок перевозчика), см. AGENTS.md → i18n, п. 4.
 */

export type PointKind = 'loading' | 'unloading' | 'reload' | 'customs';

export type CarrierOrderData = {
  number: string;
  issuedAt: Date;
  company: Company;
  /** кто ведёт заказ с нашей стороны (менеджер заказа); нет — общий e-mail компании */
  contact: { name: string | null; phone: string | null; email: string | null } | null;
  carrier: {
    name: string;
    fullName: string | null;
    country: string | null;
    address: string | null;
    taxId: string | null;
    contactPerson: string | null;
    phone: string | null;
    email: string | null;
  };
  vehicle: {
    truck: string | null;
    driver: string | null;
    bodyType: string | null;
    temperature: string | null;
    height: string | null;
  };
  points: {
    kind: PointKind;
    date: string | null;
    company: string | null;
    country: string | null;
    city: string | null;
    postalCode: string | null;
    address: string | null;
    /** точные координаты (справочник или адрес до дома); нет — строка не печатается */
    gps?: { lat: number; lng: number } | null;
  }[];
  cargo: { position: number; label: string; type: string | null; pallets: number | null; weight: number | null }[];
  freight: { amount: number | null; currency: string };
  paymentDays: number;
  documents: 'originals' | 'scans';
  notes: string | null;
  terms: string[];
  stamp: { data: Buffer; width: number; height: number; type?: 'png' | 'jpg' } | null;
  /** логотип компании для шапки; нет — в шапке название компании */
  logo: { data: Buffer; width: number; height: number; type: 'png' | 'jpg' } | null;
};

// ── оформление ──────────────────────────────────────────────
// Строгий деловой стиль: чёрный текст, серые линии, без цветных плашек.
const INK = '111827';
const MUTED = '6B7280';
const LINE_C = '9CA3AF';
const HEAD_BG = 'F3F4F6';
const ACCENT = '111827';

const KIND: Record<PointKind, string> = {
  loading: 'Załadunek',
  reload: 'Doładunek',
  customs: 'Odprawa celna',
  unloading: 'Rozładunek',
};

const BODY: Record<string, string> = {
  standard: 'Plandeka (standard)',
  mega: 'Mega',
  chlodnia: 'Chłodnia',
};

const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const NO_BORDERS = { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE };
const GRID = {
  top: { style: BorderStyle.SINGLE, size: 6, color: LINE_C },
  bottom: { style: BorderStyle.SINGLE, size: 6, color: LINE_C },
  left: { style: BorderStyle.SINGLE, size: 6, color: LINE_C },
  right: { style: BorderStyle.SINGLE, size: 6, color: LINE_C },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' },
  insideVertical: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' },
};

type Run = { text: string; bold?: boolean; size?: number; color?: string; italics?: boolean };

function p(runs: Run | Run[] | string, o: { align?: (typeof AlignmentType)[keyof typeof AlignmentType]; after?: number; before?: number; keep?: boolean } = {}) {
  const list = typeof runs === 'string' ? [{ text: runs }] : Array.isArray(runs) ? runs : [runs];
  return new Paragraph({
    alignment: o.align,
    keepNext: o.keep,
    keepLines: o.keep,
    spacing: { line: LINE, before: o.before ?? 0, after: o.after ?? 30 },
    children: list.map(
      (r) => new TextRun({ text: r.text, bold: r.bold, italics: r.italics, size: r.size ?? 18, font: FONT, color: r.color ?? INK }),
    ),
  });
}

function cell(children: Paragraph[], o: { width?: number; fill?: string; pad?: number; vAlign?: typeof VerticalAlign.TOP | typeof VerticalAlign.CENTER } = {}) {
  const pad = o.pad ?? 100;
  return new TableCell({
    width: o.width ? { size: o.width, type: WidthType.PERCENTAGE } : undefined,
    verticalAlign: o.vAlign ?? VerticalAlign.TOP,
    shading: o.fill ? { type: ShadingType.CLEAR, color: 'auto', fill: o.fill } : undefined,
    margins: { top: pad - 20, bottom: pad - 20, left: pad, right: pad },
    children: children.length ? children : [p('')],
  });
}

/** Заголовок раздела: синяя плашка-текст. */
const section = (title: string) =>
  new Paragraph({
    keepNext: true,
    spacing: { line: LINE, before: 220, after: 80 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: INK, space: 2 } },
    children: [new TextRun({ text: title, bold: true, size: 18, font: FONT, color: INK, characterSpacing: 20 })],
  });

/** Строки «подпись: значение» только для заполненных значений. */
function lines(pairs: [string, string | null | undefined][]): Paragraph[] {
  return pairs
    .filter(([, v]) => v && String(v).trim())
    .map(([k, v]) => p(k ? [{ text: `${k} `, color: MUTED }, { text: String(v) }] : [{ text: String(v) }]));
}

const place = (pt: CarrierOrderData['points'][number]) =>
  [pt.postalCode, pt.city, pt.country].filter(Boolean).join(', ');

/** «GPS: 52.138000, 23.619400» — ссылкой на карту (в PDF/Word кликается). */
function gpsLine(g: { lat: number; lng: number }) {
  const coords = `${g.lat.toFixed(6)}, ${g.lng.toFixed(6)}`;
  return new Paragraph({
    spacing: { line: LINE, before: 20, after: 0 },
    children: [
      new TextRun({ text: 'GPS: ', bold: true, size: 17, font: FONT, color: INK }),
      new ExternalHyperlink({
        link: `https://www.google.com/maps?q=${g.lat.toFixed(6)},${g.lng.toFixed(6)}`,
        children: [new TextRun({ text: coords, size: 17, font: FONT, color: '1D4ED8', underline: {} })],
      }),
    ],
  });
}

const money = (n: number) => n.toLocaleString('pl-PL', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export async function buildCarrierOrder(d: CarrierOrderData): Promise<Buffer> {
  const C = d.company;
  const children: (Paragraph | Table)[] = [];

  // ── шапка: логотип (или название) | реквизиты ──
  const details = [
    C.address,
    [C.nip && `NIP ${C.nip}`, C.regon && `REGON ${C.regon}`].filter(Boolean).join('  ·  '),
    C.eori && `EORI ${C.eori}`,
    C.email,
  ].filter(Boolean) as string[];
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: NO_BORDERS,
      rows: [
        new TableRow({
          children: [
            cell(
              d.logo
                ? [new Paragraph({ children: [new ImageRun({ data: d.logo.data, transformation: { width: d.logo.width, height: d.logo.height }, type: d.logo.type })] })]
                : [p({ text: C.name, bold: true, size: 30 }, { after: 0 })],
              { width: 45, pad: 0, vAlign: VerticalAlign.CENTER },
            ),
            cell(
              [
                p({ text: C.name, bold: true, size: 18 }, { align: AlignmentType.RIGHT, after: 10 }),
                ...details.map((t) => p({ text: t, size: 16, color: MUTED }, { align: AlignmentType.RIGHT, after: 0 })),
              ],
              { width: 55, pad: 0, vAlign: VerticalAlign.CENTER },
            ),
          ],
        }),
      ],
    }),
  );
  children.push(
    new Paragraph({
      spacing: { before: 120, after: 0 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: INK, space: 1 } },
      children: [],
    }),
  );

  // ── заголовок ──
  children.push(p({ text: 'ZLECENIE TRANSPORTOWE', bold: true, size: 32 }, { align: AlignmentType.CENTER, before: 240, after: 20 }));
  children.push(
    p(
      [
        { text: 'nr ', size: 22, color: MUTED },
        { text: d.number, bold: true, size: 24 },
        { text: `  z dnia ${fmtDate(d.issuedAt.toISOString(), '.')}${C.city ? `, ${C.city}` : ''}`, size: 22, color: MUTED },
      ],
      { align: AlignmentType.CENTER, after: 120 },
    ),
  );

  // ── стороны ──
  const contact = d.contact;
  children.push(section('STRONY ZLECENIA'));
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: GRID,
      rows: [
        new TableRow({
          tableHeader: true,
          children: [
            cell([p({ text: 'ZLECENIODAWCA', bold: true, size: 16, color: MUTED }, { after: 0 })], { width: 50, fill: HEAD_BG }),
            cell([p({ text: 'PRZEWOŹNIK', bold: true, size: 16, color: MUTED }, { after: 0 })], { width: 50, fill: HEAD_BG }),
          ],
        }),
        new TableRow({
          children: [
            cell([
              p({ text: C.name, bold: true, size: 20 }),
              ...lines([['', C.address], ['NIP', C.nip]]),
              ...(contact && (contact.name || contact.phone || contact.email)
                ? [
                    p({ text: 'Osoba prowadząca:', bold: true, size: 17, color: MUTED }, { before: 60, after: 10 }),
                    ...lines([['', contact.name], ['tel.', contact.phone], ['e-mail', contact.email]]),
                  ]
                : []),
            ], { width: 50 }),
            cell([
              p({ text: d.carrier.fullName || d.carrier.name, bold: true, size: 20 }),
              ...lines([
                ['', d.carrier.address],
                ['', d.carrier.address && d.carrier.country && d.carrier.address.includes(d.carrier.country) ? null : d.carrier.country],
                ['NIP', d.carrier.taxId],
              ]),
              ...(d.carrier.contactPerson || d.carrier.phone || d.carrier.email
                ? [
                    p({ text: 'Kontakt:', bold: true, size: 17, color: MUTED }, { before: 60, after: 10 }),
                    ...lines([['', d.carrier.contactPerson], ['tel.', d.carrier.phone], ['e-mail', d.carrier.email]]),
                  ]
                : []),
            ], { width: 50 }),
          ],
        }),
      ],
    }),
  );

  // ── транспорт ──
  const v = d.vehicle;
  const vehicleRows: [string, string | null][] = [
    ['Nr rejestracyjny (ciągnik / naczepa)', v.truck],
    ['Kierowca', v.driver],
    ['Rodzaj nadwozia', v.bodyType ? BODY[v.bodyType] ?? v.bodyType : null],
    ['Temperatura', v.temperature],
    ['Wysokość załadunku', v.height],
  ];
  children.push(section('POJAZD'));
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: GRID,
      rows: vehicleRows.map(
        ([k, val]) =>
          new TableRow({
            children: [
              cell([p({ text: k, size: 17, color: MUTED }, { after: 0 })], { width: 38, fill: HEAD_BG }),
              cell([p({ text: val || '— (podać przy potwierdzeniu)', size: 18, bold: Boolean(val), color: val ? INK : MUTED }, { after: 0 })], { width: 62 }),
            ],
          }),
      ),
    }),
  );

  // ── маршрут ──
  children.push(section('TRASA'));
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: GRID,
      rows: [
        new TableRow({
          tableHeader: true,
          children: ['#', 'Rodzaj', 'Data', 'Miejsce'].map((h, i) =>
            cell([p({ text: h, bold: true, size: 16, color: MUTED }, { after: 0 })], { width: [6, 20, 14, 60][i], fill: HEAD_BG }),
          ),
        }),
        ...d.points.map((pt, i) => {
          return new TableRow({
            cantSplit: true,
            children: [
              cell([p({ text: String(i + 1), bold: true, size: 18 }, { after: 0 })], { width: 6 }),
              cell([p({ text: KIND[pt.kind], bold: true, size: 17 }, { after: 0 })], { width: 20 }),
              cell([p({ text: fmtDate(pt.date, '.'), bold: true, size: 18 }, { after: 0 })], { width: 14 }),
              cell([
                p({ text: pt.company || '—', bold: true, size: 18 }, { after: 10 }),
                ...(place(pt) ? [p({ text: place(pt), size: 17, color: MUTED }, { after: 0 })] : []),
                ...(pt.address ? [p({ text: pt.address, size: 17, color: MUTED }, { after: 0 })] : []),
                ...(pt.gps ? [gpsLine(pt.gps)] : []),
              ], { width: 60 }),
            ],
          });
        }),
      ],
    }),
  );

  // ── груз ──
  if (d.cargo.length) {
    const pallets = d.cargo.reduce((s, c) => s + (c.pallets ?? 0), 0);
    const weight = d.cargo.reduce((s, c) => s + (c.weight ?? 0), 0);
    const head = ['Nr', 'Opis towaru', 'Opakowanie', 'Palety', 'Waga'];
    const widths = [8, 42, 18, 14, 18];
    children.push(section('TOWAR'));
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: GRID,
        rows: [
          new TableRow({
            tableHeader: true,
            children: head.map((h, i) => cell([p({ text: h, bold: true, size: 16, color: MUTED }, { after: 0 })], { width: widths[i], fill: HEAD_BG })),
          }),
          ...d.cargo.map(
            (c) =>
              new TableRow({
                children: [
                  `${c.position}`,
                  c.label,
                  c.type || '—',
                  c.pallets != null ? `${c.pallets}` : '—',
                  c.weight != null ? `${money(c.weight)} kg` : '—',
                ].map((t, i) => cell([p({ text: t, size: 18, bold: i === 1 }, { after: 0 })], { width: widths[i] })),
              }),
          ),
          ...(d.cargo.length > 1
            ? [
                new TableRow({
                  children: ['', 'Razem', '', pallets ? `${pallets}` : '—', weight ? `${money(weight)} kg` : '—'].map((t, i) =>
                    cell([p({ text: t, size: 18, bold: true }, { after: 0 })], { width: widths[i], fill: HEAD_BG }),
                  ),
                }),
              ]
            : []),
        ],
      }),
    );
  }

  // ── фрахт и оплата ──
  const docs = d.documents === 'scans' ? 'skany CMR (e-mail)' : 'oryginały CMR (pocztą)';
  children.push(section('WARUNKI FINANSOWE'));
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: GRID,
      rows: (
        [
          ['Fracht', `${d.freight.amount != null ? money(d.freight.amount) : '—'} ${d.freight.currency}`, true],
          ['Stawka VAT', '0%', false],
          ['Termin płatności', `${d.paymentDays} dni od otrzymania faktury i dokumentów`, false],
          ['Dokumenty do zapłaty', docs, false],
          ['Faktura', `Na: ${C.name}, ${C.address}, NIP ${C.nip}. Na fakturze prosimy podać nr zlecenia ${d.number}.`, false],
          ...(d.documents === 'originals' ? ([['Adres do korespondencji', `${C.name}, ${C.address}`, false]] as [string, string, boolean][]) : []),
          ...(C.email ? ([['Skany faktury i CMR', C.email, false]] as [string, string, boolean][]) : []),
        ] as [string, string, boolean][]
      ).map(
        // Таблица целиком на одной странице: строки не рвутся и «держатся» за следующую.
        ([k, val, big], i, all) => {
          const keep = i < all.length - 1;
          return new TableRow({
            cantSplit: true,
            children: [
              cell([p({ text: k, size: 17, color: MUTED }, { after: 0, keep })], { width: 30, fill: HEAD_BG, vAlign: VerticalAlign.CENTER }),
              cell([p({ text: val, size: big ? 26 : 18, bold: big || k === 'Stawka VAT', color: INK }, { after: 0, keep })], { width: 70, vAlign: VerticalAlign.CENTER }),
            ],
          });
        },
      ),
    }),
  );

  if (d.notes?.trim()) {
    children.push(section('UWAGI'));
    children.push(p({ text: d.notes.trim(), size: 18 }));
  }

  // ── условия ──
  if (d.terms.length) {
    children.push(section('WARUNKI ZLECENIA'));
    for (const t of d.terms) children.push(p({ text: t, size: 15, color: '1F2937' }, { after: 20 }));
  }

  // ── подписи ──
  children.push(p('', { after: 60 }));
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: NO_BORDERS,
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            cell([
              p({ text: 'ZLECENIODAWCA', bold: true, size: 16, color: MUTED }, { after: 60 }),
              ...(d.stamp
                ? [new Paragraph({ children: [new ImageRun({ data: d.stamp.data, transformation: { width: d.stamp.width, height: d.stamp.height }, type: d.stamp.type ?? 'png' })] })]
                : [p('', { after: 600 })]),
              p({ text: '_________________________________', color: '94A3B8' }, { after: 0 }),
              p({ text: C.name, size: 15, color: MUTED }),
            ], { width: 50, pad: 0 }),
            cell([
              p({ text: 'PRZEWOŹNIK — AKCEPTACJA ZLECENIA', bold: true, size: 16, color: MUTED }, { after: 60 }),
              p('', { after: d.stamp ? d.stamp.height * 15 : 600 }),
              p({ text: '_________________________________', color: '94A3B8' }, { after: 0 }),
              p({ text: 'data, podpis, pieczątka', size: 15, color: MUTED, italics: true }),
            ], { width: 50, pad: 0 }),
          ],
        }),
      ],
    }),
  );

  const footer = new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({ text: `Zlecenie nr ${d.number}  ·  ${C.name}  ·  strona `, size: 14, font: FONT, color: MUTED }),
          new TextRun({ children: [PageNumber.CURRENT], size: 14, font: FONT, color: MUTED }),
          new TextRun({ text: ' z ', size: 14, font: FONT, color: MUTED }),
          new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 14, font: FONT, color: MUTED }),
        ],
      }),
    ],
  });

  const doc = new Document({
    styles: { default: { document: { run: { font: FONT } } } },
    sections: [
      {
        properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 600, right: 700, bottom: 700, left: 700, footer: 300 } } },
        footers: { default: footer },
        children,
      },
    ],
  });
  return Packer.toBuffer(doc);
}
