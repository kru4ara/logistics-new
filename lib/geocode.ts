import 'server-only';
import { getCompany } from './company';
import { createClient } from './supabase/admin';
import { isGps, normAddress, streetQuery } from './geo-rules';
import { getRoutingProvider } from './routing';
/**
 * Единая функция геокодирования через Nominatim.
 *
 * Приоритет поиска:
 *   0. точка из справочника «Локации» с координатами (тот же адрес) — точно
 *   0.5 картографический сервис компании (lib/routing/, если умеет искать адреса):
 *       адрес целиком, затем индекс + город
 *   дальше — Nominatim (запасной, без ключа):
 *   1. улица с номером + город + страна (до здания)
 *   2. postal_code + country (центр почтового района)
 *   3. city + country
 *   4. city (без страны)
 *
 * Ограничения:
 *   - viewbox — Европа + MENA (без США/Азии)
 *   - countrycodes — страна из маппинга (если знаем)
 *   - city очищается от скобок ("Nola (NA)" → "Nola")
 */

// Бbox Европы + MENA: lon -25..60, lat 20..72 (W,S,E,N)
const VIEWBOX = '-25,20,60,72';

// Маппинг стран в ISO 2-letter для countrycodes в Nominatim
const COUNTRY_ISO: Record<string, string> = {
  // Английские
  'Italy': 'it', 'Poland': 'pl', 'Belarus': 'by', 'Germany': 'de',
  'France': 'fr', 'Netherlands': 'nl', 'Russia': 'ru', 'Lithuania': 'lt',
  'Latvia': 'lv', 'Estonia': 'ee', 'Ukraine': 'ua', 'Czechia': 'cz',
  'Czech Republic': 'cz', 'Slovakia': 'sk', 'Hungary': 'hu', 'Romania': 'ro',
  'Bulgaria': 'bg', 'Turkey': 'tr', 'Spain': 'es', 'Portugal': 'pt',
  'Belgium': 'be', 'Austria': 'at', 'Switzerland': 'ch', 'Denmark': 'dk',
  'Sweden': 'se', 'Norway': 'no', 'Finland': 'fi', 'Croatia': 'hr',
  'Serbia': 'rs', 'Slovenia': 'si', 'Greece': 'gr', 'Moldova': 'md',
  'Luxembourg': 'lu', 'Ireland': 'ie', 'United Kingdom': 'gb',
  'Bosnia and Herzegovina': 'ba', 'Montenegro': 'me', 'Albania': 'al',
  'North Macedonia': 'mk', 'Morocco': 'ma', 'Algeria': 'dz',
  'Tunisia': 'tn', 'Egypt': 'eg', 'Israel': 'il', 'Lebanon': 'lb',

  // Русские
  'Италия': 'it', 'Польша': 'pl', 'Беларусь': 'by', 'Германия': 'de',
  'Франция': 'fr', 'Голландия': 'nl', 'Нидерланды': 'nl', 'Россия': 'ru',
  'Литва': 'lt', 'Латвия': 'lv', 'Эстония': 'ee', 'Украина': 'ua',
  'Чехия': 'cz', 'Словакия': 'sk', 'Венгрия': 'hu', 'Румыния': 'ro',
  'Болгария': 'bg', 'Турция': 'tr', 'Испания': 'es', 'Португалия': 'pt',
  'Бельгия': 'be', 'Австрия': 'at', 'Швейцария': 'ch', 'Дания': 'dk',
  'Швеция': 'se', 'Норвегия': 'no', 'Финляндия': 'fi', 'Хорватия': 'hr',
  'Сербия': 'rs', 'Словения': 'si', 'Греция': 'gr', 'Молдова': 'md',
  'Люксембург': 'lu', 'Ирландия': 'ie', 'Великобритания': 'gb',
  'Босния и Герцеговина': 'ba', 'Черногория': 'me', 'Албания': 'al',
  'Северная Македония': 'mk', 'Марокко': 'ma', 'Алжир': 'dz',
  'Тунис': 'tn', 'Египет': 'eg', 'Израиль': 'il', 'Ливан': 'lb',
};

// Убирает из city всё в скобках: "Nola (NA)" → "Nola", "Warszawa (Mokotów)" → "Warszawa"
function cleanCity(city: string): string {
  return city.replace(/\s*\([^)]*\)/g, '').trim();
}

type GeoResult = { lat: number; lng: number } | null;

