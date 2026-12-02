/**
 * Чистые правила точных координат (без сети и Supabase) — покрыты тестами.
 *
 *  - parseGps: координаты, вставленные из Google Maps / OSM / навигатора;
 *  - normAddress: сравнение адресов справочника и заказа без регистра,
 *    пробелов и знаков препинания;
 *  - streetQuery: адрес «как пишут в заявках» → улица для поиска по карте.
 */

/** Есть обе координаты, в пределах Земли и это не (0, 0). */
export function isGps(lat: number | null | undefined, lng: number | null | undefined): boolean {
  return (
    lat != null && lng != null &&
    Number.isFinite(lat) && Number.isFinite(lng) &&
    Math.abs(lat) <= 90 && Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

/**
 * «52.1312, 23.5901», «52,1312 23,5901», «52.1312;23.5901»,
 * ссылка Google Maps (…/@52.1312,23.5901,17z или ?q=52.1312,23.5901).
 * Пусто → null; не координаты → 'invalid'.
 */
export function parseGps(input: string | null | undefined): { lat: number; lng: number } | null | 'invalid' {
  const s = (input || '').trim();
  if (!s) return null;
  const at = s.match(/@(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/);
  const q = s.match(/[?&](?:q|query|ll)=(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/);
  const plain = s.match(/^(-?\d{1,2}(?:[.,]\d+)?)\s*[,; ]\s*(-?\d{1,3}(?:[.,]\d+)?)$/);
  const m = at || q || plain;
  if (!m) return 'invalid';
  const lat = Number(m[1].replace(',', '.'));
  const lng = Number(m[2].replace(',', '.'));
  return isGps(lat, lng) ? { lat, lng } : 'invalid';
}

/** Строка для поля «координаты» в форме. */
export const formatGps = (lat: number | null | undefined, lng: number | null | undefined): string =>
  isGps(lat, lng) ? `${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}` : '';

/** Адрес для сравнения: нижний регистр, только буквы и цифры. */
export const normAddress = (s: string | null | undefined): string =>
  (s || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Улица с номером для поиска по карте. Убирает то, что сбивает поиск:
 * скобки, «N.»/«nr»/«house»/«дом», «SN»/«s/n» (без номера), «St.»/«ul.».
 * Слишком общий адрес (район, сельсовет, километр трассы) → null.
 */
export function streetQuery(address: string | null | undefined): string | null {
  let s = (address || '').replace(/\([^)]*\)/g, ' ');
  if (!s.trim()) return null;
  if (/selsoviet|сельсовет|municipality|region|\bkm\b|lotto|blocco/i.test(s)) return null;
  s = s
    .replace(/\b(n\.|nr\.?|no\.|№|house|дом|д\.)\s*/gi, ' ')
    .replace(/\b(s\/n|sn)\b/gi, ' ')
    .replace(/\b(st\.|street|ul\.|ул\.)\s*/gi, ' ')
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length >= 3 ? s : null;
}
