'use server';

import { requireOffice, requireCapability } from '../lib/require-office';
import { getSessionContext } from '../lib/session';
import { can } from '../lib/roles';
import { createClient } from '../lib/supabase/admin';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { logAudit, diffFields } from '../lib/audit';
import { geocode } from '../lib/geocode';
import { fillRoutes } from '../lib/routing/fill';
import { requireExpenseAccess, requireTripAccess } from '../lib/driver-access';
import { getScope } from '../lib/scope';
import { tripVisibleToScope } from '../lib/scope-rules';
import { getT } from '../lib/i18n/server';
import { formatEur } from '../lib/i18n/format';
import { accrualNotes, accrualStep, findAccrual } from '../lib/expense-accrual';

// ============================================================
// Добавление расхода
// ============================================================
export async function addExpense(formData: FormData) {
  const { t } = await getT();
  const supabase = await createClient();

  const tripId = formData.get('trip_id') as string;

  // Экшен вызывается и со страницы офиса, и со страницы водителя.
  // Офис добавляет расход в любой рейс, водитель — только в свой.
  const tripAccess = await requireTripAccess(tripId);
  if (!tripAccess.ok) {
    throw new Error(tripAccess.reason);
  }
  const category = formData.get('category') as string;
  const originalAmount = parseFloat(formData.get('amount') as string) || 0;
  const currency = formData.get('currency') as string;
  const liters = parseFloat(formData.get('liters') as string) || 0;
  const description = formData.get('description') as string;
  const expenseDate = formData.get('expense_date') as string;
  const segmentId = (formData.get('segment_id') as string) || null;
  const paidByDriver = formData.get('paid_by_driver') === 'true';

  const dateForRate = expenseDate || new Date().toISOString().split('T')[0];
  let amountEur = originalAmount;

  if (currency === 'PLN') {
    const { data: rate } = await supabase
      .from('rates')
      .select('pln_to_eur')
      .lte('rate_date', dateForRate)
      .order('rate_date', { ascending: false })
      .limit(1)
      .single();
    amountEur = originalAmount * (rate?.pln_to_eur ?? 0.23);
  } else if (currency === 'BYN') {
    const { data: rate } = await supabase
      .from('rates')
      .select('byn_to_eur')
      .lte('rate_date', dateForRate)
      .order('rate_date', { ascending: false })
      .limit(1)
      .single();
    amountEur = originalAmount * (rate?.byn_to_eur ?? 0.30);
  }

  const { data: created, error } = await supabase
    .from('trip_expenses')
    .insert([
      {
        trip_id: tripId,
        segment_id: segmentId,
        category: category,
        amount_eur: amountEur,
        original_amount: originalAmount,
        currency: currency,
        liters: category === 'fuel' ? liters : null,
        description: description,
        expense_date: expenseDate || null,
        paid_by_driver: paidByDriver,
      }
    ])
    .select('id')
    .single();

  if (error) throw new Error(t('tripErr.add', { msg: error.message }));

  if (created?.id) {
    await logAudit({
      entity_type: 'trip_expense',
      entity_id: created.id,
      action: 'create',
      summary: `Добавлен расход по рейсу: ${category} · ${originalAmount} ${currency} (≈ ${formatEur(amountEur, 'auto')})${segmentId ? ' · привязан к участку' : ''}${paidByDriver ? ' · оплатил водитель' : ''}`,
    });

    const isSalary = category === 'salary';
    const shouldAccrue = (paidByDriver || isSalary) && amountEur > 0;

    if (shouldAccrue) {
      try {
        const { data: trip } = await supabase
          .from('trips')
          .select('driver_id, trip_number')
          .eq('id', tripId)
          .maybeSingle();

        const driverId = trip?.driver_id;

        if (driverId) {
          const notesText = isSalary
            ? `ЗП за рейс №${trip?.trip_number ?? '—'}`
            : `Расход по рейсу: ${category}${description ? ' · ' + description : ''}`;

          const { data: dt, error: dtErr } = await supabase
            .from('driver_transactions')
            .insert([
              {
                driver_id: driverId,
                trip_id: tripId,
                expense_id: created.id,
                type: 'accrual',
                amount_eur: amountEur,
                original_amount: originalAmount,
                currency,
                date: expenseDate || dateForRate,
                notes: notesText,
              },
            ])
            .select('id')
            .single();

          if (dtErr) {
            console.error('[addExpense] driver_transaction insert failed:', dtErr.message);
          } else if (dt?.id) {
            await logAudit({
              entity_type: 'driver_transaction',
              entity_id: dt.id,
              action: 'create',
              summary: isSalary
                ? `Начислена ЗП водителю: ${originalAmount} ${currency} (≈ ${formatEur(amountEur, 'auto')})`
                : `Начислен долг водителю за расход: ${originalAmount} ${currency} (≈ ${formatEur(amountEur, 'auto')})`,
            });
          }
        } else {
          console.warn('[addExpense] нет водителя — долг не начислен');
        }
      } catch (e) {
        console.error('[addExpense] driver_debt exception:', e);
      }
    }
  }

  revalidatePath(`/trips/${tripId}`);
  revalidatePath('/trips');
  redirect(`/trips/${tripId}?toast=expense_added`);
}

