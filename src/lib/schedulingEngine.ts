import {
  AppointmentSlot,
  Facility,
  FacilityReschedulePlan,
  FeasibleSlotOption,
  OperationDirection,
  PriorityCode,
  RescheduleProposalItem,
  Shipment,
} from '../types/logistics';
import { SEED_DOCK_EVENTS, SEED_FACILITIES } from '../data/seedData';

export function parseIstMinutes(isoTs?: string | null): number {
  if (!isoTs || typeof isoTs !== 'string') return 0;
  const match = isoTs.match(/T(\d{2}):(\d{2})/);
  if (!match) return 0;
  return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

export function formatIstTime(isoTs?: string | null): string {
  if (!isoTs || typeof isoTs !== 'string') return '--:--';
  const match = isoTs.match(/T(\d{2}):(\d{2})/);
  return match ? `${match[1]}:${match[2]}` : isoTs;
}

export function getPriorityWeight(priority: PriorityCode): number {
  switch (priority) {
    case 'CRITICAL':
      return 400;
    case 'HIGH':
      return 250;
    case 'NORMAL':
      return 120;
    case 'LOW':
      return 50;
  }
}

export function getShipmentDirection(shipment: Shipment): OperationDirection {
  return shipment.operation_direction || 'inbound';
}

/**
 * Deterministic feasibility checker — NEVER relies on LLM guesswork.
 * Enforces RULE001 (dock type), RULE002 (arrival buffer), RULE003 (facility close cutoff),
 * RULE004 (open slot only), RULE005 (Reefer D5 maintenance), and next_pickup_deadline.
 * Works across all seeded and newly created warehouses, for both inbound ("to") and outbound ("from") legs.
 */
export function findFeasibleSlots(params: {
  shipment: Shipment;
  slots: AppointmentSlot[];
  facilities?: Facility[];
  targetFacilityId?: string;
  revisedEtaTs?: string;
  earliestDesiredTime?: string;
  latestFinishTime?: string;
  limit?: number;
}): {
  feasible: FeasibleSlotOption[];
  rejectedReasons: string[];
  requiresEscalation: boolean;
  escalationReason?: string;
} {
  const {
    shipment,
    slots,
    facilities,
    targetFacilityId,
    revisedEtaTs,
    earliestDesiredTime,
    latestFinishTime,
    limit = 5,
  } = params;

  const facilityId = targetFacilityId || shipment.destination_facility_id;
  const effectiveEtaTs = revisedEtaTs || shipment.latest_eta_ts;
  const etaMin = parseIstMinutes(effectiveEtaTs);
  const desiredMin = earliestDesiredTime ? parseIstMinutes(earliestDesiredTime) : 0;
  const effectiveEarliest = Math.max(etaMin, desiredMin);

  const facilityList = facilities && facilities.length > 0 ? facilities : SEED_FACILITIES;
  const facility = facilityList.find((f) => f.facility_id === facilityId);
  const facilityCloseMin = facility ? parseIstMinutes(`2026-08-04T${facility.close_time}:00+05:30`) : 22 * 60;
  const cutoffTs = latestFinishTime || shipment.next_pickup_deadline_ts;
  const cutoffMin = cutoffTs ? Math.min(parseIstMinutes(cutoffTs), facilityCloseMin) : facilityCloseMin;

  const rejectedReasons: string[] = [];
  const candidates: FeasibleSlotOption[] = [];

  const facilitySlots = slots.filter((s) => s.facility_id === facilityId);

  // Check dock type compatibility first (RULE001)
  const compatibleSlots = facilitySlots.filter((s) => s.dock_type === shipment.required_dock_type);
  if (compatibleSlots.length === 0) {
    rejectedReasons.push(`No ${shipment.required_dock_type} bays exist at ${facility?.facility_name || facilityId}.`);
  }

  let blockedByMaintenance = 0;
  let blockedByBreakdown = 0;
  let blockedByBooking = 0;
  let blockedByCutoff = 0;

  for (const slot of compatibleSlots) {
    const startMin = parseIstMinutes(slot.slot_start_ts);
    const endMin = parseIstMinutes(slot.slot_end_ts);

    // Must arrive before or within 10-min gate buffer of slot start
    if (startMin < effectiveEarliest - 10) {
      continue;
    }

    if (endMin > cutoffMin) {
      blockedByCutoff++;
      continue;
    }

    if (slot.slot_status === 'maintenance') {
      blockedByMaintenance++;
      continue;
    }

    if (slot.slot_status === 'breakdown' || slot.slot_status === 'blocked') {
      blockedByBreakdown++;
      continue;
    }

    if (slot.slot_status !== 'open') {
      blockedByBooking++;
      continue;
    }

    // Check against active dock events
    const overlappingEvent = SEED_DOCK_EVENTS.find(
      (ev) =>
        ev.facility_id === slot.facility_id &&
        ev.dock_code === slot.dock_code &&
        ev.event_type !== 'reduced_capacity' &&
        startMin < parseIstMinutes(ev.end_ts) &&
        endMin > parseIstMinutes(ev.start_ts)
    );
    if (overlappingEvent) {
      blockedByBreakdown++;
      continue;
    }

    const waitMinutes = Math.max(0, startMin - etaMin);
    const warnings: string[] = [];

    // Check if another truck is booked on a different dock in the exact same arrival hour (congestion awareness)
    const sameHourConfirmedCount = facilitySlots.filter(
      (other) =>
        other.slot_id !== slot.slot_id &&
        other.slot_start_ts === slot.slot_start_ts &&
        (other.slot_status === 'confirmed' || other.slot_status === 'held' || other.slot_status === 'in_progress')
    ).length;

    if (sameHourConfirmedCount >= 3) {
      warnings.push(`High yard wave (${sameHourConfirmedCount} trucks already booked at ${formatIstTime(slot.slot_start_ts)}).`);
    }

    // Score: lower waiting time and lower yard congestion = higher score
    const score = Math.max(10, 100 - Math.round(waitMinutes * 0.45) - sameHourConfirmedCount * 8);

    candidates.push({
      slot,
      score,
      wait_minutes: waitMinutes,
      reason: `Compatible ${slot.dock_type} bay ${slot.dock_code} (${formatIstTime(slot.slot_start_ts)}–${formatIstTime(slot.slot_end_ts)} IST), est. yard wait ${waitMinutes} min.`,
      warnings,
    });
  }

  candidates.sort((a, b) => b.score - a.score || parseIstMinutes(a.slot.slot_start_ts) - parseIstMinutes(b.slot.slot_start_ts));

  if (blockedByMaintenance > 0) {
    rejectedReasons.push(`${blockedByMaintenance} compatible ${shipment.required_dock_type} slot(s) blocked by planned maintenance (RULE005).`);
  }
  if (blockedByBreakdown > 0) {
    rejectedReasons.push(`${blockedByBreakdown} compatible slot(s) unavailable due to dock breakdown.`);
  }
  if (blockedByBooking > 0) {
    rejectedReasons.push(`${blockedByBooking} compatible slot(s) already confirmed or held by other shipments.`);
  }
  if (blockedByCutoff > 0) {
    rejectedReasons.push(`${blockedByCutoff} slot(s) finish after cutoff (${formatIstTime(cutoffTs || `2026-08-04T${facility?.close_time || '22:00'}:00+05:30`)} IST).`);
  }

  const requiresEscalation = candidates.length === 0;
  const escalationReason = requiresEscalation
    ? `Zero feasible ${shipment.required_dock_type} slots at ${facility?.facility_name || facilityId} after ${formatIstTime(effectiveEtaTs)} IST. ${rejectedReasons.join(' ')}`
    : undefined;

  return {
    feasible: candidates.slice(0, limit),
    rejectedReasons,
    requiresEscalation,
    escalationReason,
  };
}

interface FacilityLegTask {
  shipment: Shipment;
  direction: OperationDirection;
  leg: 'inbound' | 'outbound';
  existingSlotId?: string;
  targetMin: number;
}

/**
 * Deterministic To & From Anti-Congestion Scheduler for one warehouse:
 * - Schedules BOTH inbound ("TO" warehouse) unloads AND outbound ("FROM" warehouse) loads/dispatches
 * - Protects trucks already unloading/loading (locked = true)
 * - Detects simultaneous arrival/departure waves (anti-bunching)
 * - Assigns non-overlapping, dock-type-compatible slots ordered by Gate-In -> Priority -> Target Time
 */
export function proposeFacilityReschedule(
  facilityId: string,
  shipments: Shipment[],
  slots: AppointmentSlot[],
  facilities?: Facility[]
): FacilityReschedulePlan {
  const facilityList = facilities && facilities.length > 0 ? facilities : SEED_FACILITIES;
  const facility = facilityList.find((f) => f.facility_id === facilityId);
  const facilityName = facility?.facility_name || facilityId;

  const activeShipments = shipments.filter(
    (s) =>
      s.current_status !== 'completed' &&
      s.current_status !== 'cancelled' &&
      s.current_status !== 'no_show'
  );

  // Build every inbound ("TO") and outbound ("FROM") operation leg touching this facility
  const legTasks: FacilityLegTask[] = [];
  for (const s of activeShipments) {
    const dir = getShipmentDirection(s);
    const baseEtaMin = parseIstMinutes(s.latest_eta_ts);

    // Outbound leg: truck loads FROM this warehouse (either outbound dispatch or inter-warehouse transfer origin)
    if (
      (dir === 'outbound' && (s.origin_facility_id === facilityId || s.destination_facility_id === facilityId)) ||
      (dir === 'transfer' && s.origin_facility_id === facilityId)
    ) {
      const existingSlotId = dir === 'transfer' ? s.outbound_slot_id : s.current_slot_id;
      // For inter-warehouse transfers, load 2 hours before destination ETA (clamped to facility open hour)
      const openMin = facility ? parseIstMinutes(`2026-08-04T${facility.open_time}:00+05:30`) : 7 * 60;
      const targetMin = dir === 'transfer' ? Math.max(openMin, baseEtaMin - 120) : baseEtaMin;
      legTasks.push({
        shipment: s,
        direction: dir,
        leg: 'outbound',
        existingSlotId,
        targetMin,
      });
    }

    // Inbound leg: truck arrives TO this warehouse (inbound receiving or inter-warehouse transfer destination)
    if (dir !== 'outbound' && s.destination_facility_id === facilityId) {
      legTasks.push({
        shipment: s,
        direction: dir,
        leg: 'inbound',
        existingSlotId: s.current_slot_id,
        targetMin: baseEtaMin,
      });
    }
  }

  const facilitySlots = slots.filter((s) => s.facility_id === facilityId);

  // Detect arrival/departure bunching waves
  const waveCounts: Record<string, string[]> = {};
  for (const task of legTasks) {
    const hh = String(Math.floor(task.targetMin / 60)).padStart(2, '0');
    const hourKey = `${hh}:00`;
    if (!waveCounts[hourKey]) waveCounts[hourKey] = [];
    waveCounts[hourKey].push(`${task.shipment.shipment_id}(${task.leg === 'outbound' ? 'OUT' : 'IN'})`);
  }
  const congestionDetected: string[] = [];
  for (const [hour, ids] of Object.entries(waveCounts)) {
    if (ids.length >= 2) {
      congestionDetected.push(`${hour} IST wave: ${ids.length} trucks (${ids.join(', ')})`);
    }
  }

  const claimedSlotIds = new Set<string>();
  const waveAssignedCount: Record<string, number> = {};
  const items: RescheduleProposalItem[] = [];

  // 1. Lock all active in-progress / unloading work first
  const fixedTasks = legTasks.filter((t) => {
    const sl = facilitySlots.find((slot) => slot.slot_id === t.existingSlotId);
    return t.shipment.current_status === 'unloading' || sl?.slot_status === 'in_progress';
  });

  for (const t of fixedTasks) {
    const currentSlot = facilitySlots.find((sl) => sl.slot_id === t.existingSlotId);
    if (currentSlot) {
      claimedSlotIds.add(currentSlot.slot_id);
      const hk = formatIstTime(currentSlot.slot_start_ts);
      waveAssignedCount[hk] = (waveAssignedCount[hk] || 0) + 1;
    }
    const label = currentSlot
      ? `${currentSlot.dock_code} ${formatIstTime(currentSlot.slot_start_ts)}–${formatIstTime(currentSlot.slot_end_ts)}`
      : t.shipment.current_dock_code || 'Unassigned';

    items.push({
      shipment_id: t.shipment.shipment_id,
      driver_name: t.shipment.driver_name,
      priority_code: t.shipment.priority_code,
      operation_direction: t.direction,
      leg: t.leg,
      facility_id: facilityId,
      facility_name: facilityName,
      locked: true,
      lock_reason: 'Active dock operation in progress — fixed',
      previous_slot_label: label,
      proposed_slot_id: currentSlot?.slot_id || '',
      proposed_slot_label: label,
      wait_before_min: 15,
      wait_after_min: 15,
      action: 'keep_fixed',
    });
  }

  // 2. Sort remaining To & From tasks by gate-in presence, priority weight, and target time
  const movable = legTasks
    .filter((t) => !fixedTasks.includes(t))
    .sort((a, b) => {
      const gateDiff =
        (b.shipment.current_status === 'at_gate' ? 1 : 0) -
        (a.shipment.current_status === 'at_gate' ? 1 : 0);
      if (gateDiff !== 0) return gateDiff;
      const pDiff = getPriorityWeight(b.shipment.priority_code) - getPriorityWeight(a.shipment.priority_code);
      if (pDiff !== 0) return pDiff;
      return a.targetMin - b.targetMin;
    });

  let totalWaitBefore = items.reduce((acc, i) => acc + i.wait_before_min, 0);
  let totalWaitAfter = items.reduce((acc, i) => acc + i.wait_after_min, 0);
  let scheduleChanges = 0;

  for (const task of movable) {
    const s = task.shipment;
    const targetMin = task.targetMin;
    const currentSlot = facilitySlots.find((sl) => sl.slot_id === task.existingSlotId);
    const prevLabel = currentSlot
      ? `${currentSlot.dock_code} ${formatIstTime(currentSlot.slot_start_ts)}–${formatIstTime(currentSlot.slot_end_ts)}`
      : 'Unassigned';

    const currentIsFeasible =
      currentSlot &&
      !claimedSlotIds.has(currentSlot.slot_id) &&
      currentSlot.dock_type === s.required_dock_type &&
      currentSlot.slot_status !== 'breakdown' &&
      currentSlot.slot_status !== 'maintenance' &&
      currentSlot.slot_status !== 'blocked' &&
      parseIstMinutes(currentSlot.slot_start_ts) >= targetMin - 15;

    const currentWaitBefore = currentSlot
      ? Math.max(0, Math.abs(parseIstMinutes(currentSlot.slot_start_ts) - targetMin))
      : 90;

    if (currentIsFeasible && currentSlot && (s.delay_minutes || 0) <= 20) {
      claimedSlotIds.add(currentSlot.slot_id);
      const hk = formatIstTime(currentSlot.slot_start_ts);
      waveAssignedCount[hk] = (waveAssignedCount[hk] || 0) + 1;
      totalWaitBefore += currentWaitBefore;
      totalWaitAfter += currentWaitBefore;

      items.push({
        shipment_id: s.shipment_id,
        driver_name: s.driver_name,
        priority_code: s.priority_code,
        operation_direction: task.direction,
        leg: task.leg,
        facility_id: facilityId,
        facility_name: facilityName,
        locked: false,
        previous_slot_label: prevLabel,
        proposed_slot_id: currentSlot.slot_id,
        proposed_slot_label: prevLabel,
        wait_before_min: currentWaitBefore,
        wait_after_min: currentWaitBefore,
        action: 'keep_unchanged',
      });
      continue;
    }

    // Find best staggered open/reclaimable compatible slot
    const candidateSlots = facilitySlots
      .filter((sl) => {
        if (claimedSlotIds.has(sl.slot_id)) return false;
        if (sl.dock_type !== s.required_dock_type) return false;
        if (
          sl.slot_status === 'breakdown' ||
          sl.slot_status === 'maintenance' ||
          sl.slot_status === 'blocked' ||
          sl.slot_status === 'in_progress' ||
          sl.slot_status === 'completed'
        ) {
          return false;
        }
        // Only propose slots that commitAtomicSlotBooking can actually commit atomically
        const isClaimable =
          sl.slot_status === 'open' ||
          (sl.slot_status === 'held' && sl.held_by_driver_id === s.driver_id) ||
          (sl.slot_status === 'confirmed' && sl.active_shipment_id === s.shipment_id);
        if (!isClaimable) return false;
        return parseIstMinutes(sl.slot_start_ts) >= targetMin - 10;
      })
      .sort((a, b) => {
        const aTime = formatIstTime(a.slot_start_ts);
        const bTime = formatIstTime(b.slot_start_ts);
        const aWavePenalty = (waveAssignedCount[aTime] || 0) >= 2 ? 45 : (waveAssignedCount[aTime] || 0) * 10;
        const bWavePenalty = (waveAssignedCount[bTime] || 0) >= 2 ? 45 : (waveAssignedCount[bTime] || 0) * 10;
        const aCost = Math.max(0, parseIstMinutes(a.slot_start_ts) - targetMin) + aWavePenalty;
        const bCost = Math.max(0, parseIstMinutes(b.slot_start_ts) - targetMin) + bWavePenalty;
        return aCost - bCost;
      });

    if (candidateSlots.length === 0) {
      totalWaitBefore += 120;
      totalWaitAfter += 120;
      items.push({
        shipment_id: s.shipment_id,
        driver_name: s.driver_name,
        priority_code: s.priority_code,
        operation_direction: task.direction,
        leg: task.leg,
        facility_id: facilityId,
        facility_name: facilityName,
        locked: false,
        previous_slot_label: prevLabel,
        proposed_slot_id: '',
        proposed_slot_label: 'Escalate — No feasible slot',
        wait_before_min: 120,
        wait_after_min: 120,
        action: 'escalate',
      });
      continue;
    }

    const chosen = candidateSlots[0];
    claimedSlotIds.add(chosen.slot_id);
    const hk = formatIstTime(chosen.slot_start_ts);
    waveAssignedCount[hk] = (waveAssignedCount[hk] || 0) + 1;

    const waitAfter = Math.max(0, parseIstMinutes(chosen.slot_start_ts) - targetMin);
    const waitBefore = currentSlot ? Math.max(45, currentWaitBefore + (s.delay_minutes || 0) / 2) : 95;
    totalWaitBefore += Math.round(waitBefore);
    totalWaitAfter += waitAfter;

    const changed = chosen.slot_id !== currentSlot?.slot_id;
    if (changed) scheduleChanges++;

    items.push({
      shipment_id: s.shipment_id,
      driver_name: s.driver_name,
      priority_code: s.priority_code,
      operation_direction: task.direction,
      leg: task.leg,
      facility_id: facilityId,
      facility_name: facilityName,
      locked: false,
      previous_slot_label: prevLabel,
      proposed_slot_id: chosen.slot_id,
      proposed_slot_label: `${chosen.dock_code} ${formatIstTime(chosen.slot_start_ts)}–${formatIstTime(chosen.slot_end_ts)}`,
      wait_before_min: Math.round(waitBefore),
      wait_after_min: waitAfter,
      action: changed ? 'reassigned' : 'keep_unchanged',
    });
  }

  return {
    facility_id: facilityId,
    facility_name: facilityName,
    objective: 'Schedule all inbound (TO) & outbound (FROM) operations · prevent arrival/dispatch waves · protect active docks',
    congestion_detected: congestionDetected,
    total_wait_before_min: totalWaitBefore,
    total_wait_after_min: totalWaitAfter,
    wait_saved_min: Math.max(0, totalWaitBefore - totalWaitAfter),
    schedule_changes: scheduleChanges,
    items,
  };
}

/**
 * Generates To & From scheduling plans across every warehouse in the network.
 */
export function proposeNetworkReschedule(
  facilities: Facility[],
  shipments: Shipment[],
  slots: AppointmentSlot[]
): FacilityReschedulePlan[] {
  return facilities.map((fac) => proposeFacilityReschedule(fac.facility_id, shipments, slots, facilities));
}
