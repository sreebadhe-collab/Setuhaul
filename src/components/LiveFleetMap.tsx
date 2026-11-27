import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useAdvancedMarkerRef,
  useMap,
} from '@vis.gl/react-google-maps';
import { Compass, LocateFixed, Navigation, Play, Search, Square, Warehouse, X } from 'lucide-react';
import { Facility, Shipment } from '../types/logistics';
import { SEED_SHIPMENTS } from '../data/seedData';
import { formatIstTime, getShipmentDirection } from '../lib/schedulingEngine';
import { formatFirestoreErrorMessage } from '../firebase';
import { dispatchPushNotification, updateShipmentGps } from '../services/firestoreService';

interface Props {
  facilities: Facility[];
  shipments: Shipment[];
  currentUid: string;
}

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';
const DEFAULT_MAP_CENTER = { lat: 27.45, lng: 76.15 };
const MAPS_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

// India logistics bounding box to detect corrupted non-truck device GPS fixes
const isOutsideLogisticsCorridor = (lat: number, lng: number, corridor?: string): boolean => {
  if (corridor === 'Live Device GPS Fix') return true;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return true;
  return lat < 6 || lat > 37 || lng < 68 || lng > 98;
};

const getFallbackTruckPosition = (
  shp: Shipment,
  facilities: Facility[]
): { lat: number; lng: number; corridor: string } => {
  const seeded = SEED_SHIPMENTS.find((s) => s.shipment_id === shp.shipment_id);
  if (seeded) {
    return {
      lat: seeded.gps_lat,
      lng: seeded.gps_lng,
      corridor: seeded.gps_corridor || 'NH-48 Active Transit',
    };
  }
  const dest =
    facilities.find((f) => f.facility_id === shp.destination_facility_id) ||
    facilities.find((f) => f.facility_id === shp.origin_facility_id) ||
    facilities[0];
  const baseLat = dest ? dest.lat : 27.45;
  const baseLng = dest ? dest.lng : 76.15;
  const dir = getShipmentDirection(shp);
  return {
    lat: Number((baseLat + (dir === 'outbound' ? -0.18 : 0.32)).toFixed(5)),
    lng: Number((baseLng + (dir === 'outbound' ? 0.22 : 0.28)).toFixed(5)),
    corridor:
      dir === 'outbound'
        ? `Outbound from ${dest?.city || 'Warehouse'} → ${shp.destination_city || shp.customer_name || 'Customer Site'}`
        : `Highway Approach → ${dest?.facility_name || 'Warehouse'}`,
  };
};

interface MapCameraControllerProps {
  focusTarget: { lat: number; lng: number; zoom?: number; seq: number } | null;
}

const MapCameraController: React.FC<MapCameraControllerProps> = ({ focusTarget }) => {
  const map = useMap();

  useEffect(() => {
    if (!map || !focusTarget) return;
    map.panTo({ lat: focusTarget.lat, lng: focusTarget.lng });
    if (focusTarget.zoom && (map.getZoom() ?? 7) < focusTarget.zoom) {
      map.setZoom(focusTarget.zoom);
    }
  }, [map, focusTarget]);

  return null;
};

interface TruckMarkerProps {
  shipment: Shipment;
  isSelected: boolean;
  onSelect: () => void;
  onClose: () => void;
  onNotifyCustomer: (shp: Shipment) => void;
}