// ============================================================
// Удаление расхода
// ============================================================
export async function deleteExpense(expenseId: string, tripId: string) {
  const { t } = await getT();
  // Экшен вызывается и со страницы офиса, и со страницы водителя.
  // Офис удаляет любой расход, водитель — только расход своего рейса.
  const access = await requireExpenseAccess(expenseId);
  if (!access.ok) {
    throw new Error(access.reason);
  }

  const supabase = await createClient();

  const { data: before } = await supabase
    .from('trip_expenses')
    .select('category, amount_eur, original_amount, currency')
    .eq('id', expenseId)
    .maybeSingle();

  const { error } = await supabase
    .from('trip_expenses')
    .delete()
    .eq('id', expenseId);
  if (error) throw new Error(t('tripErr.delete', { msg: error.message }));

  await logAudit({
    entity_type: 'trip_expense',
    entity_id: expenseId,
    action: 'delete',
    summary: before
      ? `Удалён расход: ${before.category} · ${before.original_amount} ${before.currency}`
      : 'Удалён расход (данные не сохранились)',
  });

  revalidatePath(`/trips/${tripId}`);
  revalidatePath('/trips');
  redirect(`/trips/${tripId}?toast=expense_deleted`);
}

export async function updateExpense(
  expenseId: string,
  formData: FormData,
): Promise<{ success: true } | { success: false; error: string }> {
  const { t } = await getT();
  // Та же проверка, что и в deleteExpense: водитель правит только свои расходы.
  const access = await requireExpenseAccess(expenseId);
  if (!access.ok) {
    throw new Error(access.reason);
  }

  const supabase = await createClient();

  const category = formData.get('category') as string;
  const original_amount = parseFloat(formData.get('original_amount') as string) || 0;
  const currency = formData.get('currency') as string;
  const amount_eur = parseFloat(formData.get('amount_eur') as string) || 0;
  const description = (formData.get('description') as string)?.trim() || null;
  const expense_date = (formData.get('expense_date') as string) || null;
  const paid_by_driver = formData.get('paid_by_driver') === 'on';

  // Рейс берём из самого расхода, а не из формы: доступ проверен именно по нему.
  const { data: before, error: beforeErr } = await supabase
    .from('trip_expenses')
    .select('trip_id, category, paid_by_driver, amount_eur, original_amount, currency')
    .eq('id', expenseId)
    .maybeSingle();
  if (beforeErr || !before) {
    return { success: false, error: t('tripErr.updateExpense', { msg: beforeErr?.message ?? '—' }) };
  }
  const tripId = before.trip_id as string;
  const after = { category, paid_by_driver, amount_eur, original_amount, currency };

  // Начисление водителю должно соответствовать расходу: галочку поставили — долг
  // появился, сняли — исчез, сумму поправили — изменилась.
  const [{ data: trip }, { data: accruals, error: accErr }] = await Promise.all([
    supabase.from('trips').select('driver_id, trip_number').eq('id', tripId).maybeSingle(),
    supabase
      .from('driver_transactions')
      .select('id, driver_id, expense_id, original_amount, currency')
      .eq('trip_id', tripId)
      .eq('type', 'accrual'),
  ]);
  if (accErr) return { success: false, error: t('tripErr.updateExpense', { msg: accErr.message }) };
  const accrual = findAccrual(expenseId, [before, after], accruals ?? []);
  const step = accrualStep(before, after, Boolean(accrual));
  const driverId = (accrual?.driver_id ?? trip?.driver_id ?? null) as string | null;
  if (step === 'create' && !driverId && paid_by_driver) {
    return { success: false, error: t('expense.noDriverHint') };
  }

  const { error } = await supabase
    .from('trip_expenses')
    .update({
      category,
      original_amount,
      currency,
      amount_eur,
      description,
      expense_date,
      paid_by_driver,
    })
    .eq('id', expenseId);

  if (error) return { success: false, error: t('tripErr.updateExpense', { msg: error.message }) };

  let txId: string | null = accrual?.id ?? null;
  let txError: string | null = null;
  if (step === 'create' && driverId) {
    const { data: tx, error: e } = await supabase
      .from('driver_transactions')
      .insert({
        driver_id: driverId,
        trip_id: tripId,
        expense_id: expenseId,
        type: 'accrual',
        amount_eur,
        original_amount,
        currency,
        date: expense_date || new Date().toISOString().split('T')[0],
        notes: accrualNotes(category, description, trip?.trip_number ?? null),
      })
      .select('id')
      .single();
    txId = tx?.id ?? null;
    txError = e?.message ?? null;
  } else if (step === 'update' && accrual) {
    const { error: e } = await supabase
      .from('driver_transactions')
      .update({
        expense_id: expenseId,
        amount_eur,
        original_amount,
        currency,
        ...(expense_date ? { date: expense_date } : {}),
      })
      .eq('id', accrual.id);
    txError = e?.message ?? null;
  } else if (step === 'delete' && accrual) {
    const { error: e } = await supabase.from('driver_transactions').delete().eq('id', accrual.id);
    txError = e?.message ?? null;
  }

  if (txId && !txError && (step === 'create' || step === 'delete')) {
    await logAudit({
      entity_type: 'driver_transaction',
      entity_id: txId,
      action: step,
      summary:
        step === 'create'
          ? `Начислен долг водителю при правке расхода: ${original_amount} ${currency} (≈ ${formatEur(amount_eur, 'auto')})`
          : `Снято начисление водителю при правке расхода: ${before.original_amount} ${before.currency}`,
    });
  }

  revalidatePath(`/trips/${tripId}`);
  revalidatePath('/drivers');
  if (driverId) revalidatePath(`/drivers/${driverId}`);
  if (txError) return { success: false, error: t('tripErr.updateExpense', { msg: txError }) };
  return { success: true };
}

