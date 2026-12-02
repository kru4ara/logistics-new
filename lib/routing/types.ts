// Маршруты по дорогам. Каждый сервис — модуль в lib/routing/, выбор —
// ROUTING_PROVIDER (или по заданному ключу). Код вне модуля имени сервиса не знает.

import type { LatLng } from '../route-rules';

export type RoutingProviderId = 'geoapify';
export const ROUTING_PROVIDER_IDS: readonly RoutingProviderId[] = ['geoapify'];

/** Маршрут в общих единицах: линия [lat, lng], метры, секунды. */
export type RoadRoute = { line: LatLng[]; meters: number | null; seconds: number | null };

/** Точка по адресу; precise — найден дом/улица, а не центр индекса или города. */
export type GeoPoint = { lat: number; lng: number; precise: boolean };

export interface RoutingProvider {
  id: RoutingProviderId;
  name: string;
  /** Маршрут грузовика через точки по порядку; не нашёлся — null. */
  route(points: LatLng[]): Promise<RoadRoute | null>;
  /** Координаты по адресу одной строкой; iso — код страны (pl, it…). Не умеет — нет метода. */
  geocode?(text: string, iso?: string): Promise<GeoPoint | null>;
}
