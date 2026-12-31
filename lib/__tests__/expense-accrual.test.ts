import { describe, it, expect } from 'vitest';
import { accrualStep, accrualNotes, findAccrual, owesDriver, type ExpenseMoney } from '../expense-accrual';

const exp = (o: Partial<ExpenseMoney> = {}): ExpenseMoney => ({
  category: 'other', paid_by_driver: false, amount_eur: 6.14, original_amount: 20, currency: 'BYN', ...o,
});
const paid = exp({ paid_by_driver: true });

describe('правка расхода и начисление водителю', () => {
  it('кому должны', () => {
    expect(owesDriver(paid)).toBe(true);
    expect(owesDriver(exp({ category: 'salary' }))).toBe(true);
    expect(owesDriver(exp())).toBe(false);
    expect(owesDriver(exp({ paid_by_driver: true, amount_eur: 0 }))).toBe(false);
  });

  it('поставили галочку — создать; сняли — удалить; правка суммы — обновить', () => {
    expect(accrualStep(exp(), paid, false)).toBe('create');
    expect(accrualStep(paid, exp(), true)).toBe('delete');
    expect(accrualStep(paid, exp({ paid_by_driver: true, amount_eur: 9 }), true)).toBe('update');
    expect(accrualStep(exp(), exp(), false)).toBe('none');
  });

  it('удалённую вручную операцию правка не воскрешает', () => {
    expect(accrualStep(paid, paid, false)).toBe('none');
  });

  it('ищет по связи, затем осиротевшее с той же суммой и валютой, чужое не берёт', () => {
    const rows = [
      { id: 'a', expense_id: null, original_amount: 20, currency: 'BYN' },
      { id: 'b', expense_id: 'E', original_amount: 5, currency: 'EUR' },
      { id: 'c', expense_id: 'other', original_amount: 30, currency: 'PLN' },
    ];
    expect(findAccrual('E', [paid], rows)?.id).toBe('b');
    expect(findAccrual('X', [paid], rows)?.id).toBe('a');
    expect(findAccrual('X', [exp({ original_amount: 30, currency: 'PLN', paid_by_driver: true })], rows)).toBeNull();
    expect(findAccrual('X', [exp(), exp()], rows)).toBeNull();
  });

  it('примечание', () => {
    expect(accrualNotes('other', 'Такси', '90')).toBe('Расход по рейсу: other · Такси');
    expect(accrualNotes('salary', null, '90')).toBe('ЗП за рейс №90');
  });
});
