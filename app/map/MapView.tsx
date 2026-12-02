'use client';

import { useEffect, useMemo, useRef } from 'react';
import { CircleMarker, MapContainer, Polyline, Popup, TileLayer, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { Maximize2 } from 'lucide-react';
import type { Locale } from '../../lib/i18n/config';
import { formatDate, formatEur } from '../../lib/i18n/format';
import { arcPoints, hasRoute, statusColor, type MapTrip } from '../../lib/map-rules';

export type MapCanvasProps = {
  trips: MapTrip[];
  selectedId: string | null;
  hoveredId: string | null;
  onSelect: (id: string | null) => void;
  /** меняется — карта заново охватывает все видимые рейсы */
  fitKey: string;
  labels: { openTrip: string; fit: string; noUnload: string; status: (s: string) => string };
  locale: Locale;
};

const LOAD = '#334155';
const UNLOAD = '#0f172a';

function pointsOf(trips: MapTrip[]): L.LatLngExpression[] {
  const pts: L.LatLngExpression[] = [];
  for (const t of trips) {
    if (t.start_lat != null && t.start_lng != null) pts.push([t.start_lat, t.start_lng]);
    if (t.end_lat != null && t.end_lng != null) pts.push([t.end_lat, t.end_lng]);
  }
  return pts;
}

/** Охват: все видимые рейсы при смене фильтров, выбранный — крупно. */
function Viewport({ trips, selected, fitKey }: { trips: MapTrip[]; selected: MapTrip | null; fitKey: string }) {
  const map = useMap();
  const tripsRef = useRef(trips);
  useEffect(() => {
    tripsRef.current = trips;
  }, [trips]);

  useEffect(() => {
    const pts = pointsOf(tripsRef.current);
    if (pts.length === 0) return;
    map.flyToBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: 7, duration: 0.6 });
  }, [map, fitKey]);

  useEffect(() => {
    if (!selected) return;
    const pts = pointsOf([selected]);
    if (pts.length === 1) map.flyTo(pts[0], Math.max(map.getZoom(), 7), { duration: 0.6 });
    else if (pts.length > 1) map.flyToBounds(L.latLngBounds(pts), { padding: [80, 80], maxZoom: 8, duration: 0.6 });
  }, [map, selected]);

  return null;
}

function FitButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="absolute right-3 top-3 z-[500] inline-flex items-center gap-1.5 rounded-lg bg-white/95 backdrop-blur px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-soft ring-1 ring-slate-200 hover:bg-white"
    >
      <Maximize2 className="w-3.5 h-3.5" strokeWidth={2.2} />
      {label}
    </button>
  );
}

export default function MapView({ trips, selectedId, hoveredId, onSelect, fitKey, labels, locale }: MapCanvasProps) {
  const focus = hoveredId ?? selectedId;
  const selected = useMemo(() => trips.find((t) => t.id === selectedId) ?? null, [trips, selectedId]);
  const arcs = useMemo(
    () => trips.filter(hasRoute).map((t) => ({
      trip: t,
      // По дорогам, если маршрут посчитан; иначе — дуга «откуда → куда».
      pts: t.road ?? arcPoints([t.start_lat!, t.start_lng!], [t.end_lat!, t.end_lng!]),
    })),
    [trips],
  );
  const fitRerender = useRef<(() => void) | null>(null);

  // Выбранный — поверх остальных: рисуем его последним.
  const ordered = useMemo(
    () => [...arcs].sort((a, b) => Number(a.trip.id === focus) - Number(b.trip.id === focus)),
    [arcs, focus],
  );

  return (
    <div className="relative h-full w-full">
      <MapContainer
        center={[51, 15]}
        zoom={5}
        minZoom={3}
        zoomControl={false}
        style={{ height: '100%', width: '100%', background: '#f1f5f9' }}
        scrollWheelZoom
      >
        {/* OpenStreetMap: без ключа (CARTO стал отдавать «API KEY REQUIRED»).
            Приглушённые цвета — класс map-tiles-soft в globals.css. */}
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
          className="map-tiles-soft"
        />
        <ZoomBottomRight />
        <Viewport trips={trips} selected={selected} fitKey={fitKey} />
        <FitBridge register={(f) => (fitRerender.current = f)} trips={trips} />

        {ordered.map(({ trip, pts }) => {
          const on = trip.id === focus;
          const dim = focus != null && !on;
          return (
            <Polyline
              key={`arc-${trip.id}`}
              positions={pts}
              pathOptions={{
                color: statusColor(trip.status),
                weight: on ? 5 : 2.5,
                opacity: dim ? 0.15 : on ? 1 : 0.65,
                lineCap: 'round',
                lineJoin: 'round',
                dashArray: trip.road ? undefined : '6 6',
              }}
              eventHandlers={{ click: () => onSelect(trip.id) }}
            >
              <Tooltip sticky direction="top" opacity={1}>
                <b>№{trip.trip_number ?? '—'}</b> · {trip.from_city} → {trip.to_city}
              </Tooltip>
            </Polyline>
          );
        })}

        {trips.map((trip) => {
          const on = trip.id === focus;
          const dim = focus != null && !on;
          return (
            <CircleMarker
              key={`a-${trip.id}`}
              center={[trip.start_lat!, trip.start_lng!]}
              radius={on ? 6 : 4}
              pathOptions={{ color: LOAD, weight: 2, fillColor: '#fff', fillOpacity: 1, opacity: dim ? 0.3 : 1 }}
              eventHandlers={{ click: () => onSelect(trip.id) }}
            />
          );
        })}

        {arcs.map(({ trip }) => {
          const on = trip.id === focus;
          const dim = focus != null && !on;
          return (
            <CircleMarker
              key={`b-${trip.id}`}
              center={[trip.end_lat!, trip.end_lng!]}
              radius={on ? 7 : 5}
              pathOptions={{ color: '#fff', weight: 2, fillColor: UNLOAD, fillOpacity: dim ? 0.3 : 1, opacity: dim ? 0.3 : 1 }}
              eventHandlers={{ click: () => onSelect(trip.id) }}
            >
              {on && (
                <Tooltip permanent direction="right" offset={[8, 0]} className="map-num-label">
                  №{trip.trip_number ?? '—'}
                </Tooltip>
              )}
            </CircleMarker>
          );
        })}

        {selected && (
          <Popup
            key={selected.id}
            position={hasRoute(selected) ? [selected.end_lat!, selected.end_lng!] : [selected.start_lat!, selected.start_lng!]}
            offset={[0, -6]}
            eventHandlers={{ remove: () => onSelect(null) }}
          >
            <TripCard trip={selected} labels={labels} locale={locale} />
          </Popup>
        )}
      </MapContainer>
      <FitButton label={labels.fit} onClick={() => fitRerender.current?.()} />
    </div>
  );
}

