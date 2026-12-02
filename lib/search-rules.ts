/**
 * Поиск по справочникам (локации, клиенты) — чистые правила, покрыты тестами.
 * Регистр, диакритика (ó, ł, ç…) и порядок слов не важны:
 * «lodz kamex» найдёт «KAMEX Sp. z o.o. · Łódź».
 */

export type SearchOption = {
  value: string;
  label: string;
  /** вторая строка: город, страна, адрес */
  hint?: string | null;
  /** что ещё искать, но не показывать: индекс, улица, NIP */
  keywords?: string | null;
};

/** Нижний регистр без диакритики; ł/đ/ø/ß — вручную (NFD их не раскладывает). */
export function normSearch(s: string | null | undefined): string {
  return (s || '')
    .toLowerCase()
    .replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/ø/g, 'o').replace(/ß/g, 'ss').replace(/ё/g, 'е')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Подходящие варианты, лучшие сверху: название начинается с запроса →
 * слово названия начинается с запроса → совпадение где-то ещё.
 * Пустой запрос — все варианты в исходном порядке.
 */
export function searchOptions<T extends SearchOption>(options: T[], query: string, limit = 50): T[] {
  const q = normSearch(query);
  if (!q) return options.slice(0, limit);
  const words = q.split(' ');
  const scored: { o: T; score: number; i: number }[] = [];
  options.forEach((o, i) => {
    const label = normSearch(o.label);
    const all = `${label} ${normSearch(o.hint)} ${normSearch(o.keywords)}`;
    if (!words.every((w) => all.includes(w))) return;
    const score = label.startsWith(q) ? 0 : label.split(/[\s·,.\-/()]+/).some((w) => w.startsWith(words[0])) ? 1 : 2;
    scored.push({ o, score, i });
  });
  scored.sort((a, b) => a.score - b.score || a.i - b.i);
  return scored.slice(0, limit).map((s) => s.o);
}

/** Вариант для локации из справочника. */
export function locationOption(l: {
  id: string; name: string; city?: string | null; country?: string | null;
  postal_code?: string | null; address?: string | null; company_name?: string | null;
}): SearchOption {
  return {
    value: l.id,
    label: l.name,
    hint: [l.city, l.country].filter(Boolean).join(', ') || null,
    keywords: [l.postal_code, l.address, l.company_name].filter(Boolean).join(' ') || null,
  };
}
