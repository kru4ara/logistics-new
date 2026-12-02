'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { useT } from './I18nProvider';

/** Поиск над списком справочника: пишет ?q= в адрес (список фильтрует сервер), с задержкой 250 мс. */
export default function ListSearch({ placeholder }: { placeholder?: string }) {
  const { t } = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const first = useRef(true);

  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const id = setTimeout(() => {
      const next = new URLSearchParams(params.toString());
      if (q.trim()) next.set('q', q.trim());
      else next.delete('q');
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }, 250);
    return () => clearTimeout(id);
    // params не в зависимостях: иначе каждая замена адреса перезапускала бы таймер
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, pathname, router]);

  return (
    <div className="relative w-full sm:max-w-md">
      <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" strokeWidth={2} />
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={placeholder ?? t('search.list')}
        aria-label={placeholder ?? t('search.list')}
        autoFocus
        className="input !pl-9 !pr-9"
      />
      {q && (
        <button type="button" aria-label={t('search.clear')} onClick={() => setQ('')}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700">
          <X className="w-4 h-4" strokeWidth={2} />
        </button>
      )}
    </div>
  );
}
