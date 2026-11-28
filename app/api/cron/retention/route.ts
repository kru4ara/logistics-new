import { NextResponse } from 'next/server';
import { createClient } from '../../../../lib/supabase/admin';
import { sendCronAlert } from '../../../../lib/cron-alert';
import { auditCutoff, driverPurgeCutoff, DRIVER_PURGE_FIELDS, DRIVER_ID_RETENTION_MONTHS } from '../../../../lib/retention-rules';

// Сроки хранения (RODO): раз в сутки стираем документы водителей, уволенных
// больше DRIVER_ID_RETENTION_MONTHS назад, и записи журнала старше AUDIT_RETENTION_YEARS.
// Имя, телефоны, рейсы и выплаты водителя остаются — они нужны бухгалтерии.
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);
  const errors: string[] = [];
  const purged: string[] = [];

  // 1. Водители: документы после срока хранения
  const { data: drivers, error: dErr } = await supabase
    .from('drivers')
    .select('id, first_name, last_name')
    .lt('dismissed_at', driverPurgeCutoff(today))
    .is('personal_data_purged_at', null);
  if (dErr) errors.push(`drivers: ${dErr.message}`);

  for (const d of drivers ?? []) {
    const { data: docs } = await supabase
      .from('documents')
      .select('id, file_path')
      .eq('entity_type', 'driver')
      .eq('entity_id', d.id);
    const paths = (docs ?? []).map((x) => x.file_path).filter(Boolean) as string[];
    if (paths.length) {
      const { error } = await supabase.storage.from('documents').remove(paths);
      if (error) { errors.push(`storage ${d.id}: ${error.message}`); continue; }
    }
    if (docs?.length) {
      const { error } = await supabase.from('documents').delete().in('id', docs.map((x) => x.id));
      if (error) { errors.push(`documents ${d.id}: ${error.message}`); continue; }
    }
    const wipe = Object.fromEntries(DRIVER_PURGE_FIELDS.map((f) => [f, null]));
    const { error: uErr } = await supabase
      .from('drivers')
      .update({ ...wipe, personal_data_purged_at: new Date().toISOString() })
      .eq('id', d.id);
    if (uErr) { errors.push(`driver ${d.id}: ${uErr.message}`); continue; }

    const name = `${d.first_name ?? ''} ${d.last_name ?? ''}`.trim() || '—';
    purged.push(name);
    await supabase.from('audit_log').insert({
      user_role: 'system', user_name: 'Сроки хранения (RODO)', entity_type: 'driver', entity_id: d.id, action: 'update',
      summary: `Водитель «${name}»: документы, дата рождения и адрес удалены — прошло ${DRIVER_ID_RETENTION_MONTHS} мес. после увольнения; файлов: ${paths.length}`,
    });
  }

  // 2. Журнал действий старше срока хранения
  const { count: auditDeleted, error: aErr } = await supabase
    .from('audit_log')
    .delete({ count: 'exact' })
    .lt('created_at', auditCutoff(today));
  if (aErr) errors.push(`audit_log: ${aErr.message}`);

  if (errors.length) await sendCronAlert('retention', `Очистка по срокам хранения: ${errors.join('; ')}`);
  return NextResponse.json({ ok: errors.length === 0, driversPurged: purged.length, auditDeleted: auditDeleted ?? 0, errors });
}
