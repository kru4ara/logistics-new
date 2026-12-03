'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { searchOptions, type SearchOption } from '../../lib/search-rules';
import { useT } from './I18nProvider';

/**
 * Выбор из длинного справочника с поиском (вместо <select>):
 * печатаешь — список сужается; стрелки, Enter, Esc работают.
 *
 * Два режима:
 *  - поле формы: `name` → скрытый input с выбранным значением (как у <select>);
 *  - «заполнить из справочника»: `resetOnPick` — после выбора поле снова пустое,
 *    значение уходит в `onChange`.
 */
export default function SearchSelect({
  options,
  value,
  defaultValue = '',
  onChange,
  name,
  id,
  placeholder,
  emptyLabel,
  resetOnPick = false,
  className = 'input',
  ariaLabel,
  required = false,
}: {
  options: SearchOption[];
  /** управляемое значение; без него — своё состояние от defaultValue */
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  name?: string;
  id?: string;
  placeholder?: string;
  /** вариант «пусто» первой строкой (например «Все клиенты» или «Не выбран») */
  emptyLabel?: string;
  resetOnPick?: boolean;
  className?: string;
  ariaLabel?: string;
  /** как required у <select>: форма не отправится без выбора, браузер подсветит поле */
  required?: boolean;
}) {
  const { t } = useT();
  const [inner, setInner] = useState(defaultValue);
  const current = value ?? inner;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();

  const selected = options.find((o) => o.value === current) ?? null;
  const found = useMemo(() => searchOptions(options, query), [options, query]);
  const rows = useMemo(
    () => (emptyLabel != null && !query ? [{ value: '', label: emptyLabel } as SearchOption, ...found] : found),
    [emptyLabel, query, found],
  );

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const pick = (v: string) => {
    if (!resetOnPick && value === undefined) setInner(v);
    onChange?.(v);
    setOpen(false);
    setQuery('');
    input.current?.blur();
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, rows.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') {
      // Enter внутри формы не отправляет её, а выбирает вариант.
      if (open && rows[active]) { e.preventDefault(); pick(rows[active].value); }
    } else if (e.key === 'Escape') { setOpen(false); setQuery(''); }
  };

  const shown = open ? query : resetOnPick ? '' : selected?.label ?? '';

  return (
    <div ref={box} className="relative">
      {name && <input type="hidden" name={name} value={resetOnPick ? '' : current} />}
      {required && !resetOnPick && (
        // Невидимое обязательное поле поверх нижнего края: браузерная проверка формы
        // показывает подсказку у поиска и фокусирует его.
        <input
          tabIndex={-1}
          aria-hidden
          required
          value={current}
          onChange={() => {}}
          onFocus={() => input.current?.focus()}
          className="absolute bottom-0 left-1/2 h-px w-px opacity-0 pointer-events-none"
        />
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" strokeWidth={2} />
        <input
          ref={input}
          id={id}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-controls={listId}
          autoComplete="off"
          value={shown}
          placeholder={selected && !resetOnPick ? selected.label : placeholder ?? t('search.placeholder')}
          onFocus={() => { setOpen(true); setActive(0); }}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(0); }}
          onKeyDown={onKey}
          className={`${className} !pl-9 !pr-9`}
        />
        {!resetOnPick && current && emptyLabel != null ? (
          <button
            type="button"
            aria-label={t('search.clear')}
            onClick={() => pick('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" strokeWidth={2} />
          </button>
        ) : (
          <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" strokeWidth={2} />
        )}
      </div>

      {open && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          className="absolute z-50 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
        >
          {rows.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">{t('search.nothing')}</li>}
          {rows.map((o, i) => (
            <li
              key={o.value || '__empty'}
              data-i={i}
              role="option"
              aria-selected={o.value === current}
              onMouseDown={(e) => { e.preventDefault(); pick(o.value); }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 text-sm ${i === active ? 'bg-brand-50' : ''} ${o.value === current && !resetOnPick ? 'font-semibold text-brand-700' : 'text-slate-800'}`}
            >
              <div className="truncate">{o.label}</div>
              {o.hint && <div className="truncate text-xs text-slate-500">{o.hint}</div>}
            </li>
          ))}
          {found.length === 50 && <li className="px-3 py-1.5 text-xs text-slate-400">{t('search.more')}</li>}
        </ul>
      )}
    </div>
  );
}
