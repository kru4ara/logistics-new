/**
 * Расход рейса ↔ начисление водителю (driver_transactions) — чистые правила.
 *
 * Компания должна водителю за расход, который он оплатил сам, и за зарплату.
 * При добавлении расхода начисление создаёт addExpense; здесь — что делать с ним,
 * когда расход правят.
 */
export type ExpenseMoney = {
  category: string | null;
  paid_by_driver: boolean | null;
  amount_eur: number | string | null;
  original_amount: number | string | null;
  currency: string | null;
};

/** Должно ли по расходу быть начисление водителю. */
export const owesDriver = (e: ExpenseMoney): boolean =>
  (Boolean(e.paid_by_driver) || e.category === 'salary') && Number(e.amount_eur) > 0;

export type AccrualStep = 'create' | 'update' | 'delete' | 'none';

/**
 * Что сделать с начислением после правки расхода.
 * Создаём, только когда долг появился этой правкой (галочку поставили сейчас):
 * если операцию раньше удалили на карточке водителя, правка описания её не воскресит.
 */
export function accrualStep(before: ExpenseMoney, after: ExpenseMoney, hasAccrual: boolean): AccrualStep {
  if (owesDriver(after)) {
    if (hasAccrual) return 'update';
    return owesDriver(before) ? 'none' : 'create';
  }
  return hasAccrual ? 'delete' : 'none';
}

/**
 * Начисление этого расхода: по expense_id, а если связи нет — «осиротевшее» того же
 * заказа с той же суммой и валютой (расход удалили и завели заново, связь обнулилась).
 * Осиротевшее берём, только если расход сам был или стал долгом водителю.
 */
export function findAccrual<
  T extends { expense_id: string | null; original_amount: number | string | null; currency: string | null },
>(expenseId: string, amounts: ExpenseMoney[], rows: T[]): T | null {
  const linked = rows.find((r) => r.expense_id === expenseId);
  if (linked) return linked;
  return (
    rows.find(
      (r) =>
        r.expense_id === null &&
        amounts.some((a) => owesDriver(a) && Number(a.original_amount) === Number(r.original_amount) && a.currency === r.currency),
    ) ?? null
  );
}

export function accrualNotes(category: string, description: string | null, tripNumber: string | null): string {
  return category === 'salary'
    ? `ЗП за рейс №${tripNumber ?? '—'}`
    : `Расход по рейсу: ${category}${description ? ' · ' + description : ''}`;
}
