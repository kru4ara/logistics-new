import { NextResponse } from 'next/server';
import { translateToPl } from '../../../../../../../lib/translate-pl';
import { getImageDimensions, scaleImage, downloadAsset } from '../../../../../../../lib/docx/assets';
import { createClient } from '../../../../../../../lib/supabase/admin';
import { scopedClient } from '../../../../../../../lib/supabase/scoped';
import { getCompany, renderTerms, LOGO_PATH, STAMP_PATH } from '../../../../../../../lib/company';
import { buildCarrierOrder, type PointKind } from '../../../../../../../lib/docx/carrier-order';
import { exactPoint } from '../../../../../../../lib/geocode';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; segId: string }> }
) {
  // Реквизиты и условия — из настроек компании (/settings, lib/company.ts).
  const COMPANY = await getCompany();
  const { id: tripId, segId: segmentId } = await params;

  const supabase = await createClient();
  const scoped = await scopedClient();

  const { data: trip, error: tripErr } = await scoped
    .from('trips')
    .select('id, trip_number, client_request_number, manager_id')
    .eq('id', tripId)
    .single();

  if (tripErr || !trip) {
    return NextResponse.json({ error: 'Рейс не найден' }, { status: 404 });
  }

  const { data: segment, error: segErr } = await scoped
    .from('trip_segments')
    .select('*')
    .eq('id', segmentId)
    .single();

  if (segErr || !segment) {
    return NextResponse.json({ error: 'Участок не найден' }, { status: 404 });
  }

  if (segment.executor_type !== 'contractor') {
    return NextResponse.json(
      { error: 'DOCX можно сформировать только для участка с подрядчиком' },
      { status: 400 }
    );
  }

  if (!segment.contractor_id) {
    return NextResponse.json({ error: 'У участка не указан подрядчик' }, { status: 400 });
  }

  const { data: contractor, error: cErr } = await supabase
    .from('contractors')
    .select('*')
    .eq('id', segment.contractor_id)
    .single();

  if (cErr || !contractor) {
    return NextResponse.json({ error: 'Карточка подрядчика не найдена' }, { status: 404 });
  }

  // Грузы сегмента
  const { data: segmentCargoRaw } = await scoped
    .from('trip_segment_cargo')
    .select('cargo_id, trip_cargo(position, label, cargo_type, weight_kg, pallets)')
    .eq('segment_id', segmentId);

  const cargoItems: { position: number; label: string; cargoType: string | null; weight: number | null; pallets: number | null }[] = [];
  (segmentCargoRaw || []).forEach((sc: any) => {
    const c = Array.isArray(sc.trip_cargo) ? sc.trip_cargo[0] : sc.trip_cargo;
    if (!c) return;
    cargoItems.push({
      position: c.position || 0,
      label: translateToPl(c.label) || '—',
      cargoType: c.cargo_type ? translateToPl(c.cargo_type) : null,
      weight: c.weight_kg ?? null,
      pallets: c.pallets ?? null,
    });
  });
  cargoItems.sort((a, b) => a.position - b.position);

  const baseNumber = trip.client_request_number ?? trip.trip_number ?? '?';
  const zlecenieNumber = `${baseNumber}-${segment.position || 1}`;

  const paymentDays = segment.contractor_payment_days ?? 30;
  const paymentDocType = (segment.contractor_payment_document_type === 'scans' ? 'scans' : 'originals') as 'originals' | 'scans';
  const terms = renderTerms(COMPANY, paymentDays, paymentDocType);

  const [stampBuf, logoBuf] = await Promise.all([
    downloadAsset(supabase, STAMP_PATH, 'STAMP', 'DOCX-SEG'),
    downloadAsset(supabase, LOGO_PATH, 'LOGO', 'DOCX-SEG'),
  ]);

  const stampDims = stampBuf ? getImageDimensions(stampBuf) : null;
  const logoDims = logoBuf ? getImageDimensions(logoBuf) : null;
  // PNG начинается с 0x89 'P' 'N' 'G'; остальное, что пропускают настройки, — JPEG.
  const imgType = (b: Buffer | null): 'png' | 'jpg' => (b && b[0] === 0x89 && b[1] === 0x50 ? 'png' : 'jpg');
  const logoType = imgType(logoBuf);

  const stampSize = scaleImage(stampDims, 150, 110, { width: 150, height: 110 });
  const logoSize = scaleImage(logoDims, 220, 70, { width: 220, height: 70 });

  // Кто ведёт заказ — имя и телефон менеджера. E-mail в заявке всегда рабочий
  // (компании из настроек), а не личный ящик менеджера: перевозчик пишет на фирму.
  let contact: { name: string | null; phone: string | null; email: string | null } | null = null;
  if (trip.manager_id) {
    const { data: m } = await supabase
      .from('managers')
      .select('full_name, phone, email')
      .eq('id', trip.manager_id)
      .maybeSingle();
    if (m) contact = { name: m.full_name ?? null, phone: m.phone ?? null, email: COMPANY.email || m.email || null };
  }
  if (!contact && COMPANY.email) contact = { name: null, phone: null, email: COMPANY.email };

  const stopKind = (t: string | undefined): PointKind =>
    t === 'unload' ? 'unloading' : t === 'customs' ? 'customs' : t === 'reload' ? 'reload' : 'loading';
  const stops: any[] = Array.isArray(segment.stops) ? segment.stops : [];

  const rawPoints = [
    {
      kind: 'loading' as PointKind,
      date: segment.date_from,
      company: segment.from_company,
      country: segment.from_country,
      city: segment.from_city,
      postalCode: segment.from_postal_code,
      address: segment.from_address,
    },
    ...stops.map((st) => ({
      kind: stopKind(st.type),
      date: st.date || null,
      company: st.company || null,
      country: st.country || null,
      city: st.city || null,
      postalCode: st.postal_code || null,
      address: st.address || null,
    })),
    {
      kind: 'unloading' as PointKind,
      date: segment.date_to,
      company: segment.to_company,
      country: segment.to_country,
      city: segment.to_city,
      postalCode: segment.to_postal_code,
      address: segment.to_address,
    },
  ];
  // GPS каждой точки — только точный (справочник с координатами или адрес до дома).
  const points = await Promise.all(
    rawPoints.map(async (pt) => ({ ...pt, gps: await exactPoint(pt.country, pt.city, pt.postalCode, pt.address) })),
  );

  const buffer = await buildCarrierOrder({
    number: zlecenieNumber,
    issuedAt: new Date(),
    company: COMPANY,
    contact,
    carrier: {
      name: contractor.name,
      fullName: contractor.full_name ?? null,
      country: contractor.country ?? null,
      address: contractor.address ?? null,
      taxId: contractor.tax_id ?? null,
      contactPerson: contractor.contact_person ?? null,
      phone: contractor.phone ?? null,
      email: contractor.email ?? null,
    },
    vehicle: {
      truck: segment.contractor_truck_number ?? null,
      driver: segment.contractor_driver_name ?? null,
      bodyType: segment.contractor_transport_type ?? null,
      temperature: segment.contractor_transport_temperature ?? null,
      height: segment.contractor_transport_height ?? null,
    },
    points,
    cargo: cargoItems.map((c) => ({ position: c.position, label: c.label, type: c.cargoType, pallets: c.pallets, weight: c.weight })),
    freight: { amount: segment.price != null ? Number(segment.price) : null, currency: segment.currency || 'EUR' },
    paymentDays,
    documents: paymentDocType,
    notes: segment.notes ?? null,
    terms,
    // Печать могла быть загружена как JPEG под именем .png — тип по содержимому.
    stamp: stampBuf ? { data: stampBuf, ...stampSize, type: imgType(stampBuf) } : null,
    logo: logoBuf && logoDims ? { data: logoBuf, ...logoSize, type: logoType } : null,
  });

  const safeContractor = (contractor?.name || 'contractor').replace(/[^a-zA-Z0-9]/g, '_');
  const fileName = `Zlecenie_${zlecenieNumber}_${safeContractor}.docx`;

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      Pragma: 'no-cache',
      Expires: '0',
    },
  });
}
