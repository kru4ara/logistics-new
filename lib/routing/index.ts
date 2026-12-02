import 'server-only';
import { geoapify, isGeoapifyConfigured } from './geoapify';
import { ROUTING_PROVIDER_IDS, type RoutingProvider, type RoutingProviderId } from './types';

const PROVIDERS: Record<RoutingProviderId, RoutingProvider> = { geoapify };
const configured: Record<RoutingProviderId, () => boolean> = { geoapify: isGeoapifyConfigured };

/**
 * Сервис маршрутов: ROUTING_PROVIDER=geoapify|…, а если не задан — тот, для которого задан ключ.
 * Ничего не задано — null: карта рисует дуги, как раньше.
 */
export function getRoutingProvider(): RoutingProvider | null {
  const explicit = (process.env.ROUTING_PROVIDER ?? '').trim().toLowerCase();
  if (explicit) {
    const id = ROUTING_PROVIDER_IDS.find((p) => p === explicit);
    return id && configured[id]() ? PROVIDERS[id] : null;
  }
  const id = ROUTING_PROVIDER_IDS.find((p) => configured[p]());
  return id ? PROVIDERS[id] : null;
}