// ============================================================
// Редактирование рейса (ЗАЯВКА + МАРШРУТ)
// Транспорт, даты и фрахт НЕ трогаем — они синхронизируются
// из trip_segments и trip_cargo.
// ============================================================
export async function updateTrip(tripId: string, formData: FormData) {
  const { t } = await getT();
  // Фаза 39: requireOffice() закрывал бы доступ менеджеру, который ведёт
  // заказы. Право trips.editAny есть и у офиса, и у менеджера.
  // Что менеджер может редактировать — решает скоуп (lib/scope.ts).
  await requireCapability('trips.editAny');
  const supabase = await createClient();

  const clientId = formData.get('client_id') as string;
  const startFuelLevel = parseFloat(formData.get('start_fuel_level') as string) || 0;

  const clientRequestNumber = formData.get('client_request_number') as string;
  const clientRequestDate = formData.get('client_request_date') as string;

  const fromCountry = formData.get('from_country') as string;
  const fromPostalCode = formData.get('from_postal_code') as string;
  const fromCity = formData.get('from_city') as string;
  const fromAddress = (formData.get('from_address') as string) || null;

  const toCountry = formData.get('to_country') as string;
  const toPostalCode = formData.get('to_postal_code') as string;
  const toCity = formData.get('to_city') as string;
  const toAddress = (formData.get('to_address') as string) || null;

  const { data: before } = await supabase
    .from('trips')
    .select('trip_number, revenue_eur, driver_id, truck_id, client_id, start_date, end_date, profit_mode, client_request_number, start_fuel_level, start_lat, start_lng, end_lat, end_lng, manager_id')
    .eq('id', tripId)
    .single();

  // Фаза 39: менеджер не может править чужой заказ, даже если знает его id.
  // Проверяем по скоупу — тем же правилом, что и списки.
  // Второй замок: видимость заказа менеджеру решает база (RLS).
  const scope = await getScope();
  if (!tripVisibleToScope(scope, before) || !(await requireTripAccess(tripId)).ok) {
    throw new Error(t('tripErr.notEditable'));
  }

  // Ответственный менеджер (фаза 39). Пусто = без назначенного менеджера.
  //
  // Менеджер не может переназначать заказ — это делает офис. Поэтому
  // поле читаем только у роли с правом managers.edit; для менеджера
  // manager_id не меняется (в форме у него его нет).
  const { role } = await getSessionContext();
  const canChangeManager = can(role, 'managers.edit');
  const managerId = canChangeManager
    ? (formData.get('manager_id') as string) || null
    : (before?.manager_id ?? null);

  // Старт и финиш — ФАКТИЧЕСКИЕ даты заказа (start_date / end_date)
  // для любого режима расчёта.
  // load_date/unload_date — плановые даты, их заполняет сегмент;
  // из формы они не пишутся, чтобы план не затирал факт.
  const startDate = (formData.get('start_date') as string) || null;
  const endDate = (formData.get('end_date') as string) || null;

  let startLat: number | null = before?.start_lat ?? null;
  let startLng: number | null = before?.start_lng ?? null;
  let endLat: number | null = before?.end_lat ?? null;
  let endLng: number | null = before?.end_lng ?? null;

  if (fromCity && fromCountry) {
    const c = await geocode(fromCity, fromCountry, fromPostalCode, fromAddress);
    if (c) { startLat = c.lat; startLng = c.lng; }
  }
  if (toCity && toCountry) {
    const c = await geocode(toCity, toCountry, toPostalCode, toAddress);
    if (c) { endLat = c.lat; endLng = c.lng; }
  }

  const { error } = await supabase
    .from('trips')
    .update({
      client_id: clientId || null,
      start_fuel_level: startFuelLevel,
      client_request_number: clientRequestNumber || null,
      client_request_date: clientRequestDate || null,
      start_lat: startLat,
      start_lng: startLng,
      end_lat: endLat,
      end_lng: endLng,
      // Даты — всегда фактические, в start_date / end_date.
      start_date: startDate,
      end_date: endDate,
      manager_id: managerId,
    })
    .eq('id', tripId);

  if (error) throw new Error(t('tripErr.update', { msg: error.message }));

  if (before) {
    const changes = diffFields(
      {
        client_id: before.client_id,
        client_request_number: before.client_request_number,
        start_fuel_level: before.start_fuel_level,
        start_date: before.start_date,
        end_date: before.end_date,
        manager_id: before.manager_id,
      },
      {
        client_id: clientId || null,
        client_request_number: clientRequestNumber || null,
        start_fuel_level: startFuelLevel,
        start_date: startDate,
        end_date: endDate,
        manager_id: managerId,
      },
      ['client_id', 'client_request_number', 'start_fuel_level', 'start_date', 'end_date', 'manager_id']
    );

    const changedCount = Object.keys(changes).length;
    if (changedCount > 0) {
      await logAudit({
        entity_type: 'trip',
        entity_id: tripId,
        action: 'update',
        summary: `Рейс №${before.trip_number ?? '—'}: изменено ${changedCount} ${changedCount === 1 ? 'поле' : 'полей'}`,
        changes,
      });
    }
  }

  revalidatePath(`/trips/${tripId}`);
  redirect(`/trips/${tripId}?toast=trip_updated`);
}

