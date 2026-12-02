'use server';

import { revalidatePath } from 'next/cache';
import { requireCapability } from '../../lib/require-office';
import { fillRoutes } from '../../lib/routing/fill';

/** Сколько новых маршрутов считать за одно нажатие (лимит сервиса и время ответа). */
const BUILD_LIMIT = 40;

/** Кнопка на карте: достроить маршруты по дорогам. Офис и менеджер (меняется только кэш линий карты). */
export async function buildMapRoutes(): Promise<{ ok: boolean; built: number; reused: number; failed: number; left: number }> {
  await requireCapability('trips.editAny');
  const r = await fillRoutes(BUILD_LIMIT);
  revalidatePath('/map');
  return { ok: r.configured && r.failed >= 0, built: r.built, reused: r.reused, failed: r.failed, left: r.left };
}
