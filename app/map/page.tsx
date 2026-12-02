import { getSessionContext } from '../../lib/session';
import { redirect } from 'next/navigation';
import { scopedClient } from '../../lib/supabase/scoped';
import { createClient as createAdminClient } from '../../lib/supabase/admin';
import { buildRouteMap } from '../../lib/trip-route';
import { getScope, applyTripScope } from '../../lib/scope';
import { fetchAll, fetchAllByIds } from '../../lib/fetch-all';
import { deniedRedirect } from '../../lib/roles';
import { getT } from '../../lib/i18n/server';
import { cleanPoint, type MapTrip } from '../../lib/map-rules';
import MapExplorer from './MapExplorer';

export const dynamic = 'force-dynamic';

export default async function MapPage() {
  const { t } = await getT();
  const { role } = await getSessionContext();
  const denied = deniedRedirect(role, 'map.view');
  if (denied) redirect(denied);

  const scoped = await scopedClient();
  const scope = await getScope();

  const { data: tripsRaw, error } = await fetchAll(
    applyTripScope(
      scoped
        .from('trips')
        .select('id, trip_number, status, start_lat, start_lng, end_lat, end_lng, start_date, end_date, revenue_eur, truck_id, clients(name)'),
      scope,
    )
      .not('start_lat', 'is', null)
      .not('start_lng', 'is', null),
  );

  if (error) {
    return <div className="p-8 text-red-500">{t('today.tripsLoadError')} {error.message}</div>;
  }

  const rows = (tripsRaw || []) as any[];
  const tripIds = rows.map((r) => r.id);
  const truckIds = [...new Set(rows.map((r) => r.truck_id).filter(Boolean))] as string[];

  // Справочник машин — admin, как в остальных разделах; маршрут — из сегментов.
  const admin = await createAdminClient();
  const [{ data: segs }, { data: trucks }] = await Promise.all([
    tripIds.length
      ? fetchAllByIds(tripIds, (chunk) =>
          scoped
            .from('trip_segments')
            .select('trip_id, position, from_city, from_country, to_city, to_country')
            .in('trip_id', chunk),
        )
      : Promise.resolve({ data: [] as any[] }),
    truckIds.length
      ? fetchAllByIds(truckIds, (chunk) => admin.from('trucks').select('id, registration_number').in('id', chunk))
      : Promise.resolve({ data: [] as any[] }),
  ]);

  const routeMap = buildRouteMap(segs || []);
  const plate = new Map((trucks || []).map((x: any) => [x.id, x.registration_number as string]));

  const trips: MapTrip[] = rows.flatMap((r) => {
    const [startLat, startLng] = cleanPoint(r.start_lat, r.start_lng);
    if (startLat == null) return [];
    const [endLat, endLng] = cleanPoint(r.end_lat, r.end_lng);
    const route = routeMap.get(r.id);
    const client = Array.isArray(r.clients) ? r.clients[0]?.name : r.clients?.name;
    return [{
      id: r.id,
      trip_number: r.trip_number,
      status: r.status,
      start_lat: startLat,
      start_lng: startLng,
      end_lat: endLat,
      end_lng: endLng,
      start_date: r.start_date,
      end_date: r.end_date,
      revenue_eur: r.revenue_eur,
      client: client ?? null,
      truck: (r.truck_id && plate.get(r.truck_id)) || null,
      route: route?.route || null,
      from_city: route?.from_city || null,
      from_country: route?.from_country || null,
      to_city: route?.to_city || null,
      to_country: route?.to_country || null,
    }];
  });

  // Начало сегодняшнего дня (UTC): период считается по датам, не по секундам.
  const today = Date.parse(new Date().toISOString().slice(0, 10));
  return <MapExplorer trips={trips} now={today} />;
}