// ============================================================
// Удаление рейса
// ============================================================
export async function deleteTrip(tripId: string) {
  const { t } = await getT();
  // Удаление заказа — только офис: действие необратимое, менеджеру
  // его вести не нужно.
  await requireOffice();
  const supabase = await createClient();

  const { data: tripInfo } = await supabase
    .from('trips')
    .select('trip_number, revenue_eur')
    .eq('id', tripId)
    .maybeSingle();

  const { error: expensesError } = await supabase
    .from('trip_expenses')
    .delete()
    .eq('trip_id', tripId);
  if (expensesError) throw new Error(t('tripErr.deleteExpenses', { msg: expensesError.message }));

  const { error: docsError } = await supabase
    .from('trip_documents')
    .delete()
    .eq('trip_id', tripId);
  if (docsError) throw new Error(t('tripErr.deleteDocs', { msg: docsError.message }));

  const { error } = await supabase
    .from('trips')
    .delete()
    .eq('id', tripId);
  if (error) throw new Error(t('tripErr.deleteTrip', { msg: error.message }));

  await logAudit({
    entity_type: 'trip',
    entity_id: tripId,
    action: 'delete',
    summary: tripInfo
      ? `Удалён рейс №${tripInfo.trip_number ?? '—'} (фрахт ${tripInfo.revenue_eur ?? 0} €)`
      : 'Удалён рейс',
  });

  revalidatePath('/trips');
  redirect('/trips?toast=trip_deleted');
}

