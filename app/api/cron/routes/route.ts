import { NextResponse } from 'next/server';
import { fillRoutes } from '../../../../lib/routing/fill';
import { sendCronAlert } from '../../../../lib/cron-alert';

// Раз в сутки достраиваем маршруты по дорогам для новых заказов и заказов,
// у которых сменились координаты (карта, /map). Сервис не подключён — ничего не делаем.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const r = await fillRoutes(150);
  if (r.failed > 0) {
    await sendCronAlert('routes', `маршрутов не построено: ${r.failed}`);
  }
  return NextResponse.json(r);
}