const TruckMarker: React.FC<TruckMarkerProps> = ({
  shipment,
  isSelected,
  onSelect,
  onClose,
  onNotifyCustomer,
}) => {
  const [markerRef, marker] = useAdvancedMarkerRef();

  const markerBg =
    shipment.current_status === 'escalated' || shipment.current_status === 'delayed'
      ? '#DC2626'
      : shipment.current_status === 'unloading' || shipment.current_status === 'at_gate'
      ? '#16A34A'
      : '#1D4ED8';

  const dir = getShipmentDirection(shipment);
  if (!Number.isFinite(shipment.gps_lat) || !Number.isFinite(shipment.gps_lng)) {
    return null;
  }

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: shipment.gps_lat, lng: shipment.gps_lng }}
        onClick={onSelect}
        title={`${shipment.shipment_id} — ${shipment.driver_name}`}
      >
        <div
          className={`px-2 py-1 rounded-md text-white font-mono text-[11px] font-semibold shadow-md border flex items-center gap-1 cursor-pointer select-none ${
            isSelected ? 'border-amber-300 ring-2 ring-amber-400 scale-110' : 'border-white'
          }`}
          style={{ backgroundColor: markerBg }}
        >
          <span>{shipment.shipment_id.replace('SHP', '')}</span>
          {shipment.required_dock_type !== 'Standard' && (
            <span className="opacity-85 text-[9px]">
              {shipment.required_dock_type === 'Reefer' ? 'RF' : 'HV'}
            </span>
          )}
        </div>
      </AdvancedMarker>

      {isSelected && marker && (
        <InfoWindow anchor={marker} maxWidth={285} onCloseClick={onClose}>
          <div className="p-1 text-xs text-slate-800 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono font-bold text-slate-900">
                {shipment.shipment_id} · {dir === 'outbound' ? 'FROM' : dir === 'transfer' ? 'TRANSFER' : 'TO'}
              </span>
              <span className="font-semibold text-slate-600">{shipment.priority_code}</span>
            </div>
            <p className="font-semibold text-slate-900">
              {shipment.driver_name} · {shipment.registration_number}
            </p>
            <p className="text-slate-600 font-medium">{shipment.carrier_name || shipment.carrier_id}</p>
            <p className="text-slate-600">{shipment.gps_corridor}</p>
            <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-100 font-mono text-[11px]">
              <div>ETA: {formatIstTime(shipment.latest_eta_ts)} IST</div>
              <div>Speed: {shipment.gps_speed_kmh ?? 0} km/h</div>
              <div>Bay: {shipment.current_dock_code || shipment.outbound_dock_code || 'Pending'}</div>
              <div>Delay: {shipment.delay_minutes ? `+${shipment.delay_minutes}m` : 'On time'}</div>
            </div>
            <p className="font-mono text-[10px] text-slate-500">
              Truck GPS: {shipment.gps_lat.toFixed(4)}°N, {shipment.gps_lng.toFixed(4)}°E
            </p>
            <button
              type="button"
              onClick={() => onNotifyCustomer(shipment)}
              className="w-full mt-1.5 py-1.5 px-2.5 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-medium rounded-md"
            >
              Send Live ETA Alert to Customer
            </button>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

const FacilityMarker: React.FC<{ facility: Facility }> = ({ facility }) => {
  if (!Number.isFinite(facility.lat) || !Number.isFinite(facility.lng)) {
    return null;
  }
  return (
    <AdvancedMarker
      position={{ lat: facility.lat, lng: facility.lng }}
      title={facility.facility_name}
    >
      <div className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-semibold shadow-md border-2 border-amber-400 flex items-center gap-1.5 whitespace-nowrap">
        <Warehouse className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        <span>{facility.facility_name}</span>
      </div>
    </AdvancedMarker>
  );
};

export const LiveFleetMap: React.FC<Props> = ({ facilities, shipments, currentUid }) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState<'all' | 'delayed' | 'active'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lng: number; zoom?: number; seq: number } | null>(null);

  const shipmentsRef = useRef<Shipment[]>(shipments);
  const facilitiesRef = useRef<Facility[]>(facilities);
  const selectedIdRef = useRef<string | null>(selectedId);

  useEffect(() => {
    shipmentsRef.current = shipments;
  }, [shipments]);

  useEffect(() => {
    facilitiesRef.current = facilities;
  }, [facilities]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const trackedShipments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return shipments.filter((s) => {
      if (s.current_status === 'cancelled' || s.current_status === 'completed') return false;
      if (filterStatus === 'delayed') {
        const isDelayed = s.current_status === 'delayed' || s.current_status === 'escalated' || (s.delay_minutes || 0) >= 30;
        if (!isDelayed) return false;
      } else if (filterStatus === 'active') {
        if (s.current_status !== 'out_for_delivery' && s.current_status !== 'in_transit') return false;
      }
      if (!q) return true;
      return (
        s.shipment_id.toLowerCase().includes(q) ||
        (s.carrier_name || '').toLowerCase().includes(q) ||
        (s.carrier_id || '').toLowerCase().includes(q) ||
        s.driver_name.toLowerCase().includes(q) ||
        (s.registration_number || '').toLowerCase().includes(q)
      );
    });
  }, [shipments, filterStatus, searchQuery]);

  const focusOnTruck = (shp: Shipment, zoom = 9) => {
    setSelectedId(shp.shipment_id);
    if (Number.isFinite(shp.gps_lat) && Number.isFinite(shp.gps_lng)) {
      setFocusTarget({ lat: shp.gps_lat, lng: shp.gps_lng, zoom, seq: Date.now() });
    }
  };

  // Real-time Truck GPS Telemetry Stream: moves trucks strictly along their highway corridors
  // (never uses browser/user geolocation) and auto-repairs any stale device coordinates.
  useEffect(() => {
    if (!simulating) return;

    let cancelled = false;

    const tick = async (isInitialTick: boolean) => {
      const currentShipments = shipmentsRef.current;
      const currentFacilities = facilitiesRef.current;
      if (currentShipments.length === 0) return;

      // 1. Repair any active truck that was previously overwritten with a browser/user location
      const corrupted = currentShipments.filter(
        (s) =>
          s.current_status !== 'completed' &&
          s.current_status !== 'cancelled' &&
          isOutsideLogisticsCorridor(s.gps_lat, s.gps_lng, s.gps_corridor)
      );
      for (const badShp of corrupted) {
        if (cancelled) return;
        const fixed = getFallbackTruckPosition(badShp, currentFacilities);
        try {
          await updateShipmentGps(
            badShp.shipment_id,
            fixed.lat,
            fixed.lng,
            badShp.gps_speed_kmh || 54,
            fixed.corridor
          );
        } catch (err) {
          console.warn(`GPS repair skipped for ${badShp.shipment_id}:`, err);
        }
      }

      // 2. Select moving trucks (always prioritizing the currently selected truck if active)
      const movingPool = currentShipments.filter((s) =>
        ['in_transit', 'out_for_delivery', 'delayed', 'escalated', 'planned'].includes(s.current_status)
      );

      const prioritized: Shipment[] = [];
      const selectedShp = selectedIdRef.current
        ? movingPool.find((s) => s.shipment_id === selectedIdRef.current)
        : undefined;
      if (selectedShp) prioritized.push(selectedShp);
      for (const s of movingPool) {
        if (prioritized.length >= 6) break;
        if (!prioritized.some((p) => p.shipment_id === s.shipment_id)) {
          prioritized.push(s);
        }
      }

      let leadTruckUpdate: {
        shipment_id: string;
        driver_name: string;
        corridor: string;
        lat: number;
        lng: number;
        speed: number;
      } | null = null;

      let updatedCount = 0;

      for (const shp of prioritized) {
        if (cancelled) return;
        const dir = getShipmentDirection(shp);
        const startPos = isOutsideLogisticsCorridor(shp.gps_lat, shp.gps_lng, shp.gps_corridor)
          ? getFallbackTruckPosition(shp, currentFacilities)
          : {
              lat: shp.gps_lat,
              lng: shp.gps_lng,
              corridor: shp.gps_corridor || 'NH-48 Active Transit',
            };

        let nextLat = startPos.lat;
        let nextLng = startPos.lng;
        let nextCorridor = startPos.corridor;

        if (dir === 'outbound') {
          // Move outbound truck along its delivery corridor away from origin warehouse
          const origin =
            currentFacilities.find((f) => f.facility_id === shp.origin_facility_id) ||
            currentFacilities.find((f) => f.facility_id === shp.destination_facility_id);
          const refLat = origin ? origin.lat : 27.45;
          const refLng = origin ? origin.lng : 76.15;
          const dLat = startPos.lat - refLat;
          const dLng = startPos.lng - refLng;
          const dist = Math.hypot(dLat, dLng);
          const dirLat = dist > 0.01 ? dLat / dist : -0.65;
          const dirLng = dist > 0.01 ? dLng / dist : 0.76;
          const step = 0.024;
          if (dist > 1.8) {
            // Keep outbound truck within visible regional corridor
            nextLat = refLat + dirLat * 0.25;
            nextLng = refLng + dirLng * 0.25;
          } else {
            nextLat = startPos.lat + dirLat * step;
            nextLng = startPos.lng + dirLng * step;
          }
          if (!nextCorridor || nextCorridor === 'Live Device GPS Fix') {
            nextCorridor = `Outbound Delivery → ${shp.destination_city || shp.customer_name || 'Customer Site'}`;
          }
        } else {
          // Inbound or inter-warehouse transfer: advance smoothly toward destination warehouse
          const dest = currentFacilities.find((f) => f.facility_id === shp.destination_facility_id);
          if (!dest) continue;
          const dLat = dest.lat - startPos.lat;
          const dLng = dest.lng - startPos.lng;
          const dist = Math.hypot(dLat, dLng);
          const step = 0.025;

          if (dist < 0.02) {
            // Arrived at approach gate — keep gently positioned near approach road
            nextLat = dest.lat + 0.012;
            nextLng = dest.lng + 0.012;
            nextCorridor = `${dest.facility_name} — Gate Approach`;
          } else {
            nextLat = startPos.lat + (dLat / dist) * Math.min(step, dist - 0.01);
            nextLng = startPos.lng + (dLng / dist) * Math.min(step, dist - 0.01);
          }
        }

        const nextSpeed = Math.max(
          42,
          Math.min(68, (shp.gps_speed_kmh || 54) + Math.round((Math.random() - 0.5) * 6))
        );

        try {
          await updateShipmentGps(shp.shipment_id, nextLat, nextLng, nextSpeed, nextCorridor);
          updatedCount++;
        } catch (err) {
          if (!cancelled) {
            setStatusMsg(`Telemetry sync paused: ${formatFirestoreErrorMessage(err)}`);
          }
          continue;
        }

        if (!leadTruckUpdate) {
          leadTruckUpdate = {
            shipment_id: shp.shipment_id,
            driver_name: shp.driver_name,
            corridor: nextCorridor,
            lat: nextLat,
            lng: nextLng,
            speed: nextSpeed,
          };
        }
      }

      if (cancelled) return;

      if (leadTruckUpdate) {
        if (isInitialTick || !selectedIdRef.current) {
          setSelectedId(leadTruckUpdate.shipment_id);
          setFocusTarget({
            lat: leadTruckUpdate.lat,
            lng: leadTruckUpdate.lng,
            zoom: 8,
            seq: Date.now(),
          });
        }
        setStatusMsg(
          `Live Truck Telemetry (${updatedCount} active): ${leadTruckUpdate.shipment_id} (${leadTruckUpdate.driver_name}) at ${leadTruckUpdate.lat.toFixed(4)}°N, ${leadTruckUpdate.lng.toFixed(4)}°E · ${leadTruckUpdate.speed} km/h · ${leadTruckUpdate.corridor}`
        );
      } else {
        setStatusMsg('No active in-transit trucks found to stream.');
      }
    };

    void tick(true);
    const timer = window.setInterval(() => void tick(false), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [simulating]);

  const handleFocusTruckOrFleet = () => {
    const selected = selectedId ? trackedShipments.find((s) => s.shipment_id === selectedId) : undefined;
    const targetTruck =
      selected ||
      trackedShipments.find((s) => ['in_transit', 'out_for_delivery', 'delayed', 'escalated'].includes(s.current_status)) ||
      trackedShipments[0];

    if (targetTruck) {
      if (isOutsideLogisticsCorridor(targetTruck.gps_lat, targetTruck.gps_lng, targetTruck.gps_corridor)) {
        const fixed = getFallbackTruckPosition(targetTruck, facilities);
        void updateShipmentGps(
          targetTruck.shipment_id,
          fixed.lat,
          fixed.lng,
          targetTruck.gps_speed_kmh || 54,
          fixed.corridor
        ).catch((err) => {
          setStatusMsg(`Could not persist restored truck GPS: ${formatFirestoreErrorMessage(err)}`);
        });
        setSelectedId(targetTruck.shipment_id);
        setFocusTarget({ lat: fixed.lat, lng: fixed.lng, zoom: 9, seq: Date.now() });
        setStatusMsg(
          `Restored & focused on truck ${targetTruck.shipment_id} (${targetTruck.driver_name}) at ${fixed.lat.toFixed(4)}°N, ${fixed.lng.toFixed(4)}°E.`
        );
      } else {
        focusOnTruck(targetTruck, 9);
        setStatusMsg(
          `Focused on truck ${targetTruck.shipment_id} (${targetTruck.driver_name}) at ${targetTruck.gps_lat.toFixed(4)}°N, ${targetTruck.gps_lng.toFixed(4)}°E · ${targetTruck.gps_corridor}.`
        );
      }
      return;
    }

    const firstFac = facilities[0];
    if (firstFac) {
      setFocusTarget({ lat: firstFac.lat, lng: firstFac.lng, zoom: 7, seq: Date.now() });
      setStatusMsg(`Centered map on ${firstFac.facility_name}.`);
    }
  };

  const handleNotifyCustomer = async (shp: Shipment) => {
    try {
      await dispatchPushNotification({
        audience: 'customer',
        recipient_id: currentUid,
        shipment_id: shp.shipment_id,
        category: (shp.delay_minutes || 0) >= 30 ? 'delay_alert' : 'out_for_delivery',
        title: `Live GPS Update — ${shp.customer_name || shp.shipment_id}`,
        message: `${shp.shipment_id} (${shp.registration_number}) is at ${shp.gps_corridor} (${shp.gps_speed_kmh ?? 0} km/h). Revised ETA: ${formatIstTime(shp.latest_eta_ts)} IST.`,
        created_by_uid: currentUid,
      });
      setStatusMsg(`Customer GPS update dispatched for ${shp.shipment_id}.`);
    } catch (err) {
      setStatusMsg(`Could not send GPS alert: ${formatFirestoreErrorMessage(err)}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Real-Time GPS Fleet Tracking — Truck Telemetry
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Live Firestore truck GPS coordinates plotted on Google Maps Platform across {facilities.length} active warehouse corridor{facilities.length === 1 ? '' : 's'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['all', 'delayed', 'active'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilterStatus(f)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize whitespace-nowrap transition-colors ${
                  filterStatus === f ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f === 'all' ? 'All Trucks' : f === 'delayed' ? 'Delayed / Escalated' : 'In Transit'}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleFocusTruckOrFleet}
            className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <LocateFixed className="w-3.5 h-3.5 text-blue-700" />
            <span>{selectedId ? `Locate ${selectedId}` : 'Locate Active Truck'}</span>
          </button>

          <button
            type="button"
            onClick={() => setSimulating((v) => !v)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              simulating
                ? 'bg-red-700 hover:bg-red-800 text-white'
                : 'bg-blue-700 hover:bg-blue-800 text-white'
            }`}
          >
            {simulating ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{simulating ? 'Stop Live Stream' : 'Start Live GPS Stream'}</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="px-4 py-2.5 bg-slate-100 border border-slate-200 rounded-lg text-xs text-slate-800 flex items-center justify-between gap-4">
          <span className="font-medium">{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="text-slate-500 hover:text-slate-900 shrink-0">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex items-center gap-4">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-blue-700 inline-block" /> On-Time Transit
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 inline-block" /> At Gate / Unloading
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-red-600 inline-block" /> Delayed / Escalated
              </span>
            </div>
            <span className="font-mono tabular-nums text-slate-500">{trackedShipments.length} vehicles tracked</span>
          </div>

          <div className="h-[520px] w-full relative">
            {MAPS_API_KEY ? (
              <GoogleMap
                mapId="DEMO_MAP_ID"
                defaultCenter={DEFAULT_MAP_CENTER}
                defaultZoom={7}
                gestureHandling="greedy"
                internalUsageAttributionIds={MAPS_ATTRIBUTION_IDS}
                className="w-full h-full"
              >
                <MapCameraController focusTarget={focusTarget} />

                {facilities.map((fac) => (
                  <FacilityMarker key={fac.facility_id} facility={fac} />
                ))}

                {trackedShipments.map((shp) => (
                  <TruckMarker
                    key={shp.shipment_id}
                    shipment={shp}
                    isSelected={selectedId === shp.shipment_id}
                    onSelect={() => focusOnTruck(shp, 9)}
                    onClose={() => setSelectedId(null)}
                    onNotifyCustomer={(s) => void handleNotifyCustomer(s)}
                  />
                ))}
              </GoogleMap>
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-8 bg-slate-50 text-center">
                <Compass className="w-8 h-8 text-slate-400 mb-3" />
                <p className="text-sm font-semibold text-slate-900">Google Maps API key unavailable</p>
                <p className="text-xs text-slate-600 mt-1 max-w-md">
                  Unable to load interactive map tiles. Verify VITE_GOOGLE_MAPS_API_KEY is available in the environment; live vehicle coordinates remain visible in the telemetry table.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Side live telemetry roster */}
        <div className="xl:col-span-4 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden max-h-[570px]">
          <div className="px-5 py-3.5 border-b border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Navigation className="w-4 h-4 text-blue-700" />
                <h2 className="text-sm font-bold text-slate-900">Live Vehicle Telemetry</h2>
              </div>
              <span className="text-xs text-slate-500">Click truck to focus</span>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search shipment # or carrier name..."
                aria-label="Search live vehicles by shipment number or carrier name"
                className="w-full pl-8 pr-8 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear fleet map search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {trackedShipments.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                <p className="font-semibold text-slate-900">No tracked trucks match</p>
                <p className="mt-1">Try another shipment number or carrier name.</p>
                {(searchQuery || filterStatus !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setFilterStatus('all');
                    }}
                    className="mt-3 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                  >
                    Reset Filters
                  </button>
                )}
              </div>
            ) : (
            trackedShipments.map((shp) => (
              <button
                key={shp.shipment_id}
                type="button"
                onClick={() => focusOnTruck(shp, 9)}
                className={`w-full text-left px-5 py-3.5 transition-colors hover:bg-slate-50 ${
                  selectedId === shp.shipment_id ? 'bg-blue-50/70' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-bold text-slate-900">{shp.shipment_id}</span>
                  <span className="font-mono tabular-nums text-slate-600">
                    {shp.gps_speed_kmh ?? 0} km/h · ETA {formatIstTime(shp.latest_eta_ts)}
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-800 mt-0.5">
                  {shp.driver_name} · {shp.registration_number}
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5 truncate">
                  {shp.carrier_name || shp.carrier_id}
                </p>
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 mt-1">
                  <span className="truncate">{shp.gps_corridor}</span>
                  <span className="font-mono tabular-nums shrink-0">
                    {Number.isFinite(shp.gps_lat) && Number.isFinite(shp.gps_lng)
                      ? `${shp.gps_lat.toFixed(2)}°N, ${shp.gps_lng.toFixed(2)}°E`
                      : 'GPS pending'}
                  </span>
                </div>
              </button>
            ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