/** Кнопка «Показать все» живёт вне MapContainer — мост к карте. */
function FitBridge({ register, trips }: { register: (f: () => void) => void; trips: MapTrip[] }) {
  const map = useMap();
  const tripsRef = useRef(trips);
  useEffect(() => {
    tripsRef.current = trips;
  }, [trips]);
  useEffect(() => {
    register(() => {
      const pts = pointsOf(tripsRef.current);
      if (pts.length) map.flyToBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: 7, duration: 0.6 });
    });
  }, [map, register]);
  return null;
}

function ZoomBottomRight() {
  const map = useMap();
  useEffect(() => {
    const z = L.control.zoom({ position: 'bottomright' }).addTo(map);
    return () => {
      z.remove();
    };
  }, [map]);
  return null;
}

function TripCard({ trip, labels, locale }: { trip: MapTrip; labels: MapCanvasProps['labels']; locale: Locale }) {
  return (
    <div style={{ fontFamily: 'inherit', minWidth: 220 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
        <b style={{ fontSize: 15, color: '#0f172a' }}>№{trip.trip_number ?? '—'}</b>
        <span style={{ fontSize: 11, fontWeight: 600, color: statusColor(trip.status) }}>{labels.status(trip.status)}</span>
      </div>
      {trip.client && <div style={{ fontSize: 13, color: '#334155', marginBottom: 6 }}>{trip.client}</div>}
      <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.5 }}>
        <div>
          <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 9, border: `2px solid ${LOAD}`, marginRight: 6 }} />
          {[trip.from_city, trip.from_country].filter(Boolean).join(', ') || '—'}
          <span style={{ color: '#94a3b8' }}> · {formatDate(trip.start_date, locale)}</span>
        </div>
        <div>
          <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 9, background: UNLOAD, marginRight: 6 }} />
          {hasRoute(trip) ? [trip.to_city, trip.to_country].filter(Boolean).join(', ') || '—' : labels.noUnload}
          {trip.end_date && <span style={{ color: '#94a3b8' }}> · {formatDate(trip.end_date, locale)}</span>}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, paddingTop: 8, borderTop: '1px solid #f1f5f9' }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>
          {trip.revenue_eur ? formatEur(trip.revenue_eur) : ''}
          {trip.truck && <span style={{ fontWeight: 500, color: '#64748b' }}> {trip.revenue_eur ? '· ' : ''}{trip.truck}</span>}
          {trip.road_km != null && <span style={{ fontWeight: 500, color: '#64748b' }}> · {trip.road_km.toLocaleString(locale)} km</span>}
        </span>
        <a href={`/trips/${trip.id}`} style={{ color: '#4f46e5', fontWeight: 600, fontSize: 12 }}>
          {labels.openTrip} →
        </a>
      </div>
    </div>
  );
}
