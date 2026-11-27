import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowRightLeft,
  ArrowUpRight,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  GripVertical,
  Lock,
  MoveRight,
  Pencil,
  Search,
  Sparkles,
  Unlock,
  X,
  Zap,
} from 'lucide-react';
import {
  AppointmentSlot,
  Dock,
  Facility,
  FacilityReschedulePlan,
  OneClickScheduleSummary,
  Shipment,
} from '../types/logistics';
import { SEED_DOCK_EVENTS, SEED_FACILITY_RULES } from '../data/seedData';
import {
  formatIstTime,
  getShipmentDirection,
  parseIstMinutes,
  proposeFacilityReschedule,
} from '../lib/schedulingEngine';
import { formatFirestoreErrorMessage } from '../firebase';
import {
  applyReschedulePlan,
  commitAtomicSlotBooking,
  executeOneClickScheduleAll,
  moveSlotToOpenSlot,
  releaseSlotAssignment,
  updateOperationTimings,
  updateSlotTimeWindow,
} from '../services/firestoreService';

const formatMinsToHhmm = (totalMins: number): string => {
  const clamped = Math.max(0, Math.min(23 * 60 + 55, totalMins));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

const shiftHhmm = (hhmm: string, deltaMinutes: number): string => {
  const match = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!match) return hhmm;
  const mins = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
  return formatMinsToHhmm(mins + deltaMinutes);
};

interface Props {
  facilities: Facility[];
  docks: Dock[];
  slots: AppointmentSlot[];
  shipments: Shipment[];
  currentUid: string;
  isAdmin: boolean;
  onOpenAddWarehouse?: () => void;
  selectedFacilityOverride?: string;
  onConsumeFacilityOverride?: () => void;
}