async function nominatimSearch(
  query: string | Record<string, string>,
  iso: string | undefined
): Promise<GeoResult> {
  const q =
    typeof query === 'string'
      ? `q=${encodeURIComponent(query)}`
      : Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const url =
    `https://nominatim.openstreetmap.org/search` +
    `?${q}` +
    `&format=json` +
    `&limit=1` +
    `&viewbox=${VIEWBOX}` +
    `&bounded=1` +
    (iso ? `&countrycodes=${iso}` : '');

  try {
    const res = await fetch(url, {
      cache: 'no-store',
      // Nominatim требует контакт в User-Agent — e-mail компании из настроек.
      headers: { 'User-Agent': `LogisticsCRM/1.0 (${(await getCompany()).email || 'no-contact'})` },
    });
    if (!res.ok) {
      console.error('[geocode] nominatim status', res.status);
      return null;
    }

    const data = await res.json();
    if (Array.isArray(data) && data.length > 0) {
      return {
        lat: parseFloat(data[0].lat),
        lng: parseFloat(data[0].lon),
      };
    }
    return null;
  } catch (e) {
    console.error('[geocode] error:', e);
    return null;
  }
}

/** Точка из справочника «Локации», у которой заданы координаты: тот же адрес и страна. */
async function directoryPoint(
  country: string,
  address: string | null | undefined,
  postalCode: string | null | undefined
): Promise<GeoResult> {
  const key = normAddress(address);
  if (!key) return null;
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from('locations')
      .select('address, postal_code, gps_lat, gps_lng')
      .eq('country', country)
      .not('gps_lat', 'is', null)
      .limit(1000);
    const postal = normAddress(postalCode);
    const hit = (data || []).find(
      (l) =>
        normAddress(l.address) === key &&
        (!postal || !l.postal_code || normAddress(l.postal_code) === postal) &&
        isGps(l.gps_lat, l.gps_lng)
    );
    return hit ? { lat: Number(hit.gps_lat), lng: Number(hit.gps_lng) } : null;
  } catch (e) {
    console.error('[geocode] directory:', e);
    return null;
  }
}

/**
 * Точная точка для документов (GPS в заявке перевозчику): только справочник
 * «Локации» с координатами или адрес, найденный до дома/улицы. Центр индекса
 * или города не годится — водитель поедет не туда, лучше не писать ничего.
 */
export async function exactPoint(
  country: string | null,
  city: string | null,
  postalCode: string | null,
  address: string | null,
): Promise<GeoResult> {
  if (!country) return null;
  const fromDirectory = await directoryPoint(country, address, postalCode);
  if (fromDirectory) return fromDirectory;
  const street = streetQuery(address);
  const maps = getRoutingProvider();
  if (!street || !maps?.geocode) return null;
  const place = [postalCode?.trim(), city ? cleanCity(city).split(',')[0].trim() : null].filter(Boolean).join(' ');
  const r = await maps.geocode([street, place, country].filter(Boolean).join(', '), COUNTRY_ISO[country]);
  return r?.precise ? { lat: r.lat, lng: r.lng } : null;
}

export async function geocode(
  city: string | null,
  country: string | null,
  postalCode?: string | null,
  address?: string | null
): Promise<GeoResult> {
  if (!country) return null;
  const iso = COUNTRY_ISO[country];
  const cleanedCity = city ? cleanCity(city).split(',')[0].trim() : null;
  const cleanedPostal = postalCode ? postalCode.trim() : null;

  // 0. Справочник с точными координатами
  const fromDirectory = await directoryPoint(country, address, postalCode);
  if (fromDirectory) return fromDirectory;

  // 0.5 Картографический сервис компании (ключ в проекте) — надёжнее публичного Nominatim
  const maps = getRoutingProvider();
  if (maps?.geocode) {
    const place = [cleanedPostal, cleanedCity].filter(Boolean).join(' ');
    const street = streetQuery(address);
    const full = [street, place, country].filter(Boolean).join(', ');
    const r = await maps.geocode(full, iso);
    if (r) return { lat: r.lat, lng: r.lng };
    if (street && place) {
      const r2 = await maps.geocode(`${place}, ${country}`, iso);
      if (r2) return { lat: r2.lat, lng: r2.lng };
    }
  }

  // 1. Улица с номером — до здания (поиск по полям, а не одной строкой)
  const street = streetQuery(address);
  if (street && cleanedCity) {
    const r = await nominatimSearch({ street, city: cleanedCity }, iso);
    if (r) return r;
  }

  // 1. postal_code + country (самый точный)
  if (cleanedPostal) {
    const r = await nominatimSearch(`${cleanedPostal}, ${country}`, iso);
    if (r) return r;
  }

  // 2. city + country
  if (cleanedCity) {
    const r = await nominatimSearch(`${cleanedCity}, ${country}`, iso);
    if (r) return r;

    // 3. city без страны (последний шанс)
    const r2 = await nominatimSearch(cleanedCity, iso);
    if (r2) return r2;
  }

  return null;
}
