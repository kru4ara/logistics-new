import { NextResponse } from 'next/server';
import { getSessionContext } from '../../../../../lib/session';
import { can } from '../../../../../lib/roles';
import { createClient } from '../../../../../lib/supabase/admin';
import { fetchAll } from '../../../../../lib/fetch-all';
import { logAudit } from '../../../../../lib/audit';

// Право доступа (ст. 15 RODO) и переносимость (ст. 20): всё, что CRM хранит о
// водителе, одним JSON-файлом. Скачивание пишется в журнал.
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { role } = await getSessionContext();
  if (!can(role, 'drivers.edit')) return new NextResponse(null, { status: 403 });

  const { id } = await params;
  const supabase = await createClient();

  const { data: driver } = await supabase.from('drivers').select('*').eq('id', id).maybeSingle();
  if (!driver) return new NextResponse(null, { status: 404 });

  const [trips, segments, transactions, documents, reminders, audit] = await Promise.all([
    fetchAll(supabase.from('trips').select('id, trip_number, status, start_date, end_date, truck_id').eq('driver_id', id)),
    fetchAll(supabase.from('trip_segments').select('trip_id, position, from_city, from_country, to_city, to_country').eq('driver_id', id)),
    fetchAll(supabase.from('driver_transactions').select('*').eq('driver_id', id)),
    supabase.from('documents').select('document_type, expiry_date, uploaded_at').eq('entity_type', 'driver').eq('entity_id', id),
    supabase.from('reminders').select('title, due_date, status').eq('entity_type', 'driver').eq('entity_id', id),
    fetchAll(supabase.from('audit_log').select('created_at, user_name, action, summary').eq('entity_type', 'driver').eq('entity_id', id)),
  ]);

  // Служебные ссылки на чужие таблицы не нужны человеку — оставляем данные о нём.
  const { user_id: _userId, ...driverData } = driver as Record<string, unknown>;

  const payload = {
    exported_at: new Date().toISOString(),
    driver: driverData,
    trips: trips.data ?? [],
    trip_segments: segments.data ?? [],
    payments: transactions.data ?? [],
    documents: documents.data ?? [],
    reminders: reminders.data ?? [],
    history: audit.data ?? [],
  };

  const name = `${driver.last_name || 'driver'}-${driver.first_name || ''}`.replace(/[^\p{L}\p{N}-]+/gu, '_');
  await logAudit({ entity_type: 'driver', entity_id: id, action: 'update', summary: 'Выгрузка данных водителя (RODO)' });

  return new NextResponse(JSON.stringify(payload, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${name}-dane-osobowe.json`)}`,
      'Cache-Control': 'no-store',
    },
  });
}