// ============================================================
// Пересчёт координат рейса по сегментам
// ============================================================
export async function recalcTripCoords(tripId: string): Promise<{ success: boolean; error?: string }> {
  const { t } = await getT();
  // Пересчёт координат по геокодингу — только офис.
  await requireOffice();
  const supabase = await createClient();

  const { data: segments } = await supabase
    .from('trip_segments')
    .select('position, from_city, from_country, from_postal_code, from_address, to_city, to_country, to_postal_code, to_address')
    .eq('trip_id', tripId)
    .order('position', { ascending: true });

  if (!segments || segments.length === 0) {
    return { success: false, error: t('tripErr.noSegments') };
  }

  const first = segments[0];
  const last = segments[segments.length - 1];

  const startCoords = await geocode(first.from_city, first.from_country, first.from_postal_code, first.from_address);
  const endCoords = await geocode(last.to_city, last.to_country, last.to_postal_code, last.to_address);

  const updateData: Record<string, number> = {};
  if (startCoords) {
    updateData.start_lat = startCoords.lat;
    updateData.start_lng = startCoords.lng;
  }
  if (endCoords) {
    updateData.end_lat = endCoords.lat;
    updateData.end_lng = endCoords.lng;
  }

  if (Object.keys(updateData).length === 0) {
    return { success: false, error: t('tripErr.geocodeFailed') };
  }

  const { error } = await supabase
    .from('trips')
    .update(updateData)
    .eq('id', tripId);

  if (error) return { success: false, error: error.message };

  await logAudit({
    entity_type: 'trip',
    entity_id: tripId,
    action: 'update',
    summary: `Пересчёт координат рейса: ${startCoords ? 'старт OK' : 'старт fail'} · ${endCoords ? 'финиш OK' : 'финиш fail'}`,
  });

  // Координаты сменились — маршрут по дорогам для карты пересчитываем сразу.
  await fillRoutes(1, [tripId]);

  revalidatePath(`/trips/${tripId}`);
  revalidatePath('/map');

  return { success: true };
}
// ============================================================
// Массовый пересчёт координат (для списка /trips)
// ============================================================
const MAX_RECALC_BATCH = 20;

export async function recalcAllTripsCoords(
  tripIds: string[]
): Promise<{ success: boolean; updated: number; failed: number; error?: string }> {
  const { t } = await getT();
  await requireOffice();
  if (tripIds.length === 0) {
    return { success: false, updated: 0, failed: 0, error: t('tripErr.nothingToRecalc') };
  }
  if (tripIds.length > MAX_RECALC_BATCH) {
    return {
      success: false,
      updated: 0,
      failed: 0,
      error: t('tripErr.tooMany', { n: tripIds.length, max: MAX_RECALC_BATCH }),
    };
  }

  const supabase = await createClient();
  let updated = 0;
  let failed = 0;

  for (const tripId of tripIds) {
    try {
      // 1. Все сегменты рейса
      const { data: segments } = await supabase
        .from('trip_segments')
        .select('position, from_city, from_country, from_postal_code, from_address, to_city, to_country, to_postal_code, to_address')
        .eq('trip_id', tripId)
        .order('position', { ascending: true });

      if (!segments || segments.length === 0) {
        failed++;
        continue;
      }

      const first = segments[0];
      const last = segments[segments.length - 1];

      const startCoords = await geocode(first.from_city, first.from_country, first.from_postal_code, first.from_address);
      const endCoords = await geocode(last.to_city, last.to_country, last.to_postal_code, last.to_address);

      const updateData: Record<string, number> = {};
      if (startCoords) {
        updateData.start_lat = startCoords.lat;
        updateData.start_lng = startCoords.lng;
      }
      if (endCoords) {
        updateData.end_lat = endCoords.lat;
        updateData.end_lng = endCoords.lng;
      }

      if (Object.keys(updateData).length === 0) {
        failed++;
        continue;
      }

      const { error } = await supabase
        .from('trips')
        .update(updateData)
        .eq('id', tripId);

      if (error) {
        failed++;
      } else {
        updated++;
      }
    } catch (e) {
      console.error('[recalcAllTripsCoords] exception for trip', tripId, e);
      failed++;
    }
  }

  revalidatePath('/trips');
  revalidatePath('/map');

  // Маршруты по дорогам для этих заказов (одинаковые направления — один запрос).
  await fillRoutes(MAX_RECALC_BATCH, tripIds);

  return { success: true, updated, failed };
}