export const DockScheduleBoard: React.FC<Props> = ({
  facilities,
  docks,
  slots,
  shipments,
  currentUid,
  isAdmin,
  onOpenAddWarehouse,
  selectedFacilityOverride,
  onConsumeFacilityOverride,
}) => {
  const [selectedFacilityId, setSelectedFacilityId] = useState<string>(
    selectedFacilityOverride || facilities[0]?.facility_id || 'FAC001'
  );
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [movingFromSlotId, setMovingFromSlotId] = useState<string | null>(null);
  const [dragSourceSlotId, setDragSourceSlotId] = useState<string | null>(null);
  const [dragOverSlotId, setDragOverSlotId] = useState<string | null>(null);
  const [assignShipmentKey, setAssignShipmentKey] = useState<string>('');
  const [alignBookingEta, setAlignBookingEta] = useState<boolean>(true);
  const [slotStartInput, setSlotStartInput] = useState<string>('');
  const [slotEndInput, setSlotEndInput] = useState<string>('');
  const [syncEtaWithSlot, setSyncEtaWithSlot] = useState<boolean>(true);
  const [moveTargetSlotId, setMoveTargetSlotId] = useState<string>('');
  const ganttSectionRef = useRef<HTMLElement | null>(null);

  // Inline Pickup / Drop-Off timing editor state for Operations table
  const [editingOpKey, setEditingOpKey] = useState<string | null>(null);
  const [editTimeHhmm, setEditTimeHhmm] = useState<string>('');
  const [editDeadlineHhmm, setEditDeadlineHhmm] = useState<string>('');
  const [editSlotAction, setEditSlotAction] = useState<'keep' | 'move' | 'auto' | 'release'>('keep');
  const [editTargetSlotId, setEditTargetSlotId] = useState<string>('');
  const [editCustomStartHhmm, setEditCustomStartHhmm] = useState<string>('');
  const [editCustomEndHhmm, setEditCustomEndHhmm] = useState<string>('');

  const [plan, setPlan] = useState<FacilityReschedulePlan | null>(null);
  const [oneClickSummary, setOneClickSummary] = useState<OneClickScheduleSummary | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyMode, setBusyMode] = useState<
    'facility' | 'network' | 'apply' | 'manual' | 'slot-time' | 'slot-move' | 'slot-release' | 'op-time' | null
  >(null);
  const [directionFilter, setDirectionFilter] = useState<'all' | 'inbound' | 'outbound'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const selectedSlot = useMemo(
    () => (selectedSlotId ? slots.find((s) => s.slot_id === selectedSlotId) || null : null),
    [slots, selectedSlotId]
  );

  useEffect(() => {
    if (selectedSlot) {
      setSlotStartInput(formatIstTime(selectedSlot.slot_start_ts));
      setSlotEndInput(formatIstTime(selectedSlot.slot_end_ts));
      setMoveTargetSlotId('');
    }
  }, [selectedSlot?.slot_id, selectedSlot?.slot_start_ts, selectedSlot?.slot_end_ts]);

  useEffect(() => {
    if (selectedFacilityOverride && facilities.some((f) => f.facility_id === selectedFacilityOverride)) {
      setSelectedFacilityId(selectedFacilityOverride);
      setSelectedSlotId(null);
      setMovingFromSlotId(null);
      setDragSourceSlotId(null);
      setDragOverSlotId(null);
      setEditingOpKey(null);
      setAssignShipmentKey('');
      setPlan(null);
      onConsumeFacilityOverride?.();
    }
  }, [selectedFacilityOverride, facilities, onConsumeFacilityOverride]);

  useEffect(() => {
    if (facilities.length > 0 && !facilities.some((f) => f.facility_id === selectedFacilityId)) {
      setSelectedFacilityId(facilities[0].facility_id);
    }
  }, [facilities, selectedFacilityId]);

  const activeFacility = useMemo(
    () => facilities.find((f) => f.facility_id === selectedFacilityId) || facilities[0],
    [facilities, selectedFacilityId]
  );

  const facilityDocks = useMemo(
    () =>
      docks
        .filter((d) => d.facility_id === selectedFacilityId)
        .sort((a, b) => a.dock_code.localeCompare(b.dock_code, undefined, { numeric: true })),
    [docks, selectedFacilityId]
  );

  const facilitySlots = useMemo(
    () => slots.filter((s) => s.facility_id === selectedFacilityId),
    [slots, selectedFacilityId]
  );

  // Align column headers 1:1 with the primary non-Heavy dock's slot columns (supports both full-day & peak-window warehouses)
  const standardSlotHours = useMemo(() => {
    const primaryDock =
      facilityDocks.find((d) => d.dock_type !== 'Heavy') || facilityDocks[0];
    if (primaryDock) {
      const dockSlots = facilitySlots
        .filter((s) => s.dock_id === primaryDock.dock_id)
        .sort((a, b) => a.slot_start_ts.localeCompare(b.slot_start_ts));
      if (dockSlots.length > 0) {
        return dockSlots.map((sl, idx) => ({
          key: `${sl.slot_id}-${idx}`,
          label: formatIstTime(sl.slot_start_ts),
        }));
      }
    }
    const openMin = activeFacility?.open_time
      ? parseIstMinutes(`2026-08-04T${activeFacility.open_time}:00+05:30`)
      : 7 * 60;
    const closeMin = activeFacility?.close_time
      ? parseIstMinutes(`2026-08-04T${activeFacility.close_time}:00+05:30`)
      : 22 * 60;
    const hours: Array<{ key: string; label: string }> = [];
    for (let cur = openMin; cur + 60 <= closeMin; cur += 60) {
      const label = formatMinsToHhmm(cur);
      hours.push({ key: label, label });
    }
    return hours;
  }, [activeFacility, facilityDocks, facilitySlots]);

  const facilityRules = useMemo(() => {
    const seeded = SEED_FACILITY_RULES.filter((r) => r.facility_id === selectedFacilityId);
    if (seeded.length > 0) return seeded;
    return [
      {
        rule_id: 'RULE001',
        facility_id: selectedFacilityId,
        title: 'Strict Dock-Type Matching',
        dock_type: 'ALL' as const,
        rule_summary: 'Standard, Reefer, and Heavy trucks are matched strictly to compatible bay classes for both inbound and outbound operations.',
        enforcement: 'HARD' as const,
      },
      {
        rule_id: 'RULE003',
        facility_id: selectedFacilityId,
        title: 'Operating Window Cut-Off',
        dock_type: 'ALL' as const,
        rule_summary: `Facility operates ${activeFacility?.open_time || '07:00'}–${activeFacility?.close_time || '22:00'} IST with atomic single-slot locking.`,
        enforcement: 'HARD' as const,
      },
    ];
  }, [selectedFacilityId, activeFacility]);

  const facilityEvents = useMemo(
    () => SEED_DOCK_EVENTS.filter((e) => e.facility_id === selectedFacilityId),
    [selectedFacilityId]
  );

  const normalizedSearch = searchQuery.trim().toLowerCase();

  const matchesShipmentQuery = (s: Shipment, q: string) =>
    s.shipment_id.toLowerCase().includes(q) ||
    (s.carrier_name || '').toLowerCase().includes(q) ||
    (s.carrier_id || '').toLowerCase().includes(q) ||
    s.driver_name.toLowerCase().includes(q) ||
    (s.registration_number || '').toLowerCase().includes(q);

  const matchingShipmentIds = useMemo(() => {
    if (!normalizedSearch) return new Set<string>();
    return new Set(
      shipments.filter((s) => matchesShipmentQuery(s, normalizedSearch)).map((s) => s.shipment_id)
    );
  }, [shipments, normalizedSearch]);

  const matchingFacilitySlotCount = useMemo(() => {
    if (!normalizedSearch) return 0;
    return facilitySlots.filter(
      (sl) => sl.active_shipment_id && matchingShipmentIds.has(sl.active_shipment_id)
    ).length;
  }, [facilitySlots, matchingShipmentIds, normalizedSearch]);

  // Active To & From operations touching the selected warehouse
  const facilityOperations = useMemo(() => {
    const rows: Array<{
      key: string;
      shipment: Shipment;
      leg: 'inbound' | 'outbound';
      direction: 'inbound' | 'outbound' | 'transfer';
      dockCode?: string;
      slotId?: string;
      counterparty: string;
    }> = [];

    for (const s of shipments) {
      if (['completed', 'cancelled', 'no_show'].includes(s.current_status)) continue;
      const dir = getShipmentDirection(s);

      if (
        (dir === 'outbound' && (s.origin_facility_id === selectedFacilityId || s.destination_facility_id === selectedFacilityId)) ||
        (dir === 'transfer' && s.origin_facility_id === selectedFacilityId)
      ) {
        const destName =
          dir === 'transfer'
            ? facilities.find((f) => f.facility_id === s.destination_facility_id)?.facility_name || s.destination_facility_id
            : s.destination_city || s.customer_name || 'Customer Site';
        rows.push({
          key: `${s.shipment_id}::outbound`,
          shipment: s,
          leg: 'outbound',
          direction: dir,
          dockCode: dir === 'transfer' ? s.outbound_dock_code : s.current_dock_code,
          slotId: dir === 'transfer' ? s.outbound_slot_id : s.current_slot_id,
          counterparty: `To ${destName}`,
        });
      }

      if (dir !== 'outbound' && s.destination_facility_id === selectedFacilityId) {
        const origName =
          dir === 'transfer' && s.origin_facility_id
            ? facilities.find((f) => f.facility_id === s.origin_facility_id)?.facility_name || s.origin_facility_id
            : s.origin_city || 'Origin Hub';
        rows.push({
          key: `${s.shipment_id}::inbound`,
          shipment: s,
          leg: 'inbound',
          direction: dir,
          dockCode: s.current_dock_code,
          slotId: s.current_slot_id,
          counterparty: `From ${origName}`,
        });
      }
    }

    return rows.filter((r) => {
      if (directionFilter !== 'all' && r.leg !== directionFilter) return false;
      if (!normalizedSearch) return true;
      return (
        matchesShipmentQuery(r.shipment, normalizedSearch) ||
        r.counterparty.toLowerCase().includes(normalizedSearch)
      );
    });
  }, [shipments, selectedFacilityId, facilities, directionFilter, normalizedSearch]);

  const otherFacilityMatch = useMemo(() => {
    if (!normalizedSearch || matchingFacilitySlotCount > 0 || facilityOperations.length > 0) return null;
    for (const fac of facilities) {
      if (fac.facility_id === selectedFacilityId) continue;
      const count = shipments.filter(
        (s) =>
          matchingShipmentIds.has(s.shipment_id) &&
          (s.destination_facility_id === fac.facility_id || s.origin_facility_id === fac.facility_id)
      ).length;
      if (count > 0) return { facility: fac, count };
    }
    return null;
  }, [
    normalizedSearch,
    matchingFacilitySlotCount,
    facilityOperations.length,
    facilities,
    selectedFacilityId,
    shipments,
    matchingShipmentIds,
  ]);

  const compatibleShipmentsForSlot = useMemo(() => {
    if (!selectedSlot) return [];
    const options: Array<{
      key: string;
      shipment: Shipment;
      leg: 'inbound' | 'outbound';
      label: string;
    }> = [];

    for (const s of shipments) {
      if (['completed', 'cancelled', 'no_show'].includes(s.current_status)) continue;
      if (s.required_dock_type !== selectedSlot.dock_type) continue;
      const dir = getShipmentDirection(s);

      if (
        (dir === 'outbound' && (s.origin_facility_id === selectedSlot.facility_id || s.destination_facility_id === selectedSlot.facility_id)) ||
        (dir === 'transfer' && s.origin_facility_id === selectedSlot.facility_id)
      ) {
        options.push({
          key: `${s.shipment_id}::outbound`,
          shipment: s,
          leg: 'outbound',
          label: `${s.shipment_id} [FROM/OUT] — ${s.driver_name} (${s.priority_code}, ${formatIstTime(s.latest_eta_ts)})`,
        });
      }

      if (dir !== 'outbound' && s.destination_facility_id === selectedSlot.facility_id) {
        options.push({
          key: `${s.shipment_id}::inbound`,
          shipment: s,
          leg: 'inbound',
          label: `${s.shipment_id} [TO/IN] — ${s.driver_name} (${s.priority_code}, ETA ${formatIstTime(s.latest_eta_ts)})`,
        });
      }
    }
    return options;
  }, [selectedSlot, shipments]);

  const selectedSlotShipment = useMemo(
    () =>
      selectedSlot?.active_shipment_id
        ? shipments.find((s) => s.shipment_id === selectedSlot.active_shipment_id) || null
        : null,
    [selectedSlot, shipments]
  );

  const openMoveSlotsForSelectedSlot = useMemo(() => {
    if (!selectedSlot) return [];
    return facilitySlots
      .filter(
        (s) =>
          s.slot_id !== selectedSlot.slot_id &&
          s.dock_type === selectedSlot.dock_type &&
          s.slot_status === 'open'
      )
      .sort(
        (a, b) =>
          a.slot_start_ts.localeCompare(b.slot_start_ts) ||
          a.dock_code.localeCompare(b.dock_code, undefined, { numeric: true })
      );
  }, [selectedSlot, facilitySlots]);

  const canMoveSlot = (slot: AppointmentSlot | null | undefined): boolean =>
    Boolean(
      isAdmin &&
        slot &&
        slot.active_shipment_id &&
        slot.slot_status !== 'completed'
    );

  const activeMoveSourceSlot = useMemo(() => {
    const srcId = dragSourceSlotId || movingFromSlotId;
    if (!srcId) return null;
    const found = facilitySlots.find((s) => s.slot_id === srcId) || null;
    if (!found || !found.active_shipment_id || found.slot_status === 'completed') return null;
    return found;
  }, [dragSourceSlotId, movingFromSlotId, facilitySlots]);

  const compatibleOpenCountForActiveMove = useMemo(() => {
    if (!activeMoveSourceSlot) return 0;
    return facilitySlots.filter(
      (s) =>
        s.slot_id !== activeMoveSourceSlot.slot_id &&
        s.slot_status === 'open' &&
        s.dock_type === activeMoveSourceSlot.dock_type
    ).length;
  }, [activeMoveSourceSlot, facilitySlots]);

  useEffect(() => {
    if (movingFromSlotId) {
      const current = facilitySlots.find((s) => s.slot_id === movingFromSlotId);
      if (!current || !current.active_shipment_id || current.slot_status === 'completed') {
        setMovingFromSlotId(null);
      }
    }
  }, [movingFromSlotId, facilitySlots]);

  const handleOneClickSchedule = async (scope: 'ALL' | string) => {
    setBusy(true);
    setBusyMode(scope === 'ALL' ? 'network' : 'facility');
    setFeedback(null);
    setPlan(null);
    try {
      const summary = await executeOneClickScheduleAll({
        scope,
        facilities,
        shipments,
        slots,
        uid: currentUid,
      });
      setOneClickSummary(summary);
      const scopeName =
        scope === 'ALL'
          ? `all ${summary.facilitiesProcessed} warehouse(s)`
          : activeFacility?.facility_name || scope;
      setFeedback(
        `Scheduled ${scopeName} in 1 click: ${summary.inboundScheduled} inbound (TO) + ${summary.outboundScheduled} outbound (FROM) booked atomically, ${summary.unchangedCount + summary.lockedCount} kept optimal/active, ${summary.escalatedCount} escalated.`
      );
    } catch (err) {
      setFeedback(`Schedule failed: ${formatFirestoreErrorMessage(err)}`);
    } finally {
      setBusy(false);
      setBusyMode(null);
    }
  };

  const handleRunOptimizer = () => {
    const proposed = proposeFacilityReschedule(selectedFacilityId, shipments, slots, facilities);
    setPlan(proposed);
    setOneClickSummary(null);
    setFeedback(null);
  };

  const handleApplyPlan = async () => {
    if (!plan) return;
    setBusy(true);
    setBusyMode('apply');
    setFeedback(null);
    try {
      const res = await applyReschedulePlan(plan, shipments, currentUid);
      setFeedback(
        `Applied To & From schedule: ${res.applied} shipment leg(s) committed atomically, ${res.escalated} escalation(s) routed to coordinators.`
      );
      setPlan(null);
    } catch (err) {
      setFeedback(`Apply schedule failed: ${formatFirestoreErrorMessage(err)}`);
    } finally {
      setBusy(false);
      setBusyMode(null);
    }
  };

  const handleManualAssign = async () => {
    if (!selectedSlot || !assignShipmentKey) return;
    const [shipmentId, legPart] = assignShipmentKey.split('::');
    const leg = legPart === 'outbound' ? 'outbound' : 'inbound';
    const shp = shipments.find((s) => s.shipment_id === shipmentId);
    if (!shp) return;

    setBusy(true);
    setBusyMode('manual');
    setFeedback(null);
    try {
      const slotStartMin = parseIstMinutes(selectedSlot.slot_start_ts);
      const origEtaMin = parseIstMinutes(shp.original_eta_ts);
      const res = await commitAtomicSlotBooking({
        slotId: selectedSlot.slot_id,
        shipmentId: shp.shipment_id,
        driverId: shp.driver_id,
        uid: currentUid,
        mode: 'confirm',
        leg,
        operationDirection: getShipmentDirection(shp),
        ...(alignBookingEta
          ? {
              newEtaTs: selectedSlot.slot_start_ts,
              etaSource: 'ops_override' as const,
              delayMinutes: Math.max(0, slotStartMin - origEtaMin),
            }
          : {}),
      });
      if (res.success) {
        setFeedback(
          `Confirmed ${shp.shipment_id} (${leg === 'outbound' ? 'Pickup FROM' : 'Drop-Off TO'}) on ${res.slotCode} (${res.slotWindow} IST, v${res.newVersion}).`
        );
        setAssignShipmentKey('');
      } else {
        setFeedback(`Booking blocked: ${res.conflictReason}`);
      }
    } catch (err) {
      setFeedback(`Booking failed: ${formatFirestoreErrorMessage(err)}`);
    } finally {
      setBusy(false);
      setBusyMode(null);
    }
  };

  const handleUpdateSlotWindow = async () => {
    if (!selectedSlot) return;
    setBusy(true);
    setBusyMode('slot-time');
    setFeedback(null);
    try {
      const res = await updateSlotTimeWindow({
        slotId: selectedSlot.slot_id,
        startHhmm: slotStartInput,
        endHhmm: slotEndInput,
        allSlots: slots,
        syncShipmentEta: syncEtaWithSlot,
        uid: currentUid,
      });
      setFeedback(res.message);
    } catch (err) {
      setFeedback(`Window update failed: ${formatFirestoreErrorMessage(err)}`);
    } finally {
      setBusy(false);
      setBusyMode(null);
    }
  };

  const handleMoveToOpenSlot = async (sourceSlotId: string, targetSlotId: string) => {
    if (!sourceSlotId || !targetSlotId || sourceSlotId === targetSlotId) return;
    setBusy(true);
    setBusyMode('slot-move');
    setFeedback(null);
    try {
      const res = await moveSlotToOpenSlot({
        sourceSlotId,
        targetSlotId,
        uid: currentUid,
        allowActiveOverride: isAdmin,
      });
      setFeedback(res.message);
      if (res.success) {
        setSelectedSlotId(res.targetSlotId || targetSlotId);
        setMovingFromSlotId(null);
        setMoveTargetSlotId('');
      }
    } catch (err) {
      setFeedback(`Move failed: ${formatFirestoreErrorMessage(err)}`);
    } finally {
      setDragSourceSlotId(null);
      setDragOverSlotId(null);
      setBusy(false);
      setBusyMode(null);
    }
  };

  const handleMoveSlotBooking = async () => {
    if (!selectedSlot || !moveTargetSlotId) return;
    await handleMoveToOpenSlot(selectedSlot.slot_id, moveTargetSlotId);
  };

  const handleSlotCellClick = (slot: AppointmentSlot) => {
    if (busy) return;

    // If user already selected a booked slot to move and now clicks an Open slot, move immediately
    if (activeMoveSourceSlot) {
      if (slot.slot_id === activeMoveSourceSlot.slot_id) {
        setMovingFromSlotId(null);
        setSelectedSlotId(null);
        return;
      }
      if (slot.slot_status === 'open') {
        if (slot.dock_type === activeMoveSourceSlot.dock_type) {
          void handleMoveToOpenSlot(activeMoveSourceSlot.slot_id, slot.slot_id);
        } else {
          setFeedback(
            `Dock compatibility rule (RULE001): ${activeMoveSourceSlot.active_shipment_id || activeMoveSourceSlot.dock_code} requires a ${activeMoveSourceSlot.dock_type} bay, but ${slot.dock_code} is ${slot.dock_type}.`
          );
        }
        return;
      }
    }

    setSelectedSlotId(slot.slot_id);
    if (canMoveSlot(slot)) {
      setMovingFromSlotId(slot.slot_id);
    } else {
      setMovingFromSlotId(null);
    }
  };

  const handleReleaseSlot = async () => {
    if (!selectedSlot) return;
    setBusy(true);
    setBusyMode('slot-release');
    setFeedback(null);
    try {
      const res = await releaseSlotAssignment({
        slotId: selectedSlot.slot_id,
        uid: currentUid,
      });
      setFeedback(res.message);
      if (res.success) {
        setMovingFromSlotId(null);
      }
    } catch (err) {
      setFeedback(`Release failed: ${formatFirestoreErrorMessage(err)}`);
    } finally {
      setBusy(false);
      setBusyMode(null);
    }
  };

  const openOpTimingEditor = (op: (typeof facilityOperations)[number]) => {
    if (editingOpKey === op.key) {
      setEditingOpKey(null);
      return;
    }
    const assignedSlot = op.slotId ? facilitySlots.find((s) => s.slot_id === op.slotId) : undefined;
    setEditingOpKey(op.key);
    setEditTimeHhmm(formatIstTime(op.shipment.latest_eta_ts));
    setEditDeadlineHhmm(
      op.shipment.next_pickup_deadline_ts ? formatIstTime(op.shipment.next_pickup_deadline_ts) : ''
    );
    setEditSlotAction('keep');
    setEditTargetSlotId('');
    setEditCustomStartHhmm(assignedSlot ? formatIstTime(assignedSlot.slot_start_ts) : '');
    setEditCustomEndHhmm(assignedSlot ? formatIstTime(assignedSlot.slot_end_ts) : '');
  };

  const handleSaveOpTimings = async (op: (typeof facilityOperations)[number]) => {
    setBusy(true);
    setBusyMode('op-time');
    setFeedback(null);
    try {
      const origDeadline = op.shipment.next_pickup_deadline_ts
        ? formatIstTime(op.shipment.next_pickup_deadline_ts)
        : '';
      const res = await updateOperationTimings({
        shipment: op.shipment,
        facilityId: selectedFacilityId,
        leg: op.leg,
        newTimeHhmm: editTimeHhmm,
        deadlineHhmm: editDeadlineHhmm,
        includeDeadlineUpdate: isAdmin && editDeadlineHhmm !== origDeadline,
        slotAction: editSlotAction,
        targetSlotId: editSlotAction === 'move' ? editTargetSlotId : undefined,
        customSlotStartHhmm: isAdmin && editSlotAction === 'keep' ? editCustomStartHhmm : undefined,
        customSlotEndHhmm: isAdmin && editSlotAction === 'keep' ? editCustomEndHhmm : undefined,
        facilities,
        slots,
        uid: currentUid,
      });
      setFeedback(res.message);
      if (res.success) {
        setEditingOpKey(null);
      }
    } catch (err) {
      setFeedback(`Timing update failed: ${formatFirestoreErrorMessage(err)}`);
    } finally {
      setBusy(false);
      setBusyMode(null);
    }
  };

  const getSlotCellStyle = (slot: AppointmentSlot) => {
    switch (slot.slot_status) {
      case 'in_progress':
      case 'completed':
        return 'bg-slate-900 text-white border-slate-900';
      case 'confirmed':
        return slot.active_operation_direction === 'outbound'
          ? 'bg-emerald-700 text-white border-emerald-700'
          : 'bg-blue-700 text-white border-blue-700';
      case 'held':
        return 'bg-amber-100 text-amber-950 border-amber-400';
      case 'breakdown':
        return 'hatch-breakdown bg-red-50 text-red-900 border-red-300';
      case 'maintenance':
        return 'hatch-maintenance bg-slate-100 text-slate-800 border-slate-300';
      case 'blocked':
        return 'hatch-blocked bg-slate-100 text-slate-700 border-slate-300';
      case 'no_show':
        return 'bg-slate-100 text-slate-600 border-slate-300';
      default:
        return slot.history_shipment_id
          ? 'bg-white text-slate-400 border-dashed border-slate-300 hover:border-blue-500'
          : 'bg-white text-slate-400 border-slate-200 hover:border-blue-500 hover:bg-blue-50/40';
    }
  };

  const getSlotShortText = (slot: AppointmentSlot) => {
    if (slot.active_shipment_id) return slot.active_shipment_id.replace('SHP', '');
    if (slot.slot_status === 'breakdown') return 'DOWN';
    if (slot.slot_status === 'maintenance') return 'MAINT';
    if (slot.slot_status === 'no_show') return `${(slot.history_shipment_id || '').replace('SHP', '')}×`;
    if (slot.history_shipment_id) return slot.history_shipment_id.replace('SHP', '');
    return 'Open';
  };

  const getSlotDirLabel = (slot: AppointmentSlot) => {
    if (!slot.active_shipment_id) return null;
    if (slot.active_operation_direction === 'outbound') return 'OUT';
    if (slot.active_operation_direction === 'inbound' || slot.active_operation_direction === 'transfer') return 'IN';
    return null;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Warehouse Dock Schedule &amp; One-Click To/From Control
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {facilities.length} active warehouse{facilities.length === 1 ? '' : 's'} · 4 August 2026 (Asia/Kolkata +05:30) · Schedule all inbound &amp; outbound docks in one click
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && onOpenAddWarehouse && (
            <button
              type="button"
              onClick={onOpenAddWarehouse}
              className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Building2 className="w-3.5 h-3.5 text-blue-700" />
              <span>Add Warehouse</span>
            </button>
          )}

          {isAdmin && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleOneClickSchedule(selectedFacilityId)}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>
                {busyMode === 'facility'
                  ? 'Scheduling Warehouse...'
                  : '1-Click Schedule This Warehouse (To & From)'}
              </span>
            </button>
          )}

          {isAdmin && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleOneClickSchedule('ALL')}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {busyMode === 'network'
                  ? 'Scheduling All Warehouses...'
                  : `Schedule All ${facilities.length} Warehouses`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Dynamic Warehouse Switcher + Preview Proposal */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
          {facilities.map((fac) => (
            <button
              key={fac.facility_id}
              type="button"
              onClick={() => {
                setSelectedFacilityId(fac.facility_id);
                setSelectedSlotId(null);
                setMovingFromSlotId(null);
                setDragSourceSlotId(null);
                setDragOverSlotId(null);
                setEditingOpKey(null);
                setPlan(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                selectedFacilityId === fac.facility_id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {fac.facility_name} ({fac.facility_id})
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 flex-1 sm:flex-initial justify-end">
          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search shipment # or carrier name..."
              aria-label="Search dock schedule by shipment number or carrier name"
              className="w-full pl-8 pr-8 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear dock schedule search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleRunOptimizer}
            className="px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-lg whitespace-nowrap"
          >
            Preview To &amp; From Proposal First
          </button>
        </div>
      </div>

      {normalizedSearch && (
        <div className="px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 flex flex-wrap items-center justify-between gap-3">
          <span>
            Filter &ldquo;<span className="font-semibold text-slate-900">{searchQuery.trim()}</span>&rdquo;:{' '}
            <span className="font-mono tabular-nums font-semibold text-slate-900">{matchingFacilitySlotCount}</span> booked slot
            {matchingFacilitySlotCount === 1 ? '' : 's'} highlighted ·{' '}
            <span className="font-mono tabular-nums font-semibold text-slate-900">{facilityOperations.length}</span> operation
            {facilityOperations.length === 1 ? '' : 's'} in {activeFacility?.facility_name || selectedFacilityId}
          </span>
          <div className="flex items-center gap-3">
            {otherFacilityMatch && (
              <button
                type="button"
                onClick={() => {
                  setSelectedFacilityId(otherFacilityMatch.facility.facility_id);
                  setSelectedSlotId(null);
                  setMovingFromSlotId(null);
                  setEditingOpKey(null);
                }}
                className="font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
              >
                Switch to {otherFacilityMatch.facility.facility_name} ({otherFacilityMatch.count} match
                {otherFacilityMatch.count === 1 ? '' : 'es'}) →
              </button>
            )}
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              Clear search
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-950 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-blue-700 shrink-0" />
            <span>{feedback}</span>
          </div>
          <button type="button" onClick={() => setFeedback(null)} className="text-blue-700 hover:text-blue-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 1-Click Execution Summary Breakdown */}
      {oneClickSummary && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                1-Click To &amp; From Schedule Results ({oneClickSummary.scope === 'ALL' ? `All ${oneClickSummary.facilitiesProcessed} Warehouses` : activeFacility?.facility_name || oneClickSummary.scope})
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {oneClickSummary.inboundScheduled} inbound (TO) booked · {oneClickSummary.outboundScheduled} outbound (FROM) booked · {oneClickSummary.unchangedCount + oneClickSummary.lockedCount} kept optimal/active · {oneClickSummary.escalatedCount} escalated · -{oneClickSummary.waitSavedMin} min est. detention
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOneClickSummary(null)}
              className="text-xs text-slate-500 hover:text-slate-900"
            >
              Dismiss
            </button>
          </div>
          {oneClickSummary.details.length > 0 && (
            <div className="overflow-x-auto max-h-64 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 bg-white sticky top-0">
                    <th className="py-2 px-4">Warehouse</th>
                    <th className="py-2 px-4">Shipment &amp; Driver</th>
                    <th className="py-2 px-4">Operation Leg</th>
                    <th className="py-2 px-4">Assigned Dock Window</th>
                    <th className="py-2 px-4">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {oneClickSummary.details.map((row, idx) => (
                    <tr key={`${row.shipment_id}-${row.leg}-${row.facility_id}-${idx}`}>
                      <td className="py-2 px-4 font-medium text-slate-800">{row.facility_name}</td>
                      <td className="py-2 px-4 font-mono text-slate-900">
                        {row.shipment_id} <span className="font-sans text-slate-500">· {row.driver_name}</span>
                      </td>
                      <td className="py-2 px-4">
                        <span className={row.leg === 'outbound' ? 'text-emerald-700 font-semibold' : 'text-blue-700 font-semibold'}>
                          {row.leg === 'outbound' ? 'Outbound (FROM)' : 'Inbound (TO)'}
                        </span>
                        {row.direction === 'transfer' && <span className="text-slate-400"> · Transfer</span>}
                      </td>
                      <td className="py-2 px-4 font-mono text-slate-800">{row.slot_label}</td>
                      <td className="py-2 px-4 capitalize font-medium">
                        {row.action === 'scheduled' ? (
                          <span className="text-blue-700">Committed</span>
                        ) : row.action === 'locked' ? (
                          <span className="text-slate-600">Active (Locked)</span>
                        ) : row.action === 'escalated' ? (
                          <span className="text-red-700">Escalated</span>
                        ) : (
                          <span className="text-slate-500">Kept Optimal</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Dock Gantt Grid */}
      <section ref={ganttSectionRef} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm bg-slate-900 inline-block" /> In Progress / Fixed
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm bg-blue-700 inline-block" /> Confirmed Inbound (TO)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm bg-emerald-700 inline-block" /> Confirmed Outbound (FROM)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm bg-amber-100 border border-amber-400 inline-block" /> Held
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm hatch-breakdown border border-red-300 inline-block" /> Breakdown
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm hatch-maintenance border border-slate-300 inline-block" /> Maintenance
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm bg-white border border-slate-200 inline-block" /> Open
            </span>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {activeFacility?.open_time || '07:00'}–{activeFacility?.close_time || '22:00'} IST · {facilitySlots.length} slots · {facilityDocks.length} bays
          </span>
        </div>

        {/* Inline Dock Action Bar (directly above Gantt rows — no scrolling needed) */}
        {!selectedSlot ? (
          <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <ArrowRightLeft className="w-3.5 h-3.5 text-blue-700 shrink-0" />
              <span>
                {isAdmin
                  ? 'Operations Control: Drag any booked slot directly onto a compatible Open slot, or click a booked slot to highlight Open slots and click one to move.'
                  : 'Click any Open slot on the grid below to book a compatible pickup or drop-off window.'}
              </span>
            </div>
            <span className="text-[11px] text-slate-500 font-mono">
              RULE001: Standard → Standard · Reefer → Reefer · Heavy → Heavy
            </span>
          </div>
        ) : selectedSlot.active_shipment_id ? (
          <div className="px-6 py-3.5 bg-blue-50/75 border-b border-blue-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span className="inline-flex items-center gap-1 font-mono font-bold text-slate-900">
                  <GripVertical className="w-3.5 h-3.5 text-blue-700" />
                  {selectedSlot.active_shipment_id}
                </span>
                {selectedSlotShipment && (
                  <span className="text-slate-700 font-medium">{selectedSlotShipment.driver_name}</span>
                )}
                <span className="text-slate-400">·</span>
                <span className="font-mono text-slate-800 font-semibold">
                  Bay {selectedSlot.dock_code} ({formatIstTime(selectedSlot.slot_start_ts)}–{formatIstTime(selectedSlot.slot_end_ts)} IST)
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-700 capitalize">
                  {selectedSlot.dock_type} · {selectedSlot.slot_status.replace(/_/g, ' ')}
                </span>
                {isAdmin && activeMoveSourceSlot?.slot_id === selectedSlot.slot_id && (
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded">
                    <MoveRight className="w-3.5 h-3.5" />
                    Click any green Open {selectedSlot.dock_type} slot below (or drag &amp; drop) — {compatibleOpenCountForActiveMove} open
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedSlotId(null);
                  setMovingFromSlotId(null);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                <X className="w-3.5 h-3.5" />
                <span>Done</span>
              </button>
            </div>

            {isAdmin && selectedSlot.slot_status !== 'completed' && (
              <div className="flex flex-wrap items-center gap-3 text-xs">
                {/* Quick Move-to-Open dropdown */}
                <div className="flex items-center gap-1.5">
                  <select
                    value={moveTargetSlotId}
                    onChange={(e) => setMoveTargetSlotId(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                    aria-label="Move booking to Open slot"
                  >
                    <option value="">
                      Move to Open {selectedSlot.dock_type} slot ({openMoveSlotsForSelectedSlot.length})...
                    </option>
                    {openMoveSlotsForSelectedSlot.map((sl) => (
                      <option key={sl.slot_id} value={sl.slot_id}>
                        {sl.dock_code} · {formatIstTime(sl.slot_start_ts)}–{formatIstTime(sl.slot_end_ts)} IST
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!moveTargetSlotId || busy}
                    onClick={() => void handleMoveSlotBooking()}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap disabled:opacity-50"
                  >
                    {busyMode === 'slot-move' ? 'Moving...' : 'Move'}
                  </button>
                </div>

                {/* Inline Start/End timing edit */}
                <div className="flex items-center gap-1.5 pl-3 border-l border-blue-200">
                  <span className="text-[11px] font-semibold text-slate-700">Time:</span>
                  <input
                    type="time"
                    value={slotStartInput}
                    onChange={(e) => setSlotStartInput(e.target.value)}
                    aria-label="Slot start time IST"
                    className="px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                  <span className="text-slate-400">–</span>
                  <input
                    type="time"
                    value={slotEndInput}
                    onChange={(e) => setSlotEndInput(e.target.value)}
                    aria-label="Slot end time IST"
                    className="px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                  <button
                    type="button"
                    disabled={busy || !slotStartInput || !slotEndInput}
                    onClick={() => void handleUpdateSlotWindow()}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap disabled:opacity-50"
                  >
                    {busyMode === 'slot-time' ? 'Saving...' : 'Save Time'}
                  </button>
                </div>

                {/* Release back to Open */}
                {(selectedSlot.slot_status === 'confirmed' || selectedSlot.slot_status === 'held') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleReleaseSlot()}
                    className="ml-auto px-3 py-1.5 text-xs font-medium text-red-700 bg-white hover:bg-red-50 border border-red-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>{busyMode === 'slot-release' ? 'Releasing...' : 'Release to Open'}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        ) : selectedSlot.slot_status === 'open' ? (
          <div className="px-6 py-3.5 bg-emerald-50/70 border-b border-emerald-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span className="font-semibold text-emerald-900">Open Slot</span>
                <span className="text-slate-400">·</span>
                <span className="font-mono font-bold text-slate-900">
                  Bay {selectedSlot.dock_code} ({formatIstTime(selectedSlot.slot_start_ts)}–{formatIstTime(selectedSlot.slot_end_ts)} IST)
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-700">{selectedSlot.dock_type} Bay</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSlotId(null)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                <X className="w-3.5 h-3.5" />
                <span>Close</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="flex items-center gap-1.5 flex-1 min-w-[260px]">
                <select
                  value={assignShipmentKey}
                  onChange={(e) => setAssignShipmentKey(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                  aria-label="Book compatible shipment into Open slot"
                >
                  <option value="">
                    Book compatible {selectedSlot.dock_type} shipment ({compatibleShipmentsForSlot.length})...
                  </option>
                  {compatibleShipmentsForSlot.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!assignShipmentKey || busy}
                  onClick={() => void handleManualAssign()}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap disabled:opacity-50"
                >
                  {busyMode === 'manual' ? 'Booking...' : 'Confirm Slot'}
                </button>
              </div>

              {isAdmin && (
                <div className="flex items-center gap-1.5 pl-3 border-l border-emerald-200">
                  <span className="text-[11px] font-semibold text-slate-700">Window:</span>
                  <input
                    type="time"
                    value={slotStartInput}
                    onChange={(e) => setSlotStartInput(e.target.value)}
                    aria-label="Open slot start time IST"
                    className="px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                  <span className="text-slate-400">–</span>
                  <input
                    type="time"
                    value={slotEndInput}
                    onChange={(e) => setSlotEndInput(e.target.value)}
                    aria-label="Open slot end time IST"
                    className="px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                  <button
                    type="button"
                    disabled={busy || !slotStartInput || !slotEndInput}
                    onClick={() => void handleUpdateSlotWindow()}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap disabled:opacity-50"
                  >
                    {busyMode === 'slot-time' ? 'Saving...' : 'Save Time'}
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-bold text-slate-900">
                Bay {selectedSlot.dock_code} ({formatIstTime(selectedSlot.slot_start_ts)}–{formatIstTime(selectedSlot.slot_end_ts)} IST)
              </span>
              <span className="text-slate-600 capitalize">
                · {selectedSlot.slot_status.replace(/_/g, ' ')}
              </span>
              {selectedSlot.event_note && (
                <span className="text-slate-500">— {selectedSlot.event_note}</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {isAdmin &&
                selectedSlot.slot_status !== 'completed' &&
                selectedSlot.slot_status !== 'in_progress' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleReleaseSlot()}
                    className="px-3 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-lg disabled:opacity-50"
                  >
                    {busyMode === 'slot-release' ? 'Reopening...' : 'Reopen as Open Slot'}
                  </button>
                )}
              <button
                type="button"
                onClick={() => setSelectedSlotId(null)}
                className="text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <div className="overflow-x-auto p-5">
          {facilityDocks.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No dock bays provisioned yet for this warehouse.
            </p>
          ) : (
            <div className="min-w-[820px] space-y-2.5">
              {standardSlotHours.length > 0 && (
                <div
                  className="grid gap-1.5 text-[11px] font-mono tabular-nums text-slate-500 pb-1"
                  style={{
                    gridTemplateColumns: `124px repeat(${standardSlotHours.length}, minmax(54px, 1fr))`,
                  }}
                >
                  <div className="font-sans font-semibold text-slate-700">Dock Bay</div>
                  {standardSlotHours.map((col) => (
                    <div key={col.key} className="text-center">
                      {col.label}
                    </div>
                  ))}
                </div>
              )}

              {facilityDocks.map((dock) => {
                const dockSlots = facilitySlots
                  .filter((s) => s.dock_id === dock.dock_id)
                  .sort((a, b) => a.slot_start_ts.localeCompare(b.slot_start_ts));
                const isHeavy = dock.dock_type === 'Heavy';

                return (
                  <div key={dock.dock_id} className="grid grid-cols-[124px_1fr] gap-2 items-center">
                    <div className="pr-2">
                      <div className="text-sm font-bold text-slate-900 font-mono">{dock.dock_code}</div>
                      <div className="text-[11px] text-slate-500">
                        {dock.dock_type} · {dock.max_weight_tons}T
                      </div>
                    </div>

                    <div
                      className="grid gap-1.5"
                      style={{
                        gridTemplateColumns: `repeat(${Math.max(1, dockSlots.length)}, minmax(54px, 1fr))`,
                      }}
                    >
                      {dockSlots.map((slot) => {
                        const dirLabel = getSlotDirLabel(slot);
                        const startLabel = formatIstTime(slot.slot_start_ts);
                        const durationMin = Math.max(
                          0,
                          parseIstMinutes(slot.slot_end_ts) - parseIstMinutes(slot.slot_start_ts)
                        );
                        const expectedDuration = isHeavy ? 90 : 60;
                        const hasCustomTiming =
                          (!isHeavy && !startLabel.endsWith(':00')) ||
                          (durationMin > 0 && durationMin !== expectedDuration);

                        const isMovable = canMoveSlot(slot);
                        const isMoveSource = activeMoveSourceSlot?.slot_id === slot.slot_id;
                        const isCompatibleOpenTarget = Boolean(
                          activeMoveSourceSlot &&
                            slot.slot_status === 'open' &&
                            slot.dock_type === activeMoveSourceSlot.dock_type
                        );
                        const isIncompatibleOpenTarget = Boolean(
                          activeMoveSourceSlot &&
                            slot.slot_status === 'open' &&
                            slot.dock_type !== activeMoveSourceSlot.dock_type
                        );
                        const isDragHovered = dragOverSlotId === slot.slot_id;
                        const isSearchMatch = Boolean(
                          normalizedSearch &&
                            slot.active_shipment_id &&
                            matchingShipmentIds.has(slot.active_shipment_id)
                        );
                        const isDimmedBySearch = Boolean(
                          normalizedSearch && !isSearchMatch && !isCompatibleOpenTarget
                        );

                        const cellVisualClass = isCompatibleOpenTarget
                          ? isDragHovered
                            ? 'bg-emerald-600 text-white border-2 border-emerald-700 scale-[1.03] shadow-sm'
                            : 'bg-emerald-50 text-emerald-900 border-2 border-dashed border-emerald-500 hover:bg-emerald-600 hover:text-white hover:border-emerald-700'
                          : isIncompatibleOpenTarget
                          ? `${getSlotCellStyle(slot)} opacity-40 cursor-not-allowed`
                          : getSlotCellStyle(slot);

                        return (
                          <button
                            key={slot.slot_id}
                            type="button"
                            draggable={!busy && isMovable}
                            onDragStart={(e) => {
                              if (!isMovable || busy) {
                                e.preventDefault();
                                return;
                              }
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', slot.slot_id);
                              setDragSourceSlotId(slot.slot_id);
                              setSelectedSlotId(slot.slot_id);
                              setMovingFromSlotId(slot.slot_id);
                            }}
                            onDragEnd={() => {
                              setDragSourceSlotId(null);
                              setDragOverSlotId(null);
                            }}
                            onDragOver={(e) => {
                              if (slot.slot_status === 'open' && dragSourceSlotId) {
                                e.preventDefault();
                                e.dataTransfer.dropEffect = isCompatibleOpenTarget ? 'move' : 'none';
                                if (dragOverSlotId !== slot.slot_id) {
                                  setDragOverSlotId(slot.slot_id);
                                }
                              }
                            }}
                            onDragLeave={() => {
                              if (dragOverSlotId === slot.slot_id) {
                                setDragOverSlotId(null);
                              }
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              const srcId = e.dataTransfer.getData('text/plain') || dragSourceSlotId;
                              setDragOverSlotId(null);
                              setDragSourceSlotId(null);
                              if (!srcId || srcId === slot.slot_id || slot.slot_status !== 'open') return;
                              const src = facilitySlots.find((s) => s.slot_id === srcId);
                              if (!src) return;
                              if (src.dock_type !== slot.dock_type) {
                                setFeedback(
                                  `Dock compatibility rule (RULE001): ${src.active_shipment_id || src.dock_code} requires a ${src.dock_type} bay, but ${slot.dock_code} is ${slot.dock_type}.`
                                );
                                return;
                              }
                              void handleMoveToOpenSlot(src.slot_id, slot.slot_id);
                            }}
                            onClick={() => handleSlotCellClick(slot)}
                            title={
                              isCompatibleOpenTarget
                                ? `Click or drop here to move ${activeMoveSourceSlot?.active_shipment_id} to ${slot.dock_code} (${startLabel}–${formatIstTime(slot.slot_end_ts)} IST)`
                                : `${slot.dock_code} ${startLabel}–${formatIstTime(slot.slot_end_ts)} (${slot.slot_status})${slot.active_shipment_id ? ` · ${slot.active_shipment_id}${isMovable ? ' — click or drag to move to an Open slot' : ''}` : ''}`
                            }
                            className={`h-12 rounded-md border text-[11px] font-mono tabular-nums transition-all flex flex-col items-center justify-center px-1 ${cellVisualClass} ${
                              isMovable ? 'cursor-grab active:cursor-grabbing' : ''
                            } ${
                              isMoveSource || selectedSlot?.slot_id === slot.slot_id
                                ? 'ring-2 ring-blue-600 ring-offset-1'
                                : isSearchMatch
                                ? 'ring-2 ring-amber-500 ring-offset-1 shadow-sm'
                                : ''
                            } ${isDimmedBySearch ? 'opacity-30' : ''}`}
                          >
                            {isCompatibleOpenTarget ? (
                              <>
                                <span className="font-bold leading-tight">
                                  {isDragHovered ? 'Drop' : 'Move'}
                                </span>
                                <span className="text-[9px] opacity-90 leading-tight">{startLabel}</span>
                              </>
                            ) : (
                              <>
                                <span
                                  className={
                                    slot.history_shipment_id && slot.slot_status === 'open'
                                      ? 'line-through'
                                      : 'font-semibold leading-tight'
                                  }
                                >
                                  {getSlotShortText(slot)}
                                </span>
                                {hasCustomTiming ? (
                                  <span className="text-[9px] opacity-90 leading-tight">
                                    {startLabel}
                                    {dirLabel ? `·${dirLabel}` : ''}
                                  </span>
                                ) : dirLabel ? (
                                  <span className="text-[9px] opacity-90 leading-tight">{dirLabel}</span>
                                ) : isHeavy ? (
                                  <span className="text-[9px] opacity-80 leading-tight">{startLabel}</span>
                                ) : null}
                              </>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Pickup & Drop-Off Operations Queue for Active Warehouse */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Pickup &amp; Drop-Off Schedule — {activeFacility?.facility_name || selectedFacilityId}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Adjust pickup (FROM / outbound) and drop-off (TO / inbound) timings, cutoffs, or dock bay assignments flexibly in real time
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {([
              { id: 'all', label: 'All Pickup & Drop-Off' },
              { id: 'inbound', label: 'Drop-Off (TO)' },
              { id: 'outbound', label: 'Pickup (FROM)' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setDirectionFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  directionFilter === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {facilityOperations.length === 0 ? (
          <div className="px-6 py-6 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-3">
            <span>
              {normalizedSearch
                ? `No pickup or drop-off operations in ${activeFacility?.facility_name || selectedFacilityId} match "${searchQuery.trim()}".`
                : `No active ${directionFilter === 'all' ? 'pickup or drop-off' : directionFilter === 'outbound' ? 'pickup' : 'drop-off'} operations queued for this warehouse yet. Dispatch a new order from Orders & Ratings or add sample operations when creating a warehouse.`}
            </span>
            {normalizedSearch && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
              >
                Clear search
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4">Operation</th>
                  <th className="py-2.5 px-4">Shipment, Carrier &amp; Driver</th>
                  <th className="py-2.5 px-4">Counterparty Route</th>
                  <th className="py-2.5 px-4">Dock Class</th>
                  <th className="py-2.5 px-4 text-right">Target Time (IST)</th>
                  <th className="py-2.5 px-4">Assigned Bay &amp; Window</th>
                  <th className="py-2.5 px-4 text-right">Timing Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {facilityOperations.map((op) => {
                  const assignedSlot = op.slotId
                    ? facilitySlots.find((s) => s.slot_id === op.slotId)
                    : undefined;
                  const isEditing = editingOpKey === op.key;
                  const isLockedActive =
                    op.shipment.current_status === 'unloading' ||
                    assignedSlot?.slot_status === 'in_progress';
                  const openCompatibleSlots = isEditing
                    ? facilitySlots
                        .filter(
                          (s) =>
                            s.dock_type === op.shipment.required_dock_type &&
                            s.slot_status === 'open' &&
                            s.slot_id !== op.slotId
                        )
                        .sort(
                          (a, b) =>
                            a.slot_start_ts.localeCompare(b.slot_start_ts) ||
                            a.dock_code.localeCompare(b.dock_code, undefined, { numeric: true })
                        )
                    : [];

                  return (
                    <React.Fragment key={op.key}>
                      <tr className={isEditing ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'}>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 font-semibold ${
                              op.leg === 'outbound' ? 'text-emerald-700' : 'text-blue-700'
                            }`}
                          >
                            {op.leg === 'outbound' ? (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowDownLeft className="w-3.5 h-3.5" />
                            )}
                            {op.leg === 'outbound' ? 'Pickup (FROM)' : 'Drop-Off (TO)'}
                          </span>
                          {op.direction === 'transfer' && (
                            <span className="text-slate-400 ml-1">· Transfer</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <div>
                            <span className="font-mono font-semibold text-slate-900">{op.shipment.shipment_id}</span>
                            <span className="text-slate-500"> · {op.shipment.driver_name}</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {op.shipment.carrier_name || op.shipment.carrier_id}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">{op.counterparty}</td>
                        <td className="py-2.5 px-4 text-slate-700">{op.shipment.required_dock_type}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          <div>
                            {formatIstTime(op.shipment.latest_eta_ts)}
                            {op.shipment.eta_source === 'ops_override' && (
                              <span className="ml-1.5 text-[10px] font-sans font-semibold text-blue-700">
                                Ops
                              </span>
                            )}
                          </div>
                          {op.shipment.next_pickup_deadline_ts && (
                            <div className="text-[10px] text-slate-500">
                              Cutoff {formatIstTime(op.shipment.next_pickup_deadline_ts)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                          {assignedSlot ? (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSlotId(assignedSlot.slot_id);
                                if (canMoveSlot(assignedSlot)) {
                                  setMovingFromSlotId(assignedSlot.slot_id);
                                }
                                ganttSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                              }}
                              className="text-left hover:underline text-slate-900 font-semibold"
                              title="Select slot on dock schedule grid to move or edit timing"
                            >
                              {assignedSlot.dock_code}{' '}
                              <span className="font-normal text-slate-600">
                                {formatIstTime(assignedSlot.slot_start_ts)}–{formatIstTime(assignedSlot.slot_end_ts)}
                              </span>
                            </button>
                          ) : op.dockCode ? (
                            <span className="font-semibold text-slate-900">{op.dockCode}</span>
                          ) : (
                            <span className="text-amber-700 font-sans font-medium">Unscheduled</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => openOpTimingEditor(op)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                              isEditing
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-blue-400 hover:text-blue-700'
                            }`}
                          >
                            <Pencil className="w-3 h-3" />
                            <span>{isEditing ? 'Close' : 'Edit Timing'}</span>
                          </button>
                        </td>
                      </tr>

                      {isEditing && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={7} className="px-5 py-4 border-t border-blue-100">
                            <div className="space-y-4">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                                  <Clock className="w-4 h-4 text-blue-700" />
                                  <span>
                                    Adjust {op.leg === 'outbound' ? 'Pickup (FROM)' : 'Drop-Off (TO)'} Timing — {op.shipment.shipment_id} ({op.shipment.driver_name})
                                  </span>
                                </div>
                                {isLockedActive && (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800">
                                    <Lock className="w-3 h-3" /> Bay active in progress — target ETA can update, bay release locked
                                  </span>
                                )}
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                                {/* Target Pickup / Drop-Off Time */}
                                <div className="md:col-span-4 space-y-1.5">
                                  <label className="block text-[11px] font-semibold text-slate-700">
                                    {op.leg === 'outbound' ? 'Target Pickup Time (IST)' : 'Target Drop-Off Time (IST)'}
                                  </label>
                                  <div className="flex items-center gap-2">
                                    <input
                                      type="time"
                                      value={editTimeHhmm}
                                      onChange={(e) => setEditTimeHhmm(e.target.value)}
                                      className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                                    />
                                    <div className="flex items-center gap-1 flex-wrap">
                                      {[-30, -15, 15, 30, 60].map((delta) => (
                                        <button
                                          key={delta}
                                          type="button"
                                          onClick={() => setEditTimeHhmm((prev) => shiftHhmm(prev, delta))}
                                          className="px-1.5 py-1 text-[11px] font-mono bg-white border border-slate-200 hover:border-blue-400 hover:text-blue-700 rounded text-slate-700"
                                        >
                                          {delta > 0 ? `+${delta}m` : `${delta}m`}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </div>

                                {/* Optional Cutoff / Next Pickup Deadline (Admin) */}
                                {isAdmin && (
                                  <div className="md:col-span-3 space-y-1.5">
                                    <label className="block text-[11px] font-semibold text-slate-700">
                                      Cutoff / Next Pickup Deadline (Optional)
                                    </label>
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="time"
                                        value={editDeadlineHhmm}
                                        onChange={(e) => setEditDeadlineHhmm(e.target.value)}
                                        className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                                      />
                                      {editDeadlineHhmm && (
                                        <button
                                          type="button"
                                          onClick={() => setEditDeadlineHhmm('')}
                                          className="px-2 py-1.5 text-[11px] text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg"
                                        >
                                          Clear
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                )}

                                {/* Dock Bay & Window Action */}
                                <div className={isAdmin ? 'md:col-span-5 space-y-1.5' : 'md:col-span-8 space-y-1.5'}>
                                  <label className="block text-[11px] font-semibold text-slate-700">
                                    Dock Bay Assignment Action
                                  </label>
                                  <select
                                    value={editSlotAction}
                                    onChange={(e) =>
                                      setEditSlotAction(e.target.value as 'keep' | 'move' | 'auto' | 'release')
                                    }
                                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                                  >
                                    <option value="keep">
                                      {assignedSlot
                                        ? `Keep Bay ${assignedSlot.dock_code} (${formatIstTime(assignedSlot.slot_start_ts)}–${formatIstTime(assignedSlot.slot_end_ts)})`
                                        : 'Save timing only (assign dock bay later)'}
                                    </option>
                                    {!isLockedActive && (
                                      <option value="auto">
                                        Auto-book best open {op.shipment.required_dock_type} bay for new time
                                      </option>
                                    )}
                                    {!isLockedActive && openCompatibleSlots.length > 0 && (
                                      <option value="move">
                                        Move to a specific open {op.shipment.required_dock_type} bay &amp; time...
                                      </option>
                                    )}
                                    {!isLockedActive && assignedSlot && (
                                      <option value="release">
                                        Release Bay {assignedSlot.dock_code} back to Open
                                      </option>
                                    )}
                                  </select>
                                </div>
                              </div>

                              {/* Move to Specific Open Slot Dropdown */}
                              {editSlotAction === 'move' && !isLockedActive && (
                                <div className="p-3 bg-white border border-slate-200 rounded-lg space-y-1.5">
                                  <label className="block text-[11px] font-semibold text-slate-700">
                                    Select New Compatible {op.shipment.required_dock_type} Bay &amp; Time Window (IST)
                                  </label>
                                  <select
                                    value={editTargetSlotId}
                                    onChange={(e) => {
                                      const id = e.target.value;
                                      setEditTargetSlotId(id);
                                      const picked = openCompatibleSlots.find((s) => s.slot_id === id);
                                      if (picked) {
                                        setEditTimeHhmm(formatIstTime(picked.slot_start_ts));
                                      }
                                    }}
                                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                                  >
                                    <option value="">Choose open bay &amp; window...</option>
                                    {openCompatibleSlots.map((sl) => (
                                      <option key={sl.slot_id} value={sl.slot_id}>
                                        Bay {sl.dock_code} · {formatIstTime(sl.slot_start_ts)}–{formatIstTime(sl.slot_end_ts)} IST ({sl.dock_type})
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}

                              {/* Custom Bay Start/End Override for Currently Assigned Slot (Admin) */}
                              {isAdmin && editSlotAction === 'keep' && assignedSlot && !isLockedActive && (
                                <div className="p-3 bg-white border border-slate-200 rounded-lg flex flex-wrap items-end justify-between gap-3">
                                  <div className="flex flex-wrap items-end gap-3">
                                    <div>
                                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                        Bay {assignedSlot.dock_code} Start (IST)
                                      </label>
                                      <input
                                        type="time"
                                        value={editCustomStartHhmm}
                                        onChange={(e) => setEditCustomStartHhmm(e.target.value)}
                                        className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                        Bay {assignedSlot.dock_code} End (IST)
                                      </label>
                                      <input
                                        type="time"
                                        value={editCustomEndHhmm}
                                        onChange={(e) => setEditCustomEndHhmm(e.target.value)}
                                        className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                                      />
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const dur = Math.max(
                                          30,
                                          parseIstMinutes(assignedSlot.slot_end_ts) -
                                            parseIstMinutes(assignedSlot.slot_start_ts)
                                        );
                                        setEditCustomStartHhmm(editTimeHhmm);
                                        setEditCustomEndHhmm(shiftHhmm(editTimeHhmm, dur));
                                      }}
                                      className="px-2.5 py-1.5 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg whitespace-nowrap"
                                    >
                                      Sync Bay Window to {editTimeHhmm || '--:--'}
                                    </button>
                                  </div>
                                  <span className="text-[11px] text-slate-500">
                                    Fine-tune exact minutes for Bay {assignedSlot.dock_code} without moving bays
                                  </span>
                                </div>
                              )}

                              <div className="flex items-center justify-end gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => setEditingOpKey(null)}
                                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    busy ||
                                    !editTimeHhmm ||
                                    (editSlotAction === 'move' && !editTargetSlotId)
                                  }
                                  onClick={() => void handleSaveOpTimings(op)}
                                  className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50"
                                >
                                  {busyMode === 'op-time' ? 'Saving Timing...' : 'Save Pickup / Drop-Off Timing'}
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Anti-Congestion Proposal Preview Panel */}
      {plan && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 bg-slate-50">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                To &amp; From Schedule Proposal ({plan.facility_name || plan.facility_id})
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">{plan.objective}</p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setPlan(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Dismiss
              </button>
              {isAdmin && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleApplyPlan()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap disabled:opacity-50"
                >
                  {busyMode === 'apply' ? 'Committing to Firestore...' : 'Commit To & From Schedule'}
                </button>
              )}
            </div>
          </div>

          <div className="p-6 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500">Projected Waiting Saved</span>
                <p className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                  -{plan.wait_saved_min} min
                </p>
              </div>
              <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500">Schedule Adjustments</span>
                <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {plan.schedule_changes} leg(s)
                </p>
              </div>
              <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500">Waves Detected</span>
                <p className="text-xs text-slate-800 mt-1">
                  {plan.congestion_detected.length > 0
                    ? plan.congestion_detected.join(' · ')
                    : 'No overlapping dock waves'}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 px-3">Shipment</th>
                    <th className="py-2.5 px-3">Leg</th>
                    <th className="py-2.5 px-3">Priority</th>
                    <th className="py-2.5 px-3">Previous Window</th>
                    <th className="py-2.5 px-3">Proposed Window</th>
                    <th className="py-2.5 px-3 text-right">Wait Delta</th>
                    <th className="py-2.5 px-3">Decision</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {plan.items.map((item) => (
                    <tr key={`${item.shipment_id}-${item.leg}`}>
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                        {item.shipment_id} <span className="font-sans font-normal text-slate-500">· {item.driver_name}</span>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={item.leg === 'outbound' ? 'text-emerald-700 font-semibold' : 'text-blue-700 font-semibold'}>
                          {item.leg === 'outbound' ? 'FROM (Out)' : 'TO (In)'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono">{item.priority_code}</td>
                      <td className="py-2.5 px-3 font-mono text-slate-600">{item.previous_slot_label}</td>
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">{item.proposed_slot_label}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {item.wait_before_min}m → {item.wait_after_min}m
                      </td>
                      <td className="py-2.5 px-3">
                        {item.locked ? (
                          <span className="inline-flex items-center gap-1 text-slate-700 font-medium">
                            <Lock className="w-3 h-3" /> Fixed
                          </span>
                        ) : item.action === 'reassigned' ? (
                          <span className="text-blue-700 font-semibold">Schedule</span>
                        ) : item.action === 'escalate' ? (
                          <span className="text-red-700 font-semibold">Escalate</span>
                        ) : (
                          <span className="text-slate-500">Unchanged</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Bottom grid: Slot Inspector + Facility Rules & Events */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-blue-700" />
              <h2 className="text-sm font-bold text-slate-900">Selected Slot &amp; Timing Control</h2>
            </div>
            {selectedSlot && (
              <button
                type="button"
                onClick={() => setSelectedSlotId(null)}
                className="text-slate-400 hover:text-slate-700"
                aria-label="Close slot inspector"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {!selectedSlot ? (
            <p className="text-xs text-slate-500 leading-relaxed">
              Click any time cell in the dock schedule grid above to edit its pickup/drop-off start &amp; end
              window, move a booked truck to another bay or time, release a slot, or confirm a new booking.
            </p>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3 pb-4 border-b border-slate-100">
                <div>
                  <span className="text-slate-500">Slot ID</span>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5 break-all">{selectedSlot.slot_id}</p>
                </div>
                <div>
                  <span className="text-slate-500">Window (IST)</span>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5">
                    {selectedSlot.dock_code} · {formatIstTime(selectedSlot.slot_start_ts)}–{formatIstTime(selectedSlot.slot_end_ts)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Dock Class &amp; Status</span>
                  <p className="font-semibold text-slate-900 mt-0.5 capitalize">
                    {selectedSlot.dock_type} · {selectedSlot.slot_status.replace(/_/g, ' ')}
                    {selectedSlot.active_operation_direction
                      ? ` (${selectedSlot.active_operation_direction === 'outbound' ? 'Pickup' : 'Drop-Off'})`
                      : ''}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Optimistic Lock Version</span>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5">v{selectedSlot.version}</p>
                </div>
              </div>

              {selectedSlot.active_shipment_id && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                  <span className="text-[11px] text-slate-500">
                    Active {selectedSlot.active_operation_direction === 'outbound' ? 'Pickup (FROM)' : 'Drop-Off (TO)'} Booking
                  </span>
                  <p className="font-mono font-semibold text-blue-700">
                    {selectedSlot.active_shipment_id}
                    {selectedSlotShipment ? ` · ${selectedSlotShipment.driver_name}` : ''}
                  </p>
                  {selectedSlotShipment && (
                    <p className="text-[11px] text-slate-600">
                      Target ETA: <span className="font-mono font-semibold text-slate-900">{formatIstTime(selectedSlotShipment.latest_eta_ts)} IST</span>
                      {selectedSlotShipment.next_pickup_deadline_ts && (
                        <> · Cutoff <span className="font-mono">{formatIstTime(selectedSlotShipment.next_pickup_deadline_ts)} IST</span></>
                      )}
                    </p>
                  )}
                </div>
              )}

              {selectedSlot.event_note && (
                <p className="text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  {selectedSlot.event_note}
                </p>
              )}

              {/* Direct Slot Start/End Timing Editor (Operations Admin) */}
              {isAdmin &&
                (selectedSlot.slot_status === 'open' ||
                  selectedSlot.slot_status === 'held' ||
                  selectedSlot.slot_status === 'confirmed' ||
                  selectedSlot.slot_status === 'in_progress') && (
                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-blue-700" />
                        Change Slot Window Timing (IST)
                      </span>
                      <div className="flex items-center gap-1">
                        {[45, 60, 90].map((dur) => (
                          <button
                            key={dur}
                            type="button"
                            onClick={() => setSlotEndInput(shiftHhmm(slotStartInput, dur))}
                            className="px-1.5 py-0.5 text-[10px] font-mono bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 rounded"
                          >
                            {dur}m
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Start (IST)</label>
                        <input
                          type="time"
                          value={slotStartInput}
                          onChange={(e) => setSlotStartInput(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">End (IST)</label>
                        <input
                          type="time"
                          value={slotEndInput}
                          onChange={(e) => setSlotEndInput(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900"
                        />
                      </div>
                    </div>

                    {selectedSlot.active_shipment_id && (
                      <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={syncEtaWithSlot}
                          onChange={(e) => setSyncEtaWithSlot(e.target.checked)}
                          className="rounded border-slate-300 text-blue-700"
                        />
                        <span>Update {selectedSlot.active_shipment_id} target pickup/drop-off time to start time</span>
                      </label>
                    )}

                    <button
                      type="button"
                      disabled={busy || !slotStartInput || !slotEndInput}
                      onClick={() => void handleUpdateSlotWindow()}
                      className="w-full px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-50"
                    >
                      {busyMode === 'slot-time' ? 'Updating Window...' : 'Save Slot Window Timing'}
                    </button>
                  </div>
                )}

              {/* Move or Release Assigned Booking */}
              {isAdmin &&
                selectedSlot.slot_status !== 'completed' &&
                selectedSlotShipment && (
                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    <label className="block font-semibold text-slate-900 flex items-center gap-1.5">
                      <ArrowRightLeft className="w-3.5 h-3.5 text-slate-700" />
                      Move {selectedSlotShipment.shipment_id} to an Open {selectedSlot.dock_type} Slot
                    </label>
                    <div className="flex gap-2">
                      <select
                        value={moveTargetSlotId}
                        onChange={(e) => setMoveTargetSlotId(e.target.value)}
                        className="flex-1 px-2.5 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900"
                      >
                        <option value="">Select open {selectedSlot.dock_type} slot...</option>
                        {openMoveSlotsForSelectedSlot.map((sl) => (
                          <option key={sl.slot_id} value={sl.slot_id}>
                            {sl.dock_code} · {formatIstTime(sl.slot_start_ts)}–{formatIstTime(sl.slot_end_ts)} IST
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!moveTargetSlotId || busy}
                        onClick={() => void handleMoveSlotBooking()}
                        className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap disabled:opacity-50"
                      >
                        {busyMode === 'slot-move' ? 'Moving...' : 'Move'}
                      </button>
                    </div>
                    {(selectedSlot.slot_status === 'confirmed' || selectedSlot.slot_status === 'held') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleReleaseSlot()}
                        className="w-full px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg flex items-center justify-center gap-1.5 disabled:opacity-50"
                      >
                        <Unlock className="w-3.5 h-3.5" />
                        <span>
                          {busyMode === 'slot-release'
                            ? 'Releasing Slot...'
                            : `Release ${selectedSlot.dock_code} Slot Back to Open`}
                        </span>
                      </button>
                    )}
                  </div>
                )}

              {selectedSlot.slot_status === 'open' && (
                <div className="pt-3 border-t border-slate-100 space-y-2.5">
                  <label className="block font-semibold text-slate-900">
                    Book Compatible {selectedSlot.dock_type} Pickup or Drop-Off
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={assignShipmentKey}
                      onChange={(e) => setAssignShipmentKey(e.target.value)}
                      className="flex-1 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900"
                    >
                      <option value="">Select compatible shipment...</option>
                      {compatibleShipmentsForSlot.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!assignShipmentKey || busy}
                      onClick={() => void handleManualAssign()}
                      className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap disabled:opacity-50"
                    >
                      Confirm Slot
                    </button>
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={alignBookingEta}
                      onChange={(e) => setAlignBookingEta(e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                    <span>Align pickup/drop-off target time to {formatIstTime(selectedSlot.slot_start_ts)} IST</span>
                  </label>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-sm font-bold text-slate-900">
            Active Facility Rules &amp; Dock Disruptions ({activeFacility?.facility_name || selectedFacilityId})
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-3">
              <p className="font-semibold text-slate-700">Enforced Scheduling Rules</p>
              {facilityRules.map((r) => (
                <div key={r.rule_id} className="pb-3 border-b border-slate-100 last:border-none">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-slate-900">{r.rule_id}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-semibold text-slate-800">{r.title}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className={r.enforcement === 'HARD' ? 'text-red-700 font-semibold' : 'text-amber-700'}>
                      {r.enforcement}
                    </span>
                  </div>
                  <p className="text-slate-600 mt-1 leading-relaxed">{r.rule_summary}</p>
                </div>
              ))}
            </div>

            <div className="space-y-3">
              <p className="font-semibold text-slate-700">Dock Status Events</p>
              {facilityEvents.length === 0 ? (
                <p className="text-slate-500">All bays operating normally at this warehouse.</p>
              ) : (
                facilityEvents.map((ev) => (
                  <div key={ev.event_id} className="pb-3 border-b border-slate-100 last:border-none">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-red-700">{ev.dock_code}</span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="capitalize font-semibold text-slate-900">
                        {ev.event_type.replace(/_/g, ' ')}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="font-mono text-slate-600">
                        {formatIstTime(ev.start_ts)}–{formatIstTime(ev.end_ts)}
                      </span>
                    </div>
                    <p className="text-slate-600 mt-1 leading-relaxed">{ev.note}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
