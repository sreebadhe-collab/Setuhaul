import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  MapPin,
  Mic,
  Search,
  Truck,
  X,
} from 'lucide-react';
import {
  AppointmentSlot,
  Dock,
  EscalationRecord,
  Facility,
  PushNotification,
  Shipment,
} from '../types/logistics';
import { SEED_CARRIERS, ts } from '../data/seedData';
import { formatIstTime, getShipmentDirection, parseIstMinutes } from '../lib/schedulingEngine';
import { reportDriverDelayDirect } from '../services/firestoreService';
import { formatFirestoreErrorMessage } from '../firebase';

interface Props {
  facilities: Facility[];
  docks: Dock[];
  slots: AppointmentSlot[];
  shipments: Shipment[];
  escalations: EscalationRecord[];
  notifications: PushNotification[];
  currentUid: string;
  onOpenDriverChat: (shipmentId: string, prompt?: string) => void;
  onOpenFacilitySchedule: (facilityId: string) => void;
}

type LoadFilter = 'all' | 'exceptions' | 'in_transit' | 'at_dock' | 'closed';
type SortMode = 'exceptions_first' | 'dropoff_earliest' | 'delay_desc' | 'shipment_id';

interface LoadException {
  kind: 'escalation' | 'slot_miss' | 'bay_disruption' | 'transit_delay' | 'cutoff_risk' | 'closed_exception';
  severity: 'critical' | 'warning' | 'info';
  label: string;
  detail: string;
}

interface CarrierLoadRow {
  shipment: Shipment;
  carrierId: string;
  carrierName: string;
  direction: 'inbound' | 'outbound' | 'transfer';
  originLabel: string;
  destinationLabel: string;
  destinationFacilityId: string;
  pickupPrimary: string;
  pickupSecondary: string;
  dropoffPrimary: string;
  dropoffSecondary: string;
  estReleaseIst: string;
  bookedSlot?: AppointmentSlot;
  outboundSlot?: AppointmentSlot;
  delayMinutes: number;
  linkedEscalations: EscalationRecord[];
  exceptions: LoadException[];
  severityRank: number;
  hasActiveException: boolean;
}

