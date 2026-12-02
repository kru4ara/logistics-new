import { describe, it, expect } from 'vitest';
import { normSearch, searchOptions, locationOption } from '../search-rules';

const opts = [
  { value: '1', label: 'Terminal Kleyniki', hint: 'Brest, Belarus', keywords: '225038' },
  { value: '2', label: 'KAMEX Sp. z o.o.', hint: 'Łódź, Poland', keywords: '90-001 Piotrkowska 1' },
  { value: '3', label: 'Brest Dubrovskaya', hint: 'Brest, Belarus', keywords: '224025' },
  { value: '4', label: 'Interporto di Nola', hint: 'Nola, Italy', keywords: '80035' },
];

describe('search-rules', () => {
  it('нормализация: регистр, диакритика, ł', () => {
    expect(normSearch('  Łódź  Piotrkowska ')).toBe('lodz piotrkowska');
    expect(normSearch('Lliçà de Vall')).toBe('llica de vall');
    expect(normSearch(null)).toBe('');
  });

  it('пустой запрос — всё по порядку', () => {
    expect(searchOptions(opts, '').map((o) => o.value)).toEqual(['1', '2', '3', '4']);
  });

  it('по городу, индексу, улице; слова в любом порядке', () => {
    expect(searchOptions(opts, 'lodz').map((o) => o.value)).toEqual(['2']);
    expect(searchOptions(opts, '225038').map((o) => o.value)).toEqual(['1']);
    expect(searchOptions(opts, 'piotrkowska kamex').map((o) => o.value)).toEqual(['2']);
    expect(searchOptions(opts, 'nothing here')).toEqual([]);
  });

  it('ранжирование: начало названия выше совпадения в городе', () => {
    expect(searchOptions(opts, 'brest').map((o) => o.value)).toEqual(['3', '1']);
  });

  it('лимит', () => {
    expect(searchOptions(opts, '', 2)).toHaveLength(2);
  });

  it('вариант локации', () => {
    expect(locationOption({ id: 'x', name: 'A', city: 'Brest', country: 'Belarus', postal_code: '225038', address: null }))
      .toEqual({ value: 'x', label: 'A', hint: 'Brest, Belarus', keywords: '225038' });
  });
});