function minutesToHhmm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function escapeCsvCell(value: string): string {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export const CarrierPortal: React.FC<Props> = ({
  facilities,
  docks,
  slots,
  shipments,
  escalations,
  notifications,
  currentUid,
  onOpenDriverChat,
  onOpenFacilitySchedule,
}) => {
  // Build carrier list from seed catalog + any carrier present on live Firestore shipments
  const carrierOptions = useMemo(() => {
    const map = new Map<string, { carrier_id: string; carrier_name: string; loadCount: number }>();
    for (const c of SEED_CARRIERS) {
      map.set(c.carrier_id, { carrier_id: c.carrier_id, carrier_name: c.carrier_name, loadCount: 0 });
    }
    for (const shp of shipments) {
      const cid = shp.carrier_id || 'CAR_UNKNOWN';
      const existing = map.get(cid);
      if (existing) {
        existing.loadCount += 1;
      } else {
        map.set(cid, {
          carrier_id: cid,
          carrier_name: shp.carrier_name || cid,
          loadCount: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.carrier_id.localeCompare(b.carrier_id));
  }, [shipments]);

  const [selectedCarrierId, setSelectedCarrierId] = useState<string>('CAR001');
  const [statusFilter, setStatusFilter] = useState<LoadFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('exceptions_first');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedShipmentId, setSelectedShipmentId] = useState<string | null>(null);

  // Direct carrier delay logging state
  const [delayFormOpen, setDelayFormOpen] = useState(false);
  const [delayDeltaInput, setDelayDeltaInput] = useState('45');
  const [delaySubmitting, setDelaySubmitting] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const facilityMap = useMemo(
    () => Object.fromEntries(facilities.map((f) => [f.facility_id, f])),
    [facilities]
  );

  const slotMap = useMemo(
    () => Object.fromEntries(slots.map((s) => [s.slot_id, s])),
    [slots]
  );

  const dockByFacilityAndCode = useMemo(() => {
    const map: Record<string, Dock> = {};
    for (const d of docks) {
      map[`${d.facility_id}:${d.dock_code}`] = d;
    }
    return map;
  }, [docks]);

  const escalationsByShipment = useMemo(() => {
    const map: Record<string, EscalationRecord[]> = {};
    for (const esc of escalations) {
      if (!map[esc.shipment_id]) map[esc.shipment_id] = [];
      map[esc.shipment_id].push(esc);
    }
    return map;
  }, [escalations]);

  // Compute enriched load rows with pickup window, drop-off window, and live exceptions/delays
  const allCarrierRows = useMemo<CarrierLoadRow[]>(() => {
    const carrierNameLookup = Object.fromEntries(carrierOptions.map((c) => [c.carrier_id, c.carrier_name]));

    return shipments.map((shp) => {
      const direction = getShipmentDirection(shp);
      const originFacility = shp.origin_facility_id ? facilityMap[shp.origin_facility_id] : undefined;
      const destFacility = facilityMap[shp.destination_facility_id];
      const originLabel = originFacility
        ? originFacility.facility_name
        : shp.origin_city || 'Origin Depot';
      const destinationLabel =
        direction === 'outbound' && shp.destination_city
          ? shp.destination_city
          : destFacility
          ? destFacility.facility_name
          : shp.destination_city || shp.destination_facility_id;

      const bookedSlot = shp.current_slot_id ? slotMap[shp.current_slot_id] : undefined;
      const outboundSlot = shp.outbound_slot_id ? slotMap[shp.outbound_slot_id] : undefined;

      const origEtaMin = parseIstMinutes(shp.original_eta_ts);
      const latestEtaMin = parseIstMinutes(shp.latest_eta_ts);
      const computedDelay =
        typeof shp.delay_minutes === 'number'
          ? shp.delay_minutes
          : origEtaMin > 0 && latestEtaMin > 0
          ? latestEtaMin - origEtaMin
          : 0;

      // Pickup time presentation
      let pickupPrimary = '';
      let pickupSecondary = '';
      if (direction === 'outbound') {
        if (bookedSlot) {
          pickupPrimary = `${formatIstTime(bookedSlot.slot_start_ts)}–${formatIstTime(bookedSlot.slot_end_ts)} IST`;
          pickupSecondary = `Bay ${bookedSlot.dock_code} · ${destFacility?.facility_name || shp.destination_facility_id}`;
        } else {
          pickupPrimary = `Target ${formatIstTime(shp.latest_eta_ts)} IST`;
          pickupSecondary = 'Warehouse pickup slot unassigned';
        }
      } else if (direction === 'transfer') {
        if (outboundSlot) {
          pickupPrimary = `${formatIstTime(outboundSlot.slot_start_ts)}–${formatIstTime(outboundSlot.slot_end_ts)} IST`;
          pickupSecondary = `Origin Bay ${outboundSlot.dock_code} · ${originLabel}`;
        } else {
          pickupPrimary = `Target ${formatIstTime(shp.original_eta_ts)} IST`;
          pickupSecondary = `Origin pickup slot unassigned · ${originLabel}`;
        }
      } else {
        // Inbound leg from origin city to destination warehouse
        if (shp.gate_in_ts) {
          pickupPrimary = `Gate-In ${formatIstTime(shp.gate_in_ts)} IST`;
          pickupSecondary = `Dispatched from ${originLabel}`;
        } else if (shp.current_status === 'planned') {
          pickupPrimary = `Planned · ETA ${formatIstTime(shp.original_eta_ts)} IST`;
          pickupSecondary = `Origin ${originLabel}`;
        } else {
          pickupPrimary = `Dispatched · Orig. ${formatIstTime(shp.original_eta_ts)} IST`;
          pickupSecondary = `From ${originLabel}`;
        }
      }

      // Drop-off time presentation
      let dropoffPrimary = '';
      let dropoffSecondary = '';
      if (direction === 'outbound') {
        dropoffPrimary = `ETA ${formatIstTime(shp.latest_eta_ts)} IST`;
        dropoffSecondary = shp.destination_city || shp.customer_name || 'Customer delivery';
      } else if (bookedSlot) {
        dropoffPrimary = `${formatIstTime(bookedSlot.slot_start_ts)}–${formatIstTime(bookedSlot.slot_end_ts)} IST`;
        dropoffSecondary = `Bay ${bookedSlot.dock_code} · ETA ${formatIstTime(shp.latest_eta_ts)} IST`;
      } else {
        dropoffPrimary = `ETA ${formatIstTime(shp.latest_eta_ts)} IST`;
        dropoffSecondary = shp.current_dock_code
          ? `Bay ${shp.current_dock_code} (No active slot)`
          : 'Drop-off dock slot unassigned';
      }

      // Estimated or actual unload release time
      const unloadDur = shp.unload_duration_min || (shp.required_dock_type === 'Heavy' ? 90 : 60);
      const startRefMin = shp.dock_in_ts
        ? parseIstMinutes(shp.dock_in_ts)
        : bookedSlot
        ? Math.max(parseIstMinutes(bookedSlot.slot_start_ts), latestEtaMin)
        : latestEtaMin;
      const estReleaseIst = shp.unload_complete_ts
        ? formatIstTime(shp.unload_complete_ts)
        : startRefMin > 0
        ? minutesToHhmm(startRefMin + unloadDur)
        : '--:--';

      // Build deterministic exceptions list
      const exceptions: LoadException[] = [];
      const linkedEscalations = escalationsByShipment[shp.shipment_id] || [];
      const openEscalations = linkedEscalations.filter((e) => e.status !== 'resolved');

      for (const esc of openEscalations) {
        exceptions.push({
          kind: 'escalation',
          severity: esc.severity === 'CRITICAL' ? 'critical' : 'warning',
          label: `Escalation: ${esc.trigger_reason.replace(/_/g, ' ')}`,
          detail: esc.summary,
        });
      }

      // Check bay / slot disruption (breakdown, maintenance, reduced capacity)
      const activeDock = shp.current_dock_code
        ? dockByFacilityAndCode[`${shp.destination_facility_id}:${shp.current_dock_code}`]
        : undefined;
      if (bookedSlot && ['breakdown', 'maintenance', 'reduced_capacity'].includes(bookedSlot.slot_status)) {
        exceptions.push({
          kind: 'bay_disruption',
          severity: bookedSlot.slot_status === 'reduced_capacity' ? 'warning' : 'critical',
          label: `Bay ${bookedSlot.dock_code} ${bookedSlot.slot_status.replace(/_/g, ' ')}`,
          detail:
            bookedSlot.event_note ||
            `Assigned bay ${bookedSlot.dock_code} is flagged ${bookedSlot.slot_status.replace(/_/g, ' ')} during this window.`,
        });
      } else if (
        activeDock &&
        activeDock.dock_status !== 'active' &&
        !['completed', 'cancelled', 'no_show'].includes(shp.current_status)
      ) {
        const isD5LateReefer =
          activeDock.dock_code === 'D5' &&
          shp.required_dock_type === 'Reefer' &&
          latestEtaMin >= 17 * 60 + 30;
        const isD3BreakdownImpact =
          activeDock.dock_code === 'D3' &&
          latestEtaMin >= 9 * 60 + 40 &&
          latestEtaMin < 13 * 60;
        if (isD5LateReefer || isD3BreakdownImpact || activeDock.dock_status === 'reduced_capacity') {
          exceptions.push({
            kind: 'bay_disruption',
            severity: activeDock.dock_status === 'reduced_capacity' ? 'warning' : 'critical',
            label: `Bay ${activeDock.dock_code} ${activeDock.dock_status.replace(/_/g, ' ')}`,
            detail:
              activeDock.dock_status === 'maintenance'
                ? `Reefer Bay ${activeDock.dock_code} enters mandatory maintenance 18:00–22:00 IST (RULE005).`
                : activeDock.dock_status === 'breakdown'
                ? `Bay ${activeDock.dock_code} hydraulic leveller breakdown blocks unloading 10:00–13:00 IST.`
                : `Bay ${activeDock.dock_code} running at reduced forklift capacity (+15 min unload turnaround).`,
          });
        }
      }

      // Check slot-miss risk (RULE002: late arrival >20 min past slot start)
      if (
        bookedSlot &&
        !['unloading', 'at_gate', 'completed', 'cancelled', 'no_show'].includes(shp.current_status)
      ) {
        const slotStartMin = parseIstMinutes(bookedSlot.slot_start_ts);
        if (slotStartMin > 0 && latestEtaMin > slotStartMin + 20) {
          const latePastSlot = latestEtaMin - slotStartMin;
          exceptions.push({
            kind: 'slot_miss',
            severity: 'critical',
            label: `Missed drop-off slot (+${latePastSlot}m past ${formatIstTime(bookedSlot.slot_start_ts)})`,
            detail: `Revised ETA ${formatIstTime(shp.latest_eta_ts)} IST misses booked Bay ${bookedSlot.dock_code} (${formatIstTime(bookedSlot.slot_start_ts)}–${formatIstTime(bookedSlot.slot_end_ts)} IST). Reschedule required.`,
          });
        }
      }

      // Check transit delay
      if (
        (computedDelay > 0 || shp.current_status === 'delayed') &&
        !['cancelled', 'no_show'].includes(shp.current_status)
      ) {
        exceptions.push({
          kind: 'transit_delay',
          severity: computedDelay >= 45 ? 'critical' : 'warning',
          label: computedDelay > 0 ? `Delayed +${computedDelay} min` : 'Transit delay reported',
          detail: `${shp.gps_corridor || 'Route slowdown'} · Original ETA ${formatIstTime(shp.original_eta_ts)} → Revised ${formatIstTime(shp.latest_eta_ts)} IST.`,
        });
      }

      // Check next pickup deadline risk
      if (shp.next_pickup_deadline_ts && !['completed', 'cancelled', 'no_show'].includes(shp.current_status)) {
        const deadlineMin = parseIstMinutes(shp.next_pickup_deadline_ts);
        const estDoneMin = startRefMin + unloadDur;
        if (deadlineMin > 0 && estDoneMin >= deadlineMin - 30) {
          exceptions.push({
            kind: 'cutoff_risk',
            severity: estDoneMin > deadlineMin ? 'critical' : 'warning',
            label: `Next pickup cutoff ${formatIstTime(shp.next_pickup_deadline_ts)} IST at risk`,
            detail: `Projected unload release (${estReleaseIst} IST) approaches or breaches next pickup cutoff (${formatIstTime(shp.next_pickup_deadline_ts)} IST).`,
          });
        }
      }

      // Check no-show / cancelled
      if (shp.current_status === 'no_show' || shp.current_status === 'cancelled') {
        exceptions.push({
          kind: 'closed_exception',
          severity: shp.current_status === 'no_show' ? 'warning' : 'info',
          label: shp.current_status === 'no_show' ? 'Missed appointment (No-Show)' : 'Load cancelled',
          detail:
            shp.current_status === 'no_show'
              ? `Truck did not reach Bay ${shp.current_dock_code || '--'} within the check-in buffer (+${computedDelay}m slip).`
              : `Shipment cancelled prior to warehouse arrival (${shp.gps_corridor || originLabel}).`,
        });
      }

      const severityRank = exceptions.some((e) => e.severity === 'critical')
        ? 3
        : exceptions.some((e) => e.severity === 'warning')
        ? 2
        : exceptions.length > 0
        ? 1
        : 0;

      const hasActiveException =
        exceptions.some((e) => e.severity === 'critical' || e.severity === 'warning') &&
        shp.current_status !== 'cancelled';

      return {
        shipment: shp,
        carrierId: shp.carrier_id || 'CAR_UNKNOWN',
        carrierName: shp.carrier_name || carrierNameLookup[shp.carrier_id] || shp.carrier_id,
        direction,
        originLabel,
        destinationLabel,
        destinationFacilityId: shp.destination_facility_id,
        pickupPrimary,
        pickupSecondary,
        dropoffPrimary,
        dropoffSecondary,
        estReleaseIst,
        bookedSlot,
        outboundSlot,
        delayMinutes: computedDelay,
        linkedEscalations,
        exceptions,
        severityRank,
        hasActiveException,
      };
    });
  }, [shipments, carrierOptions, facilityMap, slotMap, escalationsByShipment, dockByFacilityAndCode]);

  // Scope to selected carrier (or ALL)
  const carrierScopedRows = useMemo(() => {
    if (selectedCarrierId === 'ALL') return allCarrierRows;
    return allCarrierRows.filter((r) => r.carrierId === selectedCarrierId);
  }, [allCarrierRows, selectedCarrierId]);

  // KPI metrics for selected carrier
  const kpis = useMemo(() => {
    const active = carrierScopedRows.filter(
      (r) => !['completed', 'cancelled', 'no_show'].includes(r.shipment.current_status)
    );
    const atDockOrGate = active.filter((r) =>
      ['at_gate', 'unloading'].includes(r.shipment.current_status)
    );
    const inTransit = active.filter((r) =>
      ['in_transit', 'out_for_delivery', 'planned', 'delayed', 'escalated'].includes(r.shipment.current_status)
    );
    const completed = carrierScopedRows.filter((r) => r.shipment.current_status === 'completed');
    const exceptionRows = carrierScopedRows.filter((r) => r.hasActiveException);
    const delayedActive = active.filter((r) => r.delayMinutes > 0 || r.shipment.current_status === 'delayed');
    const onTimeActive = active.filter(
      (r) =>
        r.delayMinutes <= 0 &&
        r.shipment.current_status !== 'delayed' &&
        r.shipment.current_status !== 'escalated'
    );
    const onTimePct = active.length > 0 ? Math.round((onTimeActive.length / active.length) * 100) : 100;
    const totalDelayMin = delayedActive.reduce((sum, r) => sum + Math.max(0, r.delayMinutes), 0);
    const avgDelayMin = delayedActive.length > 0 ? Math.round(totalDelayMin / delayedActive.length) : 0;
    const openEscalationsCount = carrierScopedRows.reduce(
      (sum, r) => sum + r.linkedEscalations.filter((e) => e.status !== 'resolved').length,
      0
    );

    return {
      totalLoads: carrierScopedRows.length,
      activeCount: active.length,
      inTransitCount: inTransit.length,
      atDockOrGateCount: atDockOrGate.length,
      completedCount: completed.length,
      onTimeCount: onTimeActive.length,
      onTimePct,
      exceptionCount: exceptionRows.length,
      delayedCount: delayedActive.length,
      totalDelayMin,
      avgDelayMin,
      openEscalationsCount,
    };
  }, [carrierScopedRows]);

  // Filtered and sorted table rows
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = carrierScopedRows.filter((r) => {
      if (statusFilter === 'exceptions' && !r.hasActiveException) return false;
      if (
        statusFilter === 'in_transit' &&
        !['planned', 'in_transit', 'out_for_delivery', 'delayed', 'escalated'].includes(r.shipment.current_status)
      ) {
        return false;
      }
      if (statusFilter === 'at_dock' && !['at_gate', 'unloading'].includes(r.shipment.current_status)) {
        return false;
      }
      if (
        statusFilter === 'closed' &&
        !['completed', 'cancelled', 'no_show'].includes(r.shipment.current_status)
      ) {
        return false;
      }

      if (!q) return true;
      const haystack = [
        r.shipment.shipment_id,
        r.shipment.driver_name,
        r.shipment.registration_number || '',
        r.shipment.customer_name || '',
        r.shipment.cargo_type || '',
        r.originLabel,
        r.destinationLabel,
        r.shipment.current_dock_code || '',
        r.carrierName,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    return [...list].sort((a, b) => {
      if (sortMode === 'exceptions_first') {
        if (b.severityRank !== a.severityRank) return b.severityRank - a.severityRank;
        if (b.delayMinutes !== a.delayMinutes) return b.delayMinutes - a.delayMinutes;
        return parseIstMinutes(a.shipment.latest_eta_ts) - parseIstMinutes(b.shipment.latest_eta_ts);
      }
      if (sortMode === 'dropoff_earliest') {
        return parseIstMinutes(a.shipment.latest_eta_ts) - parseIstMinutes(b.shipment.latest_eta_ts);
      }
      if (sortMode === 'delay_desc') {
        if (b.delayMinutes !== a.delayMinutes) return b.delayMinutes - a.delayMinutes;
        return a.shipment.shipment_id.localeCompare(b.shipment.shipment_id);
      }
      return a.shipment.shipment_id.localeCompare(b.shipment.shipment_id);
    });
  }, [carrierScopedRows, statusFilter, searchQuery, sortMode]);

  // Active exceptions list for right-rail alert queue
  const carrierExceptionsList = useMemo(() => {
    return carrierScopedRows
      .filter((r) => r.hasActiveException)
      .sort((a, b) => {
        if (b.severityRank !== a.severityRank) return b.severityRank - a.severityRank;
        return b.delayMinutes - a.delayMinutes;
      });
  }, [carrierScopedRows]);

  // Selected load for right-rail inspector (auto-select top visible row if none or out of carrier scope)
  const inspectedRow = useMemo(() => {
    if (selectedShipmentId) {
      const found = carrierScopedRows.find((r) => r.shipment.shipment_id === selectedShipmentId);
      if (found) return found;
    }
    return carrierExceptionsList[0] || filteredRows[0] || carrierScopedRows[0] || null;
  }, [selectedShipmentId, carrierScopedRows, carrierExceptionsList, filteredRows]);

  // Notifications linked to the inspected shipment
  const inspectedNotifications = useMemo(() => {
    if (!inspectedRow) return [];
    return notifications
      .filter((n) => n.shipment_id === inspectedRow.shipment.shipment_id)
      .slice(0, 4);
  }, [notifications, inspectedRow]);

  const activeCarrierName =
    selectedCarrierId === 'ALL'
      ? 'All Partner Carriers'
      : carrierOptions.find((c) => c.carrier_id === selectedCarrierId)?.carrier_name || selectedCarrierId;

  const handleExportCsv = () => {
    const headers = [
      'Shipment ID',
      'Carrier',
      'Direction',
      'Driver',
      'Vehicle',
      'Customer',
      'Cargo',
      'Dock Type',
      'Origin',
      'Pickup Window / Origin Info',
      'Destination',
      'Drop-Off Window / Dock',
      'Original ETA (IST)',
      'Latest ETA (IST)',
      'Est. Release (IST)',
      'Next Pickup Cutoff (IST)',
      'Delay (min)',
      'Status',
      'Exceptions',
    ];

    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...filteredRows.map((r) =>
        [
          r.shipment.shipment_id,
          r.carrierName,
          r.direction,
          r.shipment.driver_name,
          r.shipment.registration_number || r.shipment.vehicle_id,
          r.shipment.customer_name || '',
          r.shipment.cargo_type || '',
          r.shipment.required_dock_type,
          r.originLabel,
          `${r.pickupPrimary} (${r.pickupSecondary})`,
          r.destinationLabel,
          `${r.dropoffPrimary} (${r.dropoffSecondary})`,
          formatIstTime(r.shipment.original_eta_ts),
          formatIstTime(r.shipment.latest_eta_ts),
          r.estReleaseIst,
          r.shipment.next_pickup_deadline_ts ? formatIstTime(r.shipment.next_pickup_deadline_ts) : '',
          String(r.delayMinutes),
          r.shipment.current_status.replace(/_/g, ' '),
          r.exceptions.map((e) => e.label).join('; ') || 'None',
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const slug = selectedCarrierId.toLowerCase();
    link.download = `setuhaul-carrier-${slug}-loads-2026-08-04.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSubmitDelayUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectedRow) return;
    const parsedDelay = Number(delayDeltaInput);
    if (!Number.isFinite(parsedDelay) || parsedDelay < 0 || parsedDelay > 720) {
      setFeedbackBanner({ tone: 'error', text: 'Enter a valid delay between 0 and 720 minutes.' });
      return;
    }

    const baseMin = parseIstMinutes(inspectedRow.shipment.original_eta_ts) || parseIstMinutes(inspectedRow.shipment.latest_eta_ts);
    const revisedHhmm = minutesToHhmm(baseMin + parsedDelay);
    const revisedEtaTs = ts(revisedHhmm);

    setDelaySubmitting(true);
    setFeedbackBanner(null);
    try {
      await reportDriverDelayDirect({
        shipment: inspectedRow.shipment,
        delayMinutes: parsedDelay,
        revisedEtaTs,
        uid: currentUid,
      });
      setDelayFormOpen(false);
      setFeedbackBanner({
        tone: 'success',
        text: `Updated ${inspectedRow.shipment.shipment_id} delay to +${Math.round(parsedDelay)} min (Revised ETA ${revisedHhmm} IST) and notified warehouse dispatch.`,
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'error',
        text: formatFirestoreErrorMessage(err, 'Could not save carrier delay update.'),
      });
    } finally {
      setDelaySubmitting(false);
    }
  };

  const statusTextClass = (status: string) => {
    if (status === 'completed' || status === 'unloading') return 'text-emerald-700 font-semibold';
    if (status === 'escalated' || status === 'delayed' || status === 'no_show') return 'text-red-700 font-semibold';
    if (status === 'at_gate' || status === 'out_for_delivery') return 'text-blue-700 font-semibold';
    if (status === 'cancelled') return 'text-slate-400 font-medium';
    return 'text-slate-700 font-medium';
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Carrier Load Board &amp; Schedule Visibility
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {activeCarrierName} · Pickup windows, drop-off dock slots, and live delay exceptions · 4 Aug 2026 (IST)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredRows.length === 0}
            className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <Download className="w-3.5 h-3.5 text-slate-600" />
            <span>Export Load Sheet CSV</span>
          </button>
        </div>
      </div>

      {/* Carrier Switcher Bar */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full w-fit">
        {carrierOptions.map((c) => {
          const active = selectedCarrierId === c.carrier_id;
          return (
            <button
              key={c.carrier_id}
              type="button"
              onClick={() => {
                setSelectedCarrierId(c.carrier_id);
                setSelectedShipmentId(null);
                setDelayFormOpen(false);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {c.carrier_name}{' '}
              <span className="font-mono tabular-nums text-slate-400">({c.loadCount})</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => {
            setSelectedCarrierId('ALL');
            setSelectedShipmentId(null);
            setDelayFormOpen(false);
          }}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
            selectedCarrierId === 'ALL'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          All Carriers <span className="font-mono tabular-nums text-slate-400">({shipments.length})</span>
        </button>
      </div>

      {feedbackBanner && (
        <div
          className={`p-4 rounded-xl border text-xs flex items-center justify-between gap-4 ${
            feedbackBanner.tone === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : 'bg-red-50 border-red-200 text-red-950'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackBanner.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
            )}
            <span>{feedbackBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            aria-label="Dismiss notification"
            className="p-1 text-slate-500 hover:text-slate-900 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Carrier KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Assigned Loads</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5">
            {kpis.activeCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {kpis.inTransitCount} en route · {kpis.atDockOrGateCount} at gate/dock · {kpis.totalLoads} total
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">On-Time Schedule</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1.5 ${
              kpis.onTimePct >= 80
                ? 'text-emerald-700'
                : kpis.onTimePct >= 60
                ? 'text-amber-700'
                : 'text-red-700'
            }`}
          >
            {kpis.onTimePct}%
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {kpis.onTimeCount} of {kpis.activeCount} active loads on time
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Exceptions &amp; Delays</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1.5 ${
              kpis.exceptionCount > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {kpis.exceptionCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {kpis.delayedCount} delayed · {kpis.openEscalationsCount} open escalation
            {kpis.openEscalationsCount === 1 ? '' : 's'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Delay Exposure</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5">
            {kpis.totalDelayMin > 0 ? `+${kpis.totalDelayMin}m` : '0m'}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {kpis.delayedCount > 0
              ? `Avg +${kpis.avgDelayMin} min across delayed trucks`
              : 'Zero active delay accumulation'}
          </p>
        </div>
      </div>

      {/* Main 2-column Workspace Split (8 cols Load Schedule Table / 4 cols Inspector & Exceptions) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Carrier Loads, Pickup Times, Drop-Off Times & Delays Table */}
        <section className="xl:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Loads, Pickup &amp; Drop-Off Schedule
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select any load to inspect its full timeline, dock slot fit, or log a revised ETA
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                Showing {filteredRows.length} of {carrierScopedRows.length} loads
              </span>
            </div>

            {/* Filter Controls + Search + Sort */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
                {(
                  [
                    { id: 'all', label: 'All Loads' },
                    { id: 'exceptions', label: `Exceptions (${kpis.exceptionCount})` },
                    { id: 'in_transit', label: 'En Route' },
                    { id: 'at_dock', label: 'At Gate / Dock' },
                    { id: 'closed', label: 'Closed' },
                  ] as Array<{ id: LoadFilter; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      statusFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
                <div className="relative min-w-[180px] flex-1 sm:w-52">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search ID, driver, city..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                  />
                </div>

                <select
                  aria-label="Sort loads"
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="exceptions_first">Exceptions First</option>
                  <option value="dropoff_earliest">Earliest Drop-Off</option>
                  <option value="delay_desc">Largest Delay</option>
                  <option value="shipment_id">Shipment ID</option>
                </select>
              </div>
            </div>
          </div>

          {filteredRows.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-semibold text-slate-900">No loads match the current filters</p>
              <p className="text-xs text-slate-500 mt-1">
                Adjust the status filter, search term, or switch carrier to inspect other scheduled loads.
              </p>
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setSearchQuery('');
                }}
                className="mt-4 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Load &amp; Driver</th>
                    <th className="py-3 px-4">Pickup &amp; Origin</th>
                    <th className="py-3 px-4">Drop-Off &amp; Dock Slot</th>
                    <th className="py-3 px-4 text-right">Delay</th>
                    <th className="py-3 px-4">Status &amp; Exceptions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredRows.map((row) => {
                    const shp = row.shipment;
                    const isSelected = inspectedRow?.shipment.shipment_id === shp.shipment_id;
                    const primaryException = row.exceptions[0];
                    const hasEtaSlip =
                      formatIstTime(shp.original_eta_ts) !== formatIstTime(shp.latest_eta_ts);

                    return (
                      <tr
                        key={shp.shipment_id}
                        onClick={() => {
                          setSelectedShipmentId(shp.shipment_id);
                          setDelayFormOpen(false);
                        }}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        {/* Load & Driver */}
                        <td className="py-3.5 px-4 align-top">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-slate-900 tabular-nums">
                              {shp.shipment_id}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="font-medium text-slate-800">{shp.driver_name}</span>
                          </div>
                          <p className="text-slate-500 mt-0.5">
                            {shp.registration_number || shp.vehicle_id} · {shp.required_dock_type} ·{' '}
                            <span
                              className={
                                shp.priority_code === 'CRITICAL'
                                  ? 'text-red-700 font-semibold'
                                  : shp.priority_code === 'HIGH'
                                  ? 'text-amber-700 font-medium'
                                  : 'text-slate-600'
                              }
                            >
                              {shp.priority_code}
                            </span>
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[210px]">
                            {shp.cargo_type || 'General Freight'} · {shp.customer_name || 'Customer'}
                          </p>
                          {selectedCarrierId === 'ALL' && (
                            <p className="text-[11px] text-slate-400 mt-0.5">{row.carrierName}</p>
                          )}
                        </td>

                        {/* Pickup & Origin */}
                        <td className="py-3.5 px-4 align-top">
                          <p className="font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {row.pickupPrimary}
                          </p>
                          <p className="text-slate-500 mt-0.5">{row.pickupSecondary}</p>
                          {shp.next_pickup_deadline_ts && (
                            <p className="text-[11px] font-medium text-amber-800 mt-0.5 font-mono tabular-nums">
                              Next pickup cutoff {formatIstTime(shp.next_pickup_deadline_ts)} IST
                            </p>
                          )}
                        </td>

                        {/* Drop-Off & Dock Slot */}
                        <td className="py-3.5 px-4 align-top">
                          <p className="font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {row.dropoffPrimary}
                          </p>
                          <p className="text-slate-600 mt-0.5">
                            {row.destinationLabel} · {row.dropoffSecondary}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                            {hasEtaSlip ? (
                              <>
                                Orig {formatIstTime(shp.original_eta_ts)} → Rev{' '}
                                <span className="text-red-700 font-semibold">
                                  {formatIstTime(shp.latest_eta_ts)}
                                </span>{' '}
                                IST
                              </>
                            ) : (
                              <>Est. release {row.estReleaseIst} IST</>
                            )}
                          </p>
                        </td>

                        {/* Delay */}
                        <td className="py-3.5 px-4 text-right align-top font-mono tabular-nums whitespace-nowrap">
                          {row.delayMinutes > 0 ? (
                            <span className="text-red-700 font-semibold">+{row.delayMinutes}m</span>
                          ) : row.delayMinutes < 0 ? (
                            <span className="text-blue-700 font-semibold">{row.delayMinutes}m early</span>
                          ) : (
                            <span className="text-emerald-700 font-medium">On time</span>
                          )}
                        </td>

                        {/* Status & Exceptions */}
                        <td className="py-3.5 px-4 align-top">
                          <p className={`capitalize ${statusTextClass(shp.current_status)}`}>
                            {shp.current_status.replace(/_/g, ' ')}
                          </p>
                          {primaryException ? (
                            <p
                              className={`text-[11px] mt-0.5 leading-snug max-w-[200px] ${
                                primaryException.severity === 'critical'
                                  ? 'text-red-700 font-medium'
                                  : primaryException.severity === 'warning'
                                  ? 'text-amber-800'
                                  : 'text-slate-500'
                              }`}
                            >
                              {primaryException.label}
                              {row.exceptions.length > 1 ? ` (+${row.exceptions.length - 1} more)` : ''}
                            </p>
                          ) : (
                            <p className="text-[11px] text-slate-500 mt-0.5">No active exceptions</p>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right Column: Selected Load Inspector + Carrier Exceptions Feed */}
        <div className="xl:col-span-4 space-y-6">
          {/* Selected Load Schedule & Action Inspector */}
          {inspectedRow && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Load Detail · <span className="font-mono">{inspectedRow.shipment.shipment_id}</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {inspectedRow.shipment.driver_name} ·{' '}
                    {inspectedRow.shipment.registration_number || inspectedRow.shipment.vehicle_id}
                  </p>
                </div>
                <span className={`text-xs capitalize ${statusTextClass(inspectedRow.shipment.current_status)}`}>
                  {inspectedRow.shipment.current_status.replace(/_/g, ' ')}
                </span>
              </div>

              <div className="p-5 space-y-4 text-xs">
                {/* Route & Cargo summary */}
                <div className="space-y-1">
                  <p className="font-semibold text-slate-900">
                    {inspectedRow.originLabel} → {inspectedRow.destinationLabel}
                  </p>
                  <p className="text-slate-600">
                    {inspectedRow.shipment.cargo_type || 'General Freight'} · {inspectedRow.shipment.required_dock_type} bay ·{' '}
                    {inspectedRow.shipment.customer_name || 'Customer'}
                  </p>
                  <p className="text-slate-500 flex items-center gap-1.5 pt-0.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>
                      {inspectedRow.shipment.gps_corridor || 'Active corridor'} ·{' '}
                      <span className="font-mono tabular-nums">
                        {inspectedRow.shipment.gps_speed_kmh ?? 0} km/h
                      </span>
                    </span>
                  </p>
                </div>

                {/* Schedule Timeline Key-Values */}
                <div className="border-t border-slate-100 pt-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Pickup / Origin</span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums text-right">
                      {inspectedRow.pickupPrimary}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Original ETA</span>
                    <span className="font-mono text-slate-700 tabular-nums">
                      {formatIstTime(inspectedRow.shipment.original_eta_ts)} IST
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Live Revised ETA</span>
                    <span
                      className={`font-mono font-semibold tabular-nums ${
                        inspectedRow.delayMinutes > 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatIstTime(inspectedRow.shipment.latest_eta_ts)} IST
                      {inspectedRow.delayMinutes > 0 ? ` (+${inspectedRow.delayMinutes}m)` : ''}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Drop-Off Dock Window</span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums text-right">
                      {inspectedRow.bookedSlot
                        ? `${formatIstTime(inspectedRow.bookedSlot.slot_start_ts)}–${formatIstTime(inspectedRow.bookedSlot.slot_end_ts)} IST (${inspectedRow.bookedSlot.dock_code})`
                        : 'Unassigned'}
                    </span>
                  </div>
                  {inspectedRow.shipment.gate_in_ts && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Gate Check-In</span>
                      <span className="font-mono text-slate-800 tabular-nums">
                        {formatIstTime(inspectedRow.shipment.gate_in_ts)} IST
                      </span>
                    </div>
                  )}
                  {inspectedRow.shipment.dock_in_ts && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Docked In</span>
                      <span className="font-mono text-slate-800 tabular-nums">
                        {formatIstTime(inspectedRow.shipment.dock_in_ts)} IST
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">
                      {inspectedRow.shipment.unload_complete_ts ? 'Completed Release' : 'Est. Unload Release'}
                    </span>
                    <span className="font-mono text-slate-800 tabular-nums">
                      {inspectedRow.estReleaseIst} IST
                    </span>
                  </div>
                  {inspectedRow.shipment.next_pickup_deadline_ts && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Next Pickup Cutoff</span>
                      <span className="font-mono font-semibold text-amber-800 tabular-nums">
                        {formatIstTime(inspectedRow.shipment.next_pickup_deadline_ts)} IST
                      </span>
                    </div>
                  )}
                </div>

                {/* Exceptions on Selected Load */}
                {inspectedRow.exceptions.length > 0 && (
                  <div className="border-t border-slate-100 pt-3.5 space-y-2">
                    <p className="font-semibold text-slate-900">Active Exceptions on This Load</p>
                    <div className="space-y-2">
                      {inspectedRow.exceptions.map((exc, idx) => (
                        <div key={`${exc.kind}-${idx}`} className="text-xs leading-relaxed">
                          <p
                            className={
                              exc.severity === 'critical'
                                ? 'font-semibold text-red-700'
                                : exc.severity === 'warning'
                                ? 'font-semibold text-amber-800'
                                : 'font-semibold text-slate-700'
                            }
                          >
                            {exc.label}
                          </p>
                          <p className="text-slate-600 mt-0.5">{exc.detail}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Linked Dispatch Notifications */}
                {inspectedNotifications.length > 0 && (
                  <div className="border-t border-slate-100 pt-3.5 space-y-2">
                    <p className="font-semibold text-slate-900">Recent Dispatch Alerts</p>
                    <div className="space-y-1.5">
                      {inspectedNotifications.map((n) => (
                        <div key={n.notification_id} className="text-xs text-slate-600">
                          <span className="font-medium text-slate-800">{n.title}:</span> {n.message}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Inline Delay Update Form */}
                {delayFormOpen && (
                  <form
                    onSubmit={(e) => void handleSubmitDelayUpdate(e)}
                    className="border-t border-slate-100 pt-3.5 space-y-2.5"
                  >
                    <label className="block text-xs font-semibold text-slate-800">
                      Update Delay From Original ETA (minutes)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        max={720}
                        step={5}
                        value={delayDeltaInput}
                        onChange={(e) => setDelayDeltaInput(e.target.value)}
                        className="w-28 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <button
                        type="submit"
                        disabled={delaySubmitting}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap disabled:opacity-50"
                      >
                        {delaySubmitting ? 'Saving...' : 'Save Revised ETA'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDelayFormOpen(false)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                {/* Direct Actions */}
                <div className="border-t border-slate-100 pt-3.5 flex flex-wrap items-center gap-2">
                  {!['completed', 'cancelled', 'no_show'].includes(inspectedRow.shipment.current_status) && (
                    <button
                      type="button"
                      onClick={() => {
                        setDelayDeltaInput(String(Math.max(30, inspectedRow.delayMinutes || 45)));
                        setDelayFormOpen((v) => !v);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Clock className="w-3.5 h-3.5 text-amber-700" />
                      <span>Log Delay</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      onOpenDriverChat(
                        inspectedRow.shipment.shipment_id,
                        inspectedRow.delayMinutes > 0
                          ? `Carrier dispatch checking on ${inspectedRow.shipment.shipment_id}: truck is delayed +${inspectedRow.delayMinutes} min with ETA ${formatIstTime(inspectedRow.shipment.latest_eta_ts)} IST. What compatible open drop-off slots are available?`
                          : undefined
                      )
                    }
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>Open Driver Cab</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenFacilitySchedule(inspectedRow.destinationFacilityId)}
                    className="px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <CalendarClock className="w-3.5 h-3.5" />
                    <span>Dock Board</span>
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Carrier Exceptions & Delays Watchlist */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
                <h2 className="text-sm font-bold text-slate-900">Carrier Exceptions &amp; Delay Watchlist</h2>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {carrierExceptionsList.length} flagged
              </span>
            </div>

            {carrierExceptionsList.length === 0 ? (
              <div className="p-6 text-center">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 mx-auto mb-2" />
                <p className="text-xs font-semibold text-slate-900">All loads running cleanly</p>
                <p className="text-xs text-slate-500 mt-1">
                  No delays, slot misses, or bay disruptions are currently open for {activeCarrierName}.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {carrierExceptionsList.map((row) => {
                  const topExc = row.exceptions[0];
                  const isActive = inspectedRow?.shipment.shipment_id === row.shipment.shipment_id;
                  return (
                    <button
                      key={row.shipment.shipment_id}
                      type="button"
                      onClick={() => {
                        setSelectedShipmentId(row.shipment.shipment_id);
                        setDelayFormOpen(false);
                      }}
                      className={`w-full text-left px-5 py-3.5 transition-colors block ${
                        isActive ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {row.shipment.shipment_id} · {row.shipment.driver_name}
                        </span>
                        <span
                          className={`font-mono font-semibold tabular-nums whitespace-nowrap ${
                            row.severityRank >= 3 ? 'text-red-700' : 'text-amber-700'
                          }`}
                        >
                          {row.delayMinutes > 0
                            ? `+${row.delayMinutes}m`
                            : row.shipment.current_status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 font-medium mt-1">
                        {topExc?.label}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">
                        {row.originLabel} → {row.destinationLabel} · Drop-off {row.dropoffPrimary}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Quick link to Live Fleet GPS */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <Truck className="w-5 h-5 text-blue-700 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900">Verify dock slot timing</p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Check live open bays across Jaipur DC and Manesar Hub.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onOpenFacilitySchedule(
                  inspectedRow?.destinationFacilityId || facilities[0]?.facility_id || 'FAC001'
                )
              }
              className="px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-lg flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
            >
              <span>Schedule</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
