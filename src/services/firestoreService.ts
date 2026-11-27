import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, handleFirestoreError, OperationType, storage } from '../firebase';
import {
  buildSeedAppointments,
  buildSeedEscalations,
  buildSeedNotifications,
  buildSeedRatings,
  buildSeedSlots,
  HYDERABAD_EXPANSION_SHIPMENTS,
  SEED_DOCKS,
  SEED_DRIVERS,
  SEED_FACILITIES,
  SEED_SHIPMENTS,
  SEED_VEHICLES,
  ts,
} from '../data/seedData';
import {
  findFeasibleSlots,
  formatIstTime,
  getShipmentDirection,
  parseIstMinutes,
  proposeFacilityReschedule,
  proposeNetworkReschedule,
} from '../lib/schedulingEngine';
import {
  AppointmentSlot,
  Dock,
  DockType,
  EscalationReason,
  Facility,
  FacilityReschedulePlan,
  NotificationAudience,
  NotificationCategory,
  OneClickScheduleSummary,
  OperationDirection,
  PriorityCode,
  Shipment,
  ShipmentStatus,
} from '../types/logistics';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'sreedhar.badhe@gmail.com';

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null) {
      out[k] = v;
    }
  }
  return out;
}

export function triggerBrowserPushNotification(title: string, body: string) {
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, { body });
    } catch {
      // Ignore iframe notification restrictions silently
    }
  }
}

export async function ensureUserProfile(user: User): Promise<{ isAdmin: boolean; role: 'coordinator' | 'driver' }> {
  const isBootstrapped = user.email === BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified;
  let isAdmin = isBootstrapped;

  if (!isAdmin) {
    try {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      isAdmin = adminSnap.exists();
    } catch {
      isAdmin = false;
    }
  }

  const role: 'coordinator' | 'driver' = isAdmin ? 'coordinator' : 'driver';
  const userRef = doc(db, 'users', user.uid);

  try {
    const existingSnap = await getDoc(userRef);
    if (!existingSnap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName: (user.displayName || user.email || 'SetuHaul Operator').slice(0, 100),
        role,
        driverId: isAdmin ? 'DRV004' : 'DRV004',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }

  const privateRef = doc(db, 'users', user.uid, 'private', 'info');
  try {
    const privSnap = await getDoc(privateRef);
    if (!privSnap.exists()) {
      await setDoc(privateRef, {
        uid: user.uid,
        email: (user.email || 'operator@setuhaul.in').slice(0, 160),
        phone: '+91-98290-00000',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/private/info`);
  }

  if (isBootstrapped) {
    try {
      const adminRef = doc(db, 'admins', user.uid);
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          uid: user.uid,
          email: user.email || BOOTSTRAPPED_ADMIN_EMAIL,
          displayName: (user.displayName || 'Operations Admin').slice(0, 100),
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${user.uid}`);
    }
  }

  return { isAdmin, role };
}

/**
 * Seeds all SetuHaul operational tables into Firestore if empty (or when admin resets snapshot).
 */
export async function seedOperationalDatabase(adminUid: string, forceReset = false): Promise<boolean> {
  try {
    if (!forceReset) {
      const [existingFacilities, existingSlots] = await Promise.all([
        getDocs(query(collection(db, 'facilities'), limit(1))),
        getDocs(query(collection(db, 'appointment_slots'), limit(1))),
      ]);
      if (!existingFacilities.empty && !existingSlots.empty) {
        return false;
      }
    }

    const slots = buildSeedSlots();
    const appointments = buildSeedAppointments(slots);
    const escalations = buildSeedEscalations(adminUid);
    const notifications = buildSeedNotifications(adminUid);
    const ratings = buildSeedRatings(adminUid);

    const stage1Commits: Array<{ path: string; id: string; data: Record<string, unknown> }> = [];
    const stage2Commits: Array<{ path: string; id: string; data: Record<string, unknown> }> = [];

    for (const f of SEED_FACILITIES) {
      stage1Commits.push({
        path: 'facilities',
        id: f.facility_id,
        data: { ...f, updatedAt: serverTimestamp() },
      });
    }

    for (const d of SEED_DOCKS) {
      stage1Commits.push({
        path: 'docks',
        id: d.dock_id,
        data: { ...d, updatedAt: serverTimestamp() },
      });
    }

    for (const sl of slots) {
      stage1Commits.push({
        path: 'appointment_slots',
        id: sl.slot_id,
        data: { ...stripUndefined(sl as unknown as Record<string, unknown>), updatedAt: serverTimestamp() },
      });
    }

    for (const shp of SEED_SHIPMENTS) {
      stage1Commits.push({
        path: 'shipments',
        id: shp.shipment_id,
        data: {
          ...stripUndefined(shp as unknown as Record<string, unknown>),
          driver_uid: adminUid,
          updatedAt: serverTimestamp(),
        },
      });
    }

    for (const apt of appointments) {
      stage2Commits.push({
        path: 'appointments',
        id: apt.appointment_id,
        data: {
          ...stripUndefined(apt as unknown as Record<string, unknown>),
          booked_by_uid: adminUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    for (const esc of escalations) {
      stage2Commits.push({
        path: 'escalations',
        id: esc.escalation_id,
        data: {
          ...stripUndefined(esc as unknown as Record<string, unknown>),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    for (const ntf of notifications) {
      stage2Commits.push({
        path: 'notifications',
        id: ntf.notification_id,
        data: {
          ...stripUndefined(ntf as unknown as Record<string, unknown>),
          createdAt: serverTimestamp(),
        },
      });
    }

    for (const rat of ratings) {
      stage2Commits.push({
        path: 'driver_ratings',
        id: rat.rating_id,
        data: {
          ...stripUndefined(rat as unknown as Record<string, unknown>),
          createdAt: serverTimestamp(),
        },
      });
    }

    const commitInChunks = async (
      items: Array<{ path: string; id: string; data: Record<string, unknown> }>
    ) => {
      for (let i = 0; i < items.length; i += 400) {
        const batch = writeBatch(db);
        for (const item of items.slice(i, i + 400)) {
          batch.set(doc(db, item.path, item.id), item.data);
        }
        await batch.commit();
      }
    };

    // Stage 1: Commit independent parent records first (facilities, docks, appointment_slots, shipments)
    await commitInChunks(stage1Commits);

    // Delete existing seeded child documents first so fresh creates always satisfy immutable createdAt rules
    for (let i = 0; i < stage2Commits.length; i += 400) {
      const deleteBatch = writeBatch(db);
      for (const item of stage2Commits.slice(i, i + 400)) {
        deleteBatch.delete(doc(db, item.path, item.id));
      }
      await deleteBatch.commit();
    }

    // Stage 2: Commit dependent child records (appointments, escalations, notifications, driver_ratings)
    await commitInChunks(stage2Commits);

    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'seedOperationalDatabase');
  }
}

/**
 * Idempotently adds the 8 Hyderabad-origin expansion shipments (SHP1022–SHP1029)
 * into an already-seeded Firestore database. If a Hyderabad warehouse exists in Firestore,
 * binds outbound and transfer legs directly to that Hyderabad facility.
 */
export async function ensureHyderabadShipmentsSeeded(adminUid: string): Promise<number> {
  try {
    const markerSnap = await getDoc(doc(db, 'shipments', 'SHP1022'));
    if (markerSnap.exists()) {
      return 0;
    }

    const facSnap = await getDocs(collection(db, 'facilities'));
    const liveFacilities = facSnap.docs.map((d) => d.data() as Facility);
    const hydFac = liveFacilities.find(
      (f) =>
        f.city.toLowerCase().includes('hyderabad') ||
        f.facility_name.toLowerCase().includes('hyderabad')
    );

    const batch = writeBatch(db);
    for (const baseShp of HYDERABAD_EXPANSION_SHIPMENTS) {
      const payload: Record<string, unknown> = {
        ...stripUndefined(baseShp as unknown as Record<string, unknown>),
        driver_uid: adminUid,
        updatedAt: serverTimestamp(),
      };

      if (hydFac) {
        if (baseShp.destination_city) {
          // Pure outbound shipment leaving the Hyderabad warehouse for a customer city
          payload.operation_direction = 'outbound';
          payload.origin_facility_id = hydFac.facility_id;
          payload.destination_facility_id = hydFac.facility_id;
        } else {
          // Inter-warehouse transfer leaving the Hyderabad warehouse to Jaipur/Manesar
          payload.operation_direction = 'transfer';
          payload.origin_facility_id = hydFac.facility_id;
        }
      }

      batch.set(doc(db, 'shipments', baseShp.shipment_id), payload);
    }

    await batch.commit();

    await dispatchPushNotification({
      audience: 'warehouse',
      recipient_id: adminUid,
      category: 'new_assignment',
      title: 'Hyderabad Corridor Expanded (+8 Shipments)',
      message: hydFac
        ? `Added 8 new Standard, Reefer, and Heavy shipments departing ${hydFac.facility_name} (4 regional outbound + 4 inter-warehouse transfers). Ready for 1-click scheduling.`
        : 'Added 8 new Standard, Reefer, and Heavy shipments originating from Hyderabad, TS to Jaipur DC and Manesar Hub. Ready for 1-click scheduling.',
      created_by_uid: adminUid,
    });

    return HYDERABAD_EXPANSION_SHIPMENTS.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'ensureHyderabadShipmentsSeeded');
  }
}

export async function dispatchPushNotification(params: {
  audience: NotificationAudience;
  recipient_id: string;
  shipment_id?: string;
  category: NotificationCategory;
  title: string;
  message: string;
  created_by_uid: string;
}): Promise<void> {
  const id = `NTF_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  try {
    await setDoc(doc(db, 'notifications', id), {
      notification_id: id,
      audience: params.audience,
      recipient_id: params.recipient_id.slice(0, 128),
      ...(params.shipment_id ? { shipment_id: params.shipment_id.slice(0, 32) } : {}),
      category: params.category,
      title: params.title.slice(0, 140),
      message: params.message.slice(0, 600),
      is_read: false,
      created_by_uid: params.created_by_uid,
      createdAt: serverTimestamp(),
    });
    triggerBrowserPushNotification(params.title, params.message);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `notifications/${id}`);
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { is_read: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

/**
 * Atomic "Many drivers, one slot" Firestore Transaction.
 * Guarantees at most ONE confirmed appointment per slot and ONE current appointment per shipment.
 */
export async function commitAtomicSlotBooking(params: {
  slotId: string;
  shipmentId: string;
  driverId: string;
  uid: string;
  mode: 'hold' | 'confirm';
  leg?: 'inbound' | 'outbound';
  operationDirection?: OperationDirection;
  newEtaTs?: string;
  etaSource?: 'driver_declaration' | 'ops_override';
  delayMinutes?: number;
  silentNotification?: boolean;
}): Promise<{
  success: boolean;
  appointmentId?: string;
  slotCode?: string;
  slotWindow?: string;
  newVersion?: number;
  conflictReason?: string;
}> {
  const {
    slotId,
    shipmentId,
    driverId,
    uid,
    mode,
    leg,
    operationDirection,
    newEtaTs,
    etaSource = 'driver_declaration',
    delayMinutes,
    silentNotification,
  } = params;
  const appointmentId = `APT_${shipmentId}_${Date.now().toString().slice(-5)}_${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

  try {
    const result = await runTransaction(db, async (transaction) => {
      const slotRef = doc(db, 'appointment_slots', slotId);
      const shipmentRef = doc(db, 'shipments', shipmentId);

      const [slotSnap, shpSnap] = await Promise.all([
        transaction.get(slotRef),
        transaction.get(shipmentRef),
      ]);

      if (!slotSnap.exists()) {
        return { success: false, conflictReason: `Slot ${slotId} does not exist.` };
      }
      if (!shpSnap.exists()) {
        return { success: false, conflictReason: `Shipment ${shipmentId} not found.` };
      }

      const slotData = slotSnap.data() as AppointmentSlot;
      const shpData = shpSnap.data() as Shipment;
      const resolvedDir: OperationDirection = operationDirection || getShipmentDirection(shpData);
      const isTransferOutboundLeg = resolvedDir === 'transfer' && leg === 'outbound';
      const slotDirTag: OperationDirection =
        leg === 'outbound' ? 'outbound' : leg === 'inbound' ? 'inbound' : resolvedDir;

      // Enforce RULE001 dock compatibility inside transaction
      if (slotData.dock_type !== shpData.required_dock_type) {
        return {
          success: false,
          conflictReason: `Dock compatibility violation (RULE001): ${shipmentId} requires ${shpData.required_dock_type}, but ${slotData.dock_code} is ${slotData.dock_type}.`,
        };
      }

      // Enforce single-booking invariant
      const canClaim =
        slotData.slot_status === 'open' ||
        (mode === 'confirm' && slotData.slot_status === 'held' && slotData.held_by_driver_id === driverId);

      if (!canClaim) {
        return {
          success: false,
          conflictReason: `Slot ${slotData.dock_code} ${formatIstTime(slotData.slot_start_ts)} is no longer open (current state: ${slotData.slot_status}${slotData.active_shipment_id ? ` by ${slotData.active_shipment_id}` : ''}).`,
        };
      }

      // Release previous slot for this leg if moving from another open/confirmed slot
      const prevSlotIdForLeg = isTransferOutboundLeg ? shpData.outbound_slot_id : shpData.current_slot_id;
      let prevSlotRef = null;
      let prevSlotData: AppointmentSlot | null = null;
      if (prevSlotIdForLeg && prevSlotIdForLeg !== slotId) {
        prevSlotRef = doc(db, 'appointment_slots', prevSlotIdForLeg);
        const prevSnap = await transaction.get(prevSlotRef);
        if (prevSnap.exists()) {
          prevSlotData = prevSnap.data() as AppointmentSlot;
        }
      }

      const nextVersion = (slotData.version || 1) + 1;

      if (mode === 'hold') {
        transaction.update(slotRef, {
          slot_status: 'held',
          held_by_driver_id: driverId,
          hold_expires_ts: new Date(Date.now() + 8 * 60 * 1000).toISOString(),
          active_shipment_id: shipmentId,
          active_operation_direction: slotDirTag,
          version: nextVersion,
          updatedAt: serverTimestamp(),
        });

        return {
          success: true,
          slotCode: slotData.dock_code,
          slotWindow: `${formatIstTime(slotData.slot_start_ts)}–${formatIstTime(slotData.slot_end_ts)}`,
          newVersion: nextVersion,
        };
      }

      // Confirm mode: atomically update slot, create appointment, update shipment, and release old slot
      transaction.update(slotRef, {
        slot_status: 'confirmed',
        active_appointment_id: appointmentId,
        active_shipment_id: shipmentId,
        active_operation_direction: slotDirTag,
        held_by_driver_id: driverId,
        hold_expires_ts: '',
        version: nextVersion,
        updatedAt: serverTimestamp(),
      });

      if (prevSlotRef && prevSlotData && prevSlotData.active_shipment_id === shipmentId && prevSlotData.slot_status !== 'in_progress') {
        transaction.update(prevSlotRef, {
          slot_status: 'open',
          active_appointment_id: '',
          active_shipment_id: '',
          active_operation_direction: '',
          held_by_driver_id: '',
          hold_expires_ts: '',
          history_shipment_id: shipmentId,
          version: (prevSlotData.version || 1) + 1,
          updatedAt: serverTimestamp(),
        });
      }

      const prevAptId = isTransferOutboundLeg ? shpData.outbound_appointment_id : shpData.current_appointment_id;
      const aptRef = doc(db, 'appointments', appointmentId);
      transaction.set(aptRef, {
        appointment_id: appointmentId,
        shipment_id: shipmentId,
        slot_id: slotId,
        facility_id: slotData.facility_id,
        dock_code: slotData.dock_code,
        slot_start_ts: slotData.slot_start_ts,
        slot_end_ts: slotData.slot_end_ts,
        ...(prevAptId ? { replaced_appointment_id: prevAptId } : {}),
        appointment_status: 'confirmed',
        is_current: true,
        booked_by_uid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (isTransferOutboundLeg) {
        transaction.update(shipmentRef, {
          outbound_appointment_id: appointmentId,
          outbound_slot_id: slotId,
          outbound_dock_code: slotData.dock_code,
          current_status: shpData.current_status === 'escalated' ? 'in_transit' : shpData.current_status,
          ...(newEtaTs ? { latest_eta_ts: newEtaTs, eta_source: etaSource } : {}),
          ...(delayMinutes !== undefined ? { delay_minutes: delayMinutes } : {}),
          updatedAt: serverTimestamp(),
        });
      } else {
        transaction.update(shipmentRef, {
          current_appointment_id: appointmentId,
          current_slot_id: slotId,
          current_dock_code: slotData.dock_code,
          current_status: shpData.current_status === 'escalated' ? 'in_transit' : shpData.current_status,
          ...(newEtaTs ? { latest_eta_ts: newEtaTs, eta_source: etaSource } : {}),
          ...(delayMinutes !== undefined ? { delay_minutes: delayMinutes } : {}),
          updatedAt: serverTimestamp(),
        });
      }

      return {
        success: true,
        appointmentId,
        slotCode: slotData.dock_code,
        slotWindow: `${formatIstTime(slotData.slot_start_ts)}–${formatIstTime(slotData.slot_end_ts)}`,
        newVersion: nextVersion,
      };
    });

    if (result.success && mode === 'confirm' && !silentNotification) {
      await dispatchPushNotification({
        audience: 'driver',
        recipient_id: uid,
        shipment_id: shipmentId,
        category: 'schedule_change',
        title: `Dock Confirmed — ${result.slotCode} (${result.slotWindow} IST)`,
        message: `Booking ${result.appointmentId} locked atomically for ${shipmentId} on Bay ${result.slotCode}.`,
        created_by_uid: uid,
      });

      if (delayMinutes && delayMinutes >= 30) {
        await dispatchPushNotification({
          audience: 'customer',
          recipient_id: uid,
          shipment_id: shipmentId,
          category: 'delay_alert',
          title: `Revised Delivery Window — ${shipmentId}`,
          message: `Due to a ${delayMinutes}-minute transit delay, ${shipmentId} has been rescheduled to Bay ${result.slotCode} (${result.slotWindow} IST).`,
          created_by_uid: uid,
        });
      }
    }

    return result;
  } catch (err) {
    // Firestore contention errors during simultaneous transactions are expected under 10-way stress tests
    const errCode = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    if (
      errCode === 'aborted' ||
      errCode === 'failed-precondition' ||
      msg.includes('aborted') ||
      msg.includes('contention') ||
      msg.includes('failed all retries') ||
      msg.includes('failed_precondition') ||
      msg.includes('failed-precondition') ||
      msg.includes('exclusive lock')
    ) {
      return {
        success: false,
        conflictReason: 'Concurrent Firestore transaction contention — slot already claimed by another driver.',
      };
    }
    handleFirestoreError(err, OperationType.WRITE, `appointment_slots/${slotId}`);
  }
}

/**
 * Atomically moves an existing booked/held slot directly into a compatible Open slot
 * in a single Firestore transaction (frees source slot, books target slot, updates appointment & shipment).
 */
export async function moveSlotToOpenSlot(params: {
  sourceSlotId: string;
  targetSlotId: string;
  uid: string;
  allowActiveOverride?: boolean;
}): Promise<{
  success: boolean;
  message: string;
  shipmentId?: string;
  targetSlotId?: string;
}> {
  const { sourceSlotId, targetSlotId, uid, allowActiveOverride = false } = params;

  if (!sourceSlotId || !targetSlotId || sourceSlotId === targetSlotId) {
    return { success: false, message: 'Choose a different Open slot to move this booking.' };
  }

  try {
    const outcome = await runTransaction(db, async (transaction) => {
      const sourceRef = doc(db, 'appointment_slots', sourceSlotId);
      const targetRef = doc(db, 'appointment_slots', targetSlotId);

      const [sourceSnap, targetSnap] = await Promise.all([
        transaction.get(sourceRef),
        transaction.get(targetRef),
      ]);

      if (!sourceSnap.exists()) {
        return { success: false, message: `Source slot ${sourceSlotId} not found.` };
      }
      if (!targetSnap.exists()) {
        return { success: false, message: `Target slot ${targetSlotId} not found.` };
      }

      const sourceData = sourceSnap.data() as AppointmentSlot;
      const targetData = targetSnap.data() as AppointmentSlot;

      if (!sourceData.active_shipment_id) {
        return { success: false, message: `Slot ${sourceData.dock_code} has no active booking to move.` };
      }

      if (sourceData.slot_status === 'completed') {
        return { success: false, message: `Slot ${sourceData.dock_code} is already completed and cannot be moved.` };
      }

      if (sourceData.slot_status === 'in_progress' && !allowActiveOverride) {
        return {
          success: false,
          message: `${sourceData.active_shipment_id} on ${sourceData.dock_code} is actively unloading — confirm override to move it.`,
        };
      }

      if (targetData.slot_status !== 'open') {
        return {
          success: false,
          message: `Target slot ${targetData.dock_code} (${formatIstTime(targetData.slot_start_ts)}) is not Open (currently ${targetData.slot_status.replace(/_/g, ' ')}).`,
        };
      }

      const shipmentId = sourceData.active_shipment_id;
      const shpRef = doc(db, 'shipments', shipmentId);
      const oldAptRef = sourceData.active_appointment_id
        ? doc(db, 'appointments', sourceData.active_appointment_id)
        : null;

      const [shpSnap, oldAptSnap] = await Promise.all([
        transaction.get(shpRef),
        oldAptRef ? transaction.get(oldAptRef) : Promise.resolve(null),
      ]);

      if (!shpSnap.exists()) {
        return { success: false, message: `Shipment ${shipmentId} not found.` };
      }

      const shpData = shpSnap.data() as Shipment;

      // Enforce RULE001 dock class compatibility
      if (targetData.dock_type !== shpData.required_dock_type) {
        return {
          success: false,
          message: `Dock compatibility rule (RULE001): ${shipmentId} requires a ${shpData.required_dock_type} bay, but ${targetData.dock_code} is ${targetData.dock_type}.`,
        };
      }

      const newAppointmentId = `APT_${shipmentId}_${Date.now().toString().slice(-5)}_${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      const dir = getShipmentDirection(shpData);
      const isTransferOutbound =
        shpData.outbound_slot_id === sourceSlotId ||
        (dir === 'transfer' && sourceData.active_operation_direction === 'outbound');
      const slotDirTag: OperationDirection =
        sourceData.active_operation_direction === 'outbound'
          ? 'outbound'
          : sourceData.active_operation_direction === 'inbound'
          ? 'inbound'
          : dir;

      const newStatusOnTarget = sourceData.slot_status === 'in_progress' ? 'in_progress' : 'confirmed';
      const nextSourceVersion = (sourceData.version || 1) + 1;
      const nextTargetVersion = (targetData.version || 1) + 1;

      // 1. Free the source slot back to Open
      transaction.update(sourceRef, {
        slot_status: 'open',
        active_appointment_id: '',
        active_shipment_id: '',
        active_operation_direction: '',
        held_by_driver_id: '',
        hold_expires_ts: '',
        history_shipment_id: shipmentId,
        version: nextSourceVersion,
        updatedAt: serverTimestamp(),
      });

      // 2. Book the target Open slot
      transaction.update(targetRef, {
        slot_status: newStatusOnTarget,
        active_appointment_id: newAppointmentId,
        active_shipment_id: shipmentId,
        active_operation_direction: slotDirTag,
        held_by_driver_id: shpData.driver_id,
        hold_expires_ts: '',
        version: nextTargetVersion,
        updatedAt: serverTimestamp(),
      });

      // 3. Supersede old appointment record if present
      if (oldAptRef && oldAptSnap?.exists()) {
        transaction.update(oldAptRef, {
          appointment_status: 'cancelled',
          is_current: false,
          updatedAt: serverTimestamp(),
        });
      }

      // 4. Create new appointment audit record
      transaction.set(doc(db, 'appointments', newAppointmentId), {
        appointment_id: newAppointmentId,
        shipment_id: shipmentId,
        slot_id: targetSlotId,
        facility_id: targetData.facility_id,
        dock_code: targetData.dock_code,
        slot_start_ts: targetData.slot_start_ts,
        slot_end_ts: targetData.slot_end_ts,
        ...(sourceData.active_appointment_id ? { replaced_appointment_id: sourceData.active_appointment_id } : {}),
        appointment_status: newStatusOnTarget,
        is_current: true,
        booked_by_uid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 5. Sync shipment dock & target time
      const delayMinutes = Math.max(
        0,
        parseIstMinutes(targetData.slot_start_ts) - parseIstMinutes(shpData.original_eta_ts)
      );
      const nextShipmentStatus = shpData.current_status === 'escalated' ? 'in_transit' : shpData.current_status;

      if (isTransferOutbound) {
        transaction.update(shpRef, {
          outbound_appointment_id: newAppointmentId,
          outbound_slot_id: targetSlotId,
          outbound_dock_code: targetData.dock_code,
          latest_eta_ts: targetData.slot_start_ts,
          eta_source: 'ops_override',
          eta_confidence: 'HIGH',
          delay_minutes: delayMinutes,
          current_status: nextShipmentStatus,
          updatedAt: serverTimestamp(),
        });
      } else {
        transaction.update(shpRef, {
          current_appointment_id: newAppointmentId,
          current_slot_id: targetSlotId,
          current_dock_code: targetData.dock_code,
          latest_eta_ts: targetData.slot_start_ts,
          eta_source: 'ops_override',
          eta_confidence: 'HIGH',
          delay_minutes: delayMinutes,
          current_status: nextShipmentStatus,
          updatedAt: serverTimestamp(),
        });
      }

      return {
        success: true,
        shipmentId,
        targetSlotId,
        fromLabel: `${sourceData.dock_code} ${formatIstTime(sourceData.slot_start_ts)}–${formatIstTime(sourceData.slot_end_ts)}`,
        toLabel: `${targetData.dock_code} ${formatIstTime(targetData.slot_start_ts)}–${formatIstTime(targetData.slot_end_ts)}`,
        direction: slotDirTag,
        message: `Moved ${shipmentId} (${shpData.driver_name}) from ${sourceData.dock_code} ${formatIstTime(sourceData.slot_start_ts)} to Open slot ${targetData.dock_code} ${formatIstTime(targetData.slot_start_ts)}–${formatIstTime(targetData.slot_end_ts)} IST.`,
      };
    });

    if (outcome.success && outcome.shipmentId) {
      const opType = outcome.direction === 'outbound' ? 'Pickup' : 'Drop-Off';
      await dispatchPushNotification({
        audience: 'driver',
        recipient_id: uid,
        shipment_id: outcome.shipmentId,
        category: 'schedule_change',
        title: `${opType} Slot Moved — ${outcome.shipmentId}`,
        message: `Operations moved ${outcome.shipmentId} from ${outcome.fromLabel} to ${outcome.toLabel} IST.`,
        created_by_uid: uid,
      });
    }

    return {
      success: outcome.success,
      message: outcome.message,
      shipmentId: outcome.shipmentId,
      targetSlotId: outcome.targetSlotId,
    };
  } catch (err) {
    const errCode = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    if (errCode === 'aborted' || errCode === 'failed-precondition' || msg.includes('contention')) {
      return {
        success: false,
        message: 'Slot move conflicted with another update — please try again.',
      };
    }
    handleFirestoreError(err, OperationType.WRITE, `appointment_slots/${targetSlotId}`);
  }
}

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Updates the start and end time window of an appointment slot atomically.
 * Checks for overlaps with other active/blocked bookings on the same dock bay,
 * updates any linked appointment record, and optionally aligns the assigned shipment's target time.
 */
export async function updateSlotTimeWindow(params: {
  slotId: string;
  startHhmm: string;
  endHhmm: string;
  allSlots: AppointmentSlot[];
  syncShipmentEta?: boolean;
  uid: string;
  silentNotification?: boolean;
}): Promise<{ success: boolean; message: string; newWindow?: string }> {
  const { slotId, startHhmm, endHhmm, allSlots, syncShipmentEta = true, uid, silentNotification } = params;

  if (!HHMM_REGEX.test(startHhmm) || !HHMM_REGEX.test(endHhmm)) {
    return { success: false, message: 'Enter valid 24-hour IST start and end times (HH:MM).' };
  }

  const newStartTs = ts(startHhmm);
  const newEndTs = ts(endHhmm);
  const startMin = parseIstMinutes(newStartTs);
  const endMin = parseIstMinutes(newEndTs);

  if (endMin <= startMin) {
    return { success: false, message: 'End time must be later than start time.' };
  }
  if (endMin - startMin < 15) {
    return { success: false, message: 'Dock slot window must be at least 15 minutes long.' };
  }
  if (endMin - startMin > 240) {
    return { success: false, message: 'Dock slot window cannot exceed 4 hours (240 min).' };
  }

  const targetSlot = allSlots.find((s) => s.slot_id === slotId);
  if (targetSlot) {
    const conflict = allSlots.find((other) => {
      if (other.slot_id === slotId || other.dock_id !== targetSlot.dock_id) return false;
      if (other.slot_status === 'open' || other.slot_status === 'no_show' || other.slot_status === 'completed') {
        return false;
      }
      const oStart = parseIstMinutes(other.slot_start_ts);
      const oEnd = parseIstMinutes(other.slot_end_ts);
      return startMin < oEnd && endMin > oStart;
    });
    if (conflict) {
      return {
        success: false,
        message: `Overlaps ${conflict.dock_code} ${formatIstTime(conflict.slot_start_ts)}–${formatIstTime(conflict.slot_end_ts)} (${conflict.active_shipment_id || conflict.slot_status}). Pick a non-overlapping window or move the booking to another bay.`,
      };
    }
  }

  try {
    const outcome = await runTransaction(db, async (transaction) => {
      const slotRef = doc(db, 'appointment_slots', slotId);
      const slotSnap = await transaction.get(slotRef);
      if (!slotSnap.exists()) {
        return { success: false, message: `Slot ${slotId} not found.` };
      }
      const slotData = slotSnap.data() as AppointmentSlot;

      const aptRef = slotData.active_appointment_id
        ? doc(db, 'appointments', slotData.active_appointment_id)
        : null;
      const shpRef =
        syncShipmentEta && slotData.active_shipment_id
          ? doc(db, 'shipments', slotData.active_shipment_id)
          : null;

      const [aptSnap, shpSnap] = await Promise.all([
        aptRef ? transaction.get(aptRef) : Promise.resolve(null),
        shpRef ? transaction.get(shpRef) : Promise.resolve(null),
      ]);

      const nextVersion = (slotData.version || 1) + 1;
      transaction.update(slotRef, {
        slot_start_ts: newStartTs,
        slot_end_ts: newEndTs,
        version: nextVersion,
        updatedAt: serverTimestamp(),
      });

      if (aptRef && aptSnap?.exists()) {
        transaction.update(aptRef, {
          slot_start_ts: newStartTs,
          slot_end_ts: newEndTs,
          updatedAt: serverTimestamp(),
        });
      }

      if (shpRef && shpSnap?.exists()) {
        const shpData = shpSnap.data() as Shipment;
        if (shpData.current_status !== 'completed' && shpData.current_status !== 'cancelled') {
          const delayMinutes = Math.max(0, startMin - parseIstMinutes(shpData.original_eta_ts));
          transaction.update(shpRef, {
            latest_eta_ts: newStartTs,
            eta_source: 'ops_override',
            eta_confidence: 'HIGH',
            delay_minutes: delayMinutes,
            updatedAt: serverTimestamp(),
          });
        }
      }

      return {
        success: true,
        dockCode: slotData.dock_code,
        shipmentId: slotData.active_shipment_id,
        direction: slotData.active_operation_direction,
        newWindow: `${startHhmm}–${endHhmm}`,
        message: `Updated ${slotData.dock_code} window to ${startHhmm}–${endHhmm} IST (v${nextVersion})${
          slotData.active_shipment_id ? ` for ${slotData.active_shipment_id}` : ''
        }.`,
      };
    });

    if (outcome.success && !silentNotification && outcome.shipmentId) {
      const opType = outcome.direction === 'outbound' ? 'Pickup' : 'Drop-Off';
      await dispatchPushNotification({
        audience: 'driver',
        recipient_id: uid,
        shipment_id: outcome.shipmentId,
        category: 'schedule_change',
        title: `${opType} Timing Updated — ${outcome.dockCode} (${outcome.newWindow} IST)`,
        message: `Operations adjusted ${outcome.shipmentId} on Bay ${outcome.dockCode} to ${outcome.newWindow} IST.`,
        created_by_uid: uid,
      });
    }

    return { success: outcome.success, message: outcome.message, newWindow: outcome.newWindow };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `appointment_slots/${slotId}`);
  }
}

/**
 * Atomically releases a confirmed or held dock slot back to 'open',
 * cancels its active appointment record, and clears the linked leg on the shipment.
 */
export async function releaseSlotAssignment(params: {
  slotId: string;
  uid: string;
  silentNotification?: boolean;
}): Promise<{ success: boolean; message: string }> {
  const { slotId, uid, silentNotification } = params;

  try {
    const outcome = await runTransaction(db, async (transaction) => {
      const slotRef = doc(db, 'appointment_slots', slotId);
      const slotSnap = await transaction.get(slotRef);
      if (!slotSnap.exists()) {
        return { success: false, message: `Slot ${slotId} not found.` };
      }

      const slotData = slotSnap.data() as AppointmentSlot;
      if (slotData.slot_status === 'in_progress' || slotData.slot_status === 'completed') {
        return {
          success: false,
          message: `Cannot release ${slotData.dock_code} while status is ${slotData.slot_status.replace(/_/g, ' ')}.`,
        };
      }

      const shipmentId = slotData.active_shipment_id || '';
      const aptId = slotData.active_appointment_id || '';
      const shpRef = shipmentId ? doc(db, 'shipments', shipmentId) : null;
      const aptRef = aptId ? doc(db, 'appointments', aptId) : null;

      const [shpSnap, aptSnap] = await Promise.all([
        shpRef ? transaction.get(shpRef) : Promise.resolve(null),
        aptRef ? transaction.get(aptRef) : Promise.resolve(null),
      ]);

      const nextVersion = (slotData.version || 1) + 1;
      transaction.update(slotRef, {
        slot_status: 'open',
        active_appointment_id: '',
        active_shipment_id: '',
        active_operation_direction: '',
        held_by_driver_id: '',
        hold_expires_ts: '',
        history_shipment_id: shipmentId || slotData.history_shipment_id || '',
        version: nextVersion,
        updatedAt: serverTimestamp(),
      });

      if (aptRef && aptSnap?.exists()) {
        transaction.update(aptRef, {
          appointment_status: 'cancelled',
          is_current: false,
          updatedAt: serverTimestamp(),
        });
      }

      if (shpRef && shpSnap?.exists()) {
        const shpData = shpSnap.data() as Shipment;
        const shpPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
        if (shpData.outbound_slot_id === slotId) {
          shpPatch.outbound_slot_id = '';
          shpPatch.outbound_appointment_id = '';
          shpPatch.outbound_dock_code = '';
        }
        if (shpData.current_slot_id === slotId) {
          shpPatch.current_slot_id = '';
          shpPatch.current_appointment_id = '';
          shpPatch.current_dock_code = '';
        }
        if (Object.keys(shpPatch).length > 1) {
          transaction.update(shpRef, shpPatch);
        }
      }

      return {
        success: true,
        shipmentId,
        dockCode: slotData.dock_code,
        slotWindow: `${formatIstTime(slotData.slot_start_ts)}–${formatIstTime(slotData.slot_end_ts)}`,
        message: `Released ${slotData.dock_code} (${formatIstTime(slotData.slot_start_ts)}–${formatIstTime(slotData.slot_end_ts)} IST) back to Open${
          shipmentId ? ` and unassigned ${shipmentId}` : ''
        }.`,
      };
    });

    if (outcome.success && !silentNotification && outcome.shipmentId) {
      await dispatchPushNotification({
        audience: 'driver',
        recipient_id: uid,
        shipment_id: outcome.shipmentId,
        category: 'schedule_change',
        title: `Dock Slot Released — ${outcome.shipmentId}`,
        message: `Operations released Bay ${outcome.dockCode} (${outcome.slotWindow} IST) for ${outcome.shipmentId}. Awaiting updated dock assignment.`,
        created_by_uid: uid,
      });
    }

    return { success: outcome.success, message: outcome.message };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `appointment_slots/${slotId}`);
  }
}

/**
 * Flexible operations timing updater for any Pickup (Outbound/FROM) or Drop-Off (Inbound/TO) leg
 * on the Dock Schedule screen. Updates target time, optional deadline, and can keep, adjust,
 * move, auto-match, or release the associated dock slot.
 */
export async function updateOperationTimings(params: {
  shipment: Shipment;
  facilityId: string;
  leg: 'inbound' | 'outbound';
  newTimeHhmm: string;
  deadlineHhmm?: string;
  includeDeadlineUpdate?: boolean;
  slotAction: 'keep' | 'move' | 'auto' | 'release';
  targetSlotId?: string;
  customSlotStartHhmm?: string;
  customSlotEndHhmm?: string;
  facilities: Facility[];
  slots: AppointmentSlot[];
  uid: string;
}): Promise<{ success: boolean; message: string }> {
  const {
    shipment,
    facilityId,
    leg,
    newTimeHhmm,
    deadlineHhmm,
    includeDeadlineUpdate,
    slotAction,
    targetSlotId,
    customSlotStartHhmm,
    customSlotEndHhmm,
    facilities,
    slots,
    uid,
  } = params;

  if (!HHMM_REGEX.test(newTimeHhmm)) {
    return { success: false, message: 'Enter a valid 24-hour IST target time (HH:MM).' };
  }
  if (includeDeadlineUpdate && deadlineHhmm && !HHMM_REGEX.test(deadlineHhmm)) {
    return { success: false, message: 'Enter a valid 24-hour IST cutoff deadline (HH:MM) or leave blank.' };
  }

  const newEtaTs = ts(newTimeHhmm);
  const newEtaMin = parseIstMinutes(newEtaTs);
  const origEtaMin = parseIstMinutes(shipment.original_eta_ts);
  const delayMinutes = Math.max(0, newEtaMin - origEtaMin);
  const dir = getShipmentDirection(shipment);
  const isTransferOutbound = dir === 'transfer' && leg === 'outbound';
  const currentSlotId = isTransferOutbound ? shipment.outbound_slot_id : shipment.current_slot_id;
  const opLabel = leg === 'outbound' ? 'Pickup (FROM)' : 'Drop-Off (TO)';

  try {
    // 1. Persist the updated target pickup/drop-off time (and optional cutoff deadline) on the shipment
    const shpPatch: Record<string, unknown> = {
      latest_eta_ts: newEtaTs,
      eta_source: 'ops_override',
      eta_confidence: 'HIGH',
      delay_minutes: delayMinutes,
      updatedAt: serverTimestamp(),
    };
    if (includeDeadlineUpdate) {
      shpPatch.next_pickup_deadline_ts = deadlineHhmm ? ts(deadlineHhmm) : '';
    }
    await updateDoc(doc(db, 'shipments', shipment.shipment_id), shpPatch);

    let slotSummary = '';

    // 2. Apply requested slot action
    if (slotAction === 'release' && currentSlotId) {
      const rel = await releaseSlotAssignment({ slotId: currentSlotId, uid, silentNotification: true });
      if (!rel.success) return rel;
      slotSummary = ' Previous dock bay released back to Open.';
    } else if (slotAction === 'move' && targetSlotId && targetSlotId !== currentSlotId) {
      const res = await commitAtomicSlotBooking({
        slotId: targetSlotId,
        shipmentId: shipment.shipment_id,
        driverId: shipment.driver_id,
        uid,
        mode: 'confirm',
        leg,
        operationDirection: dir,
        newEtaTs,
        etaSource: 'ops_override',
        delayMinutes,
        silentNotification: true,
      });
      if (!res.success) {
        return { success: false, message: `Target time saved (${newTimeHhmm} IST), but slot move failed: ${res.conflictReason}` };
      }
      slotSummary = ` Moved to Bay ${res.slotCode} (${res.slotWindow} IST).`;
    } else if (slotAction === 'auto') {
      const feasibility = findFeasibleSlots({
        shipment,
        slots,
        facilities,
        targetFacilityId: facilityId,
        revisedEtaTs: newEtaTs,
        latestFinishTime: includeDeadlineUpdate
          ? deadlineHhmm
            ? ts(deadlineHhmm)
            : undefined
          : shipment.next_pickup_deadline_ts,
        limit: 3,
      });
      if (feasibility.feasible.length > 0) {
        const best = feasibility.feasible[0].slot;
        const res = await commitAtomicSlotBooking({
          slotId: best.slot_id,
          shipmentId: shipment.shipment_id,
          driverId: shipment.driver_id,
          uid,
          mode: 'confirm',
          leg,
          operationDirection: dir,
          newEtaTs,
          etaSource: 'ops_override',
          delayMinutes,
          silentNotification: true,
        });
        if (res.success) {
          slotSummary = ` Auto-booked Bay ${res.slotCode} (${res.slotWindow} IST).`;
        }
      } else {
        slotSummary = ' No open compatible bay matched the new window; slot left unchanged for manual review.';
      }
    } else if (
      slotAction === 'keep' &&
      currentSlotId &&
      customSlotStartHhmm &&
      customSlotEndHhmm
    ) {
      const existingSlot = slots.find((s) => s.slot_id === currentSlotId);
      const changedWindow =
        existingSlot &&
        (formatIstTime(existingSlot.slot_start_ts) !== customSlotStartHhmm ||
          formatIstTime(existingSlot.slot_end_ts) !== customSlotEndHhmm);
      if (changedWindow) {
        const winRes = await updateSlotTimeWindow({
          slotId: currentSlotId,
          startHhmm: customSlotStartHhmm,
          endHhmm: customSlotEndHhmm,
          allSlots: slots,
          syncShipmentEta: false,
          uid,
          silentNotification: true,
        });
        if (!winRes.success) {
          return { success: false, message: `Target time saved (${newTimeHhmm} IST), but slot window edit failed: ${winRes.message}` };
        }
        slotSummary = ` Adjusted Bay ${existingSlot.dock_code} window to ${winRes.newWindow} IST.`;
      }
    }

    await dispatchPushNotification({
      audience: 'driver',
      recipient_id: uid,
      shipment_id: shipment.shipment_id,
      category: 'schedule_change',
      title: `${opLabel} Time Updated — ${shipment.shipment_id} (${newTimeHhmm} IST)`,
      message: `Operations updated ${shipment.shipment_id} ${opLabel.toLowerCase()} target to ${newTimeHhmm} IST.${slotSummary}`,
      created_by_uid: uid,
    });

    return {
      success: true,
      message: `Updated ${shipment.shipment_id} ${opLabel} timing to ${newTimeHhmm} IST.${slotSummary}`,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shipments/${shipment.shipment_id}`);
  }
}

export interface ConcurrencyAttemptResult {
  attemptNumber: number;
  driverId: string;
  shipmentId: string;
  outcome: 'WON_COMMIT' | 'REJECTED_CONFLICT';
  durationMs: number;
  detail: string;
}

/**
 * Integrity Proof ("Many drivers, one slot"):
 * Fires N simultaneous Firestore runTransaction booking requests against ONE open slot
 * and proves exactly 1 commits and N-1 fail safely with 0 double bookings.
 */
export async function runConcurrencyIntegrityProof(params: {
  slotId: string;
  competingShipments: Array<{ shipment_id: string; driver_id: string; driver_name: string }>;
  uid: string;
}): Promise<{
  slotId: string;
  totalAttempts: number;
  winners: number;
  rejected: number;
  doubleBooked: boolean;
  finalSlotStatus: string;
  finalVersion: number;
  results: ConcurrencyAttemptResult[];
}> {
  const { slotId, competingShipments, uid } = params;

  // Ensure the test slot starts clean & open before firing the simultaneous burst
  const slotRef = doc(db, 'appointment_slots', slotId);
  const initialSnap = await getDoc(slotRef);
  if (!initialSnap.exists()) {
    throw new Error(`Target slot ${slotId} not found in Firestore.`);
  }
  const initialData = initialSnap.data() as AppointmentSlot;
  if (initialData.slot_status !== 'open') {
    try {
      await updateDoc(slotRef, {
        slot_status: 'open',
        active_appointment_id: '',
        active_shipment_id: '',
        active_operation_direction: '',
        held_by_driver_id: '',
        hold_expires_ts: '',
        version: (initialData.version || 1) + 1,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `appointment_slots/${slotId}`);
    }
  }

  // Launch all N competing transactions simultaneously via Promise.all
  const results: ConcurrencyAttemptResult[] = await Promise.all(
    competingShipments.map(async (entry, idx) => {
      const start = performance.now();
      const res = await commitAtomicSlotBooking({
        slotId,
        shipmentId: entry.shipment_id,
        driverId: entry.driver_id,
        uid,
        mode: 'confirm',
        silentNotification: true,
      });
      const durationMs = Math.round(performance.now() - start);

      return {
        attemptNumber: idx + 1,
        driverId: entry.driver_id,
        shipmentId: entry.shipment_id,
        outcome: res.success ? 'WON_COMMIT' : 'REJECTED_CONFLICT',
        durationMs,
        detail: res.success
          ? `Committed ${res.appointmentId} (v${res.newVersion}) on ${res.slotCode} ${res.slotWindow}`
          : res.conflictReason || 'Slot already claimed',
      };
    })
  );

  const afterSnap = await getDoc(slotRef);
  const afterData = afterSnap.data() as AppointmentSlot;
  const winners = results.filter((r) => r.outcome === 'WON_COMMIT').length;
  const rejected = results.length - winners;

  return {
    slotId,
    totalAttempts: results.length,
    winners,
    rejected,
    doubleBooked: winners > 1,
    finalSlotStatus: afterData.slot_status,
    finalVersion: afterData.version,
    results,
  };
}

const ALLOWED_ESCALATION_REASONS = new Set<EscalationReason>([
  'no_feasible_slot',
  'driver_safety',
  'penalty_or_commitment',
  'contradictory_data',
  'regulated_or_hazmat',
  'manual_request',
]);

export async function createEscalationRecord(params: {
  shipment_id: string;
  driver_id: string;
  thread_id?: string;
  trigger_reason: EscalationReason;
  severity: 'HIGH' | 'CRITICAL' | 'MEDIUM';
  summary: string;
  recommended_action?: string;
  uid: string;
}): Promise<string> {
  const id = `ESC_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const safeReason: EscalationReason = ALLOWED_ESCALATION_REASONS.has(params.trigger_reason)
    ? params.trigger_reason
    : 'manual_request';
  const safeSeverity: 'HIGH' | 'CRITICAL' | 'MEDIUM' =
    params.severity === 'CRITICAL' || params.severity === 'MEDIUM' ? params.severity : 'HIGH';
  const safeSummary = (params.summary?.trim() || `Escalated ${params.shipment_id} to human operations.`).slice(0, 1000);
  const safeRecommended = params.recommended_action?.trim().slice(0, 500);

  try {
    await setDoc(doc(db, 'escalations', id), {
      escalation_id: id,
      shipment_id: params.shipment_id,
      driver_id: params.driver_id,
      ...(params.thread_id ? { thread_id: params.thread_id.slice(0, 64) } : {}),
      trigger_reason: safeReason,
      severity: safeSeverity,
      summary: safeSummary,
      ...(safeRecommended ? { recommended_action: safeRecommended } : {}),
      status: 'open',
      created_by_uid: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const shpRef = doc(db, 'shipments', params.shipment_id);
    const shpSnap = await getDoc(shpRef);
    if (shpSnap.exists()) {
      const currentStatus = (shpSnap.data() as Shipment).current_status;
      if (currentStatus !== 'completed' && currentStatus !== 'cancelled') {
        await updateDoc(shpRef, {
          current_status: 'escalated',
          updatedAt: serverTimestamp(),
        });
      }
    }

    await dispatchPushNotification({
      audience: 'admin',
      recipient_id: params.uid,
      shipment_id: params.shipment_id,
      category: 'escalation',
      title: `Guardrail Escalation (${safeSeverity}) — ${params.shipment_id}`,
      message: safeSummary.slice(0, 580),
      created_by_uid: params.uid,
    });

    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `escalations/${id}`);
  }
}

export async function resolveEscalationRecord(
  escalationId: string,
  resolutionNote: string,
  shipmentId: string,
  uid: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'escalations', escalationId), {
      status: 'resolved',
      resolution_note: resolutionNote.slice(0, 500),
      updatedAt: serverTimestamp(),
    });

    await dispatchPushNotification({
      audience: 'driver',
      recipient_id: uid,
      shipment_id: shipmentId,
      category: 'schedule_change',
      title: `Coordinator Resolved Escalation — ${shipmentId}`,
      message: resolutionNote.slice(0, 580),
      created_by_uid: uid,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `escalations/${escalationId}`);
  }
}

export async function updateShipmentLifecycle(params: {
  shipment: Shipment;
  newStatus: ShipmentStatus;
  uid: string;
  delayMinutes?: number;
  revisedEtaTs?: string;
}): Promise<void> {
  const { shipment, newStatus, uid, delayMinutes, revisedEtaTs } = params;
  const nowIso = new Date().toISOString();

  const patch: Record<string, unknown> = {
    current_status: newStatus,
    updatedAt: serverTimestamp(),
  };

  if (newStatus === 'at_gate') patch.gate_in_ts = nowIso;
  if (newStatus === 'unloading') patch.dock_in_ts = nowIso;
  if (newStatus === 'completed') patch.unload_complete_ts = nowIso;
  if (delayMinutes !== undefined) patch.delay_minutes = delayMinutes;
  if (revisedEtaTs) {
    patch.latest_eta_ts = revisedEtaTs;
    patch.eta_source = 'driver_declaration';
  }

  try {
    await updateDoc(doc(db, 'shipments', shipment.shipment_id), patch);

    if (shipment.current_slot_id && (newStatus === 'unloading' || newStatus === 'completed')) {
      const targetSlotStatus = newStatus === 'unloading' ? 'in_progress' : 'completed';
      const slotRef = doc(db, 'appointment_slots', shipment.current_slot_id);
      const slotSnap = await getDoc(slotRef);
      if (slotSnap.exists()) {
        const slot = slotSnap.data() as AppointmentSlot;
        const canAdvanceSlot =
          slot.active_shipment_id === shipment.shipment_id &&
          ((slot.slot_status === 'confirmed' && (targetSlotStatus === 'in_progress' || targetSlotStatus === 'completed')) ||
            (slot.slot_status === 'in_progress' && targetSlotStatus === 'completed'));
        if (canAdvanceSlot) {
          await updateDoc(slotRef, {
            slot_status: targetSlotStatus,
            version: (slot.version || 1) + 1,
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    if (newStatus === 'out_for_delivery') {
      await dispatchPushNotification({
        audience: 'customer',
        recipient_id: uid,
        shipment_id: shipment.shipment_id,
        category: 'out_for_delivery',
        title: `Order Out for Delivery — ${shipment.customer_name || shipment.shipment_id}`,
        message: `${shipment.driver_name} (${shipment.registration_number || shipment.vehicle_id}) is out for delivery. Current ETA: ${formatIstTime(shipment.latest_eta_ts)} IST.`,
        created_by_uid: uid,
      });
    } else if (newStatus === 'delayed' || (delayMinutes && delayMinutes >= 30)) {
      await dispatchPushNotification({
        audience: 'customer',
        recipient_id: uid,
        shipment_id: shipment.shipment_id,
        category: 'delay_alert',
        title: `Delay Notification — ${shipment.customer_name || shipment.shipment_id}`,
        message: `Shipment ${shipment.shipment_id} is delayed by ${delayMinutes || shipment.delay_minutes || 45} minutes. Warehouse slot rescheduling is active.`,
        created_by_uid: uid,
      });
    } else if (newStatus === 'completed') {
      await dispatchPushNotification({
        audience: 'customer',
        recipient_id: uid,
        shipment_id: shipment.shipment_id,
        category: 'schedule_change',
        title: `Delivery Completed — ${shipment.shipment_id}`,
        message: `Unloading completed at Bay ${shipment.current_dock_code || 'Assigned'}. Rate driver performance in Order History.`,
        created_by_uid: uid,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shipments/${shipment.shipment_id}`);
  }
}

export async function updateShipmentGps(
  shipmentId: string,
  lat: number,
  lng: number,
  speedKmh: number,
  corridor: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'shipments', shipmentId), {
      gps_lat: Number(lat.toFixed(5)),
      gps_lng: Number(lng.toFixed(5)),
      gps_speed_kmh: Math.round(speedKmh),
      gps_corridor: corridor.slice(0, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shipments/${shipmentId}`);
  }
}

/**
 * Creates a new warehouse (Facility + configurable Docks + full-day AppointmentSlots)
 * in Firestore in a single operation. Optionally generates ready-to-schedule Inbound (TO),
 * Outbound (FROM), and Inter-Warehouse Transfer orders so teams can test 1-click scheduling immediately.
 */
export async function createWarehouseFacility(params: {
  facility_name: string;
  city: string;
  open_time: string;
  close_time: string;
  lat: number;
  lng: number;
  bayPrefix: string;
  standardBayCount: number;
  reeferBayCount: number;
  heavyBayCount: number;
  seedSampleOperations: boolean;
  existingFacilities: Facility[];
  uid: string;
}): Promise<{
  facility: Facility;
  docksCreated: number;
  slotsCreated: number;
  sampleShipmentsCreated: number;
}> {
  // Generate next sequential FAC ID (e.g., FAC003, FAC004...)
  const maxNum = params.existingFacilities.reduce((max, f) => {
    const m = f.facility_id.match(/^FAC(\d+)$/);
    return m ? Math.max(max, parseInt(m[1], 10)) : max;
  }, 2);
  const nextNum = maxNum + 1;
  const facilityId = `FAC${String(nextNum).padStart(3, '0')}`;

  const facility: Facility = {
    facility_id: facilityId,
    facility_name: params.facility_name.trim().slice(0, 120),
    city: params.city.trim().slice(0, 64),
    open_time: params.open_time || '07:00',
    close_time: params.close_time || '22:00',
    lat: Number(params.lat),
    lng: Number(params.lng),
    timezone: 'Asia/Kolkata',
  };

  const prefix = (params.bayPrefix.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() || 'W').slice(0, 3);
  const docks: Dock[] = [];
  let bayIndex = 1;

  const pushDocks = (count: number, type: DockType, maxWeight: number) => {
    for (let i = 0; i < count; i++) {
      const dockCode = `${prefix}${bayIndex}`;
      const dockId = `DCK_${facilityId}_${dockCode}`;
      docks.push({
        dock_id: dockId,
        facility_id: facilityId,
        dock_code: dockCode,
        dock_type: type,
        dock_status: 'active',
        max_weight_tons: maxWeight,
      });
      bayIndex++;
    }
  };

  pushDocks(Math.max(1, Math.min(8, params.standardBayCount)), 'Standard', 24);
  pushDocks(Math.max(0, Math.min(4, params.reeferBayCount)), 'Reefer', 22);
  pushDocks(Math.max(0, Math.min(4, params.heavyBayCount)), 'Heavy', 42);

  // Build open appointment slots across the operating window
  const openMin = parseIstMinutes(`2026-08-04T${facility.open_time}:00+05:30`) || 7 * 60;
  const closeMin = parseIstMinutes(`2026-08-04T${facility.close_time}:00+05:30`) || 22 * 60;
  const toHhmm = (mins: number) =>
    `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

  const slots: AppointmentSlot[] = [];
  for (const dock of docks) {
    const stepMin = dock.dock_type === 'Heavy' ? 90 : 60;
    for (let cur = openMin; cur + stepMin <= closeMin; cur += stepMin) {
      const startStr = toHhmm(cur);
      const endStr = toHhmm(cur + stepMin);
      const slotId = `SLT_${facilityId}_${dock.dock_code}_${startStr.replace(':', '')}`;
      slots.push({
        slot_id: slotId,
        facility_id: facilityId,
        dock_id: dock.dock_id,
        dock_code: dock.dock_code,
        dock_type: dock.dock_type,
        slot_start_ts: ts(startStr),
        slot_end_ts: ts(endStr),
        slot_status: 'open',
        version: 1,
      });
    }
  }

  const commits: Array<{ path: string; id: string; data: Record<string, unknown> }> = [
    {
      path: 'facilities',
      id: facility.facility_id,
      data: { ...facility, updatedAt: serverTimestamp() },
    },
    ...docks.map((d) => ({
      path: 'docks',
      id: d.dock_id,
      data: { ...d, updatedAt: serverTimestamp() },
    })),
    ...slots.map((sl) => ({
      path: 'appointment_slots',
      id: sl.slot_id,
      data: { ...stripUndefined(sl as unknown as Record<string, unknown>), updatedAt: serverTimestamp() },
    })),
  ];

  let sampleShipmentsCreated = 0;
  if (params.seedSampleOperations) {
    const peerFacility = params.existingFacilities[0];
    const baseCode = 2000 + nextNum * 10 + Math.floor(Math.random() * 6);
    const hasReefer = docks.some((d) => d.dock_type === 'Reefer');
    const drv0 = SEED_DRIVERS[0];
    const drv1 = SEED_DRIVERS[1] || SEED_DRIVERS[0];
    const drv2 = SEED_DRIVERS[2] || SEED_DRIVERS[0];
    const veh0 = SEED_VEHICLES[0];
    const veh1 = SEED_VEHICLES[1] || SEED_VEHICLES[0];
    const veh2 = SEED_VEHICLES[2] || SEED_VEHICLES[0];

    const clampMinute = (m: number) => Math.max(openMin, Math.min(Math.max(openMin, closeMin - 60), m));
    const inboundStart = toHhmm(clampMinute(openMin + 120));
    const outboundStart = toHhmm(clampMinute(openMin + 180));
    const transferEta = toHhmm(clampMinute(openMin + 300));

    const sampleShipments: Shipment[] = [
      {
        shipment_id: `SHP${baseCode}`,
        carrier_id: 'CAR001',
        carrier_name: 'SetuHaul Fleet Pvt. Ltd.',
        driver_id: drv0.driver_id,
        driver_name: drv0.driver_name,
        driver_uid: params.uid,
        vehicle_id: veh0.vehicle_id,
        registration_number: veh0.registration_number,
        vehicle_type_code: '32FT_MXL',
        operation_direction: 'inbound',
        origin_city: 'Indore, MP',
        destination_facility_id: facilityId,
        customer_name: `${facility.city.split(',')[0]} Retail Hub`.slice(0, 120),
        cargo_type: 'FMCG & Packaged Goods (Inbound)',
        required_dock_type: 'Standard',
        priority_code: 'HIGH',
        original_eta_ts: ts(inboundStart),
        latest_eta_ts: ts(inboundStart),
        eta_source: 'plan',
        eta_confidence: 'HIGH',
        current_status: 'planned',
        unload_duration_min: 55,
        gps_lat: Number((facility.lat - 0.35).toFixed(4)),
        gps_lng: Number((facility.lng - 0.3).toFixed(4)),
        gps_speed_kmh: 58,
        gps_corridor: `Inbound to ${facility.facility_name}`.slice(0, 120),
        delay_minutes: 0,
      },
      {
        shipment_id: `SHP${baseCode + 1}`,
        carrier_id: 'CAR002',
        carrier_name: 'Aravalli Express Cargo',
        driver_id: drv1.driver_id,
        driver_name: drv1.driver_name,
        driver_uid: params.uid,
        vehicle_id: veh1.vehicle_id,
        registration_number: veh1.registration_number,
        vehicle_type_code: hasReefer ? '28FT_REEFER' : '32FT_MXL',
        operation_direction: 'outbound',
        origin_city: facility.city,
        origin_facility_id: facilityId,
        destination_facility_id: facilityId,
        destination_city: 'Vadodara, GJ',
        customer_name: 'WestZone Cold Distributors',
        cargo_type: hasReefer ? 'Temperature-Controlled Pharma (Outbound)' : 'Regional Fulfillment Dispatch (Outbound)',
        required_dock_type: hasReefer ? 'Reefer' : 'Standard',
        priority_code: 'CRITICAL',
        original_eta_ts: ts(outboundStart),
        latest_eta_ts: ts(outboundStart),
        eta_source: 'plan',
        eta_confidence: 'HIGH',
        current_status: 'planned',
        unload_duration_min: 50,
        gps_lat: Number((facility.lat + 0.04).toFixed(4)),
        gps_lng: Number((facility.lng + 0.04).toFixed(4)),
        gps_speed_kmh: 0,
        gps_corridor: `Outbound Dispatch from ${facility.facility_name}`.slice(0, 120),
        delay_minutes: 0,
      },
    ];

    if (peerFacility) {
      sampleShipments.push({
        shipment_id: `SHP${baseCode + 2}`,
        carrier_id: 'CAR001',
        carrier_name: 'SetuHaul Fleet Pvt. Ltd.',
        driver_id: drv2.driver_id,
        driver_name: drv2.driver_name,
        driver_uid: params.uid,
        vehicle_id: veh2.vehicle_id,
        registration_number: veh2.registration_number,
        vehicle_type_code: '32FT_MXL',
        operation_direction: 'transfer',
        origin_city: facility.city,
        origin_facility_id: facilityId,
        destination_facility_id: peerFacility.facility_id,
        destination_city: peerFacility.city,
        customer_name: `Inter-Hub Transfer → ${peerFacility.facility_name}`.slice(0, 120),
        cargo_type: 'Consolidated Pallet Linehaul',
        required_dock_type: 'Standard',
        priority_code: 'HIGH',
        original_eta_ts: ts(transferEta),
        latest_eta_ts: ts(transferEta),
        eta_source: 'plan',
        eta_confidence: 'HIGH',
        current_status: 'planned',
        unload_duration_min: 60,
        gps_lat: Number((facility.lat + 0.12).toFixed(4)),
        gps_lng: Number((facility.lng + 0.12).toFixed(4)),
        gps_speed_kmh: 52,
        gps_corridor: `${facility.facility_name} → ${peerFacility.facility_name}`.slice(0, 120),
        delay_minutes: 0,
      });
    }

    for (const shp of sampleShipments) {
      commits.push({
        path: 'shipments',
        id: shp.shipment_id,
        data: { ...stripUndefined(shp as unknown as Record<string, unknown>), updatedAt: serverTimestamp() },
      });
    }
    sampleShipmentsCreated = sampleShipments.length;
  }

  try {
    for (let i = 0; i < commits.length; i += 400) {
      const batch = writeBatch(db);
      for (const item of commits.slice(i, i + 400)) {
        batch.set(doc(db, item.path, item.id), item.data);
      }
      await batch.commit();
    }

    await dispatchPushNotification({
      audience: 'warehouse',
      recipient_id: params.uid,
      category: 'schedule_change',
      title: `New Warehouse Added — ${facility.facility_name} (${facilityId})`,
      message: `Provisioned ${docks.length} loading bays and ${slots.length} open appointment slots (${facility.open_time}–${facility.close_time} IST)${
        sampleShipmentsCreated > 0 ? ` plus ${sampleShipmentsCreated} To & From operations ready for 1-click scheduling` : ''
      }.`,
      created_by_uid: params.uid,
    });

    return {
      facility,
      docksCreated: docks.length,
      slotsCreated: slots.length,
      sampleShipmentsCreated,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `facilities/${facilityId}`);
  }
}

export async function createNewShipmentOrder(params: {
  customer_name: string;
  operation_direction: OperationDirection;
  origin_city: string;
  origin_facility_id?: string;
  destination_facility_id: string;
  destination_city?: string;
  cargo_type: string;
  required_dock_type: 'Standard' | 'Reefer' | 'Heavy';
  priority_code: PriorityCode;
  driver_id: string;
  driver_name: string;
  vehicle_id: string;
  registration_number: string;
  eta_hhmm: string;
  facilities?: Facility[];
  uid: string;
}): Promise<string> {
  const id = `SHP${Math.floor(3000 + Math.random() * 6900)}`;
  const safeEtaHhmm = /^\d{2}:\d{2}$/.test(params.eta_hhmm) ? params.eta_hhmm : '14:30';
  const etaTs = ts(safeEtaHhmm);
  const facList = params.facilities && params.facilities.length > 0 ? params.facilities : SEED_FACILITIES;
  const originFac = params.origin_facility_id
    ? facList.find((f) => f.facility_id === params.origin_facility_id)
    : undefined;
  const destFac = facList.find((f) => f.facility_id === params.destination_facility_id) || originFac;

  const baseLat = originFac?.lat ?? destFac?.lat ?? 27.65;
  const baseLng = originFac?.lng ?? destFac?.lng ?? 76.18;
  const startLat = Number((baseLat + (params.operation_direction === 'inbound' ? 0.25 : 0.03)).toFixed(4));
  const startLng = Number((baseLng + (params.operation_direction === 'inbound' ? 0.22 : 0.03)).toFixed(4));

  const effectiveOriginCity =
    params.operation_direction === 'inbound'
      ? params.origin_city.trim()
      : originFac?.city || params.origin_city.trim();

  const effectiveDestCity =
    params.operation_direction === 'outbound'
      ? (params.destination_city || params.customer_name).trim()
      : destFac?.city || params.destination_facility_id;

  const corridorLabel =
    params.operation_direction === 'outbound'
      ? `Outbound from ${originFac?.facility_name || params.origin_facility_id} → ${effectiveDestCity}`
      : params.operation_direction === 'transfer'
      ? `Transfer: ${originFac?.facility_name || params.origin_facility_id} → ${destFac?.facility_name || params.destination_facility_id}`
      : `${effectiveOriginCity} → ${destFac?.facility_name || params.destination_facility_id}`;

  try {
    await setDoc(
      doc(db, 'shipments', id),
      stripUndefined({
        shipment_id: id,
        carrier_id: 'CAR001',
        carrier_name: 'SetuHaul Fleet Pvt. Ltd.',
        driver_id: params.driver_id,
        driver_name: params.driver_name,
        driver_uid: params.uid,
        vehicle_id: params.vehicle_id,
        registration_number: params.registration_number,
        vehicle_type_code:
          params.required_dock_type === 'Reefer'
            ? '28FT_REEFER'
            : params.required_dock_type === 'Heavy'
            ? '40FT_HEAVY'
            : '32FT_MXL',
        operation_direction: params.operation_direction,
        origin_city: effectiveOriginCity.slice(0, 64),
        origin_facility_id: params.origin_facility_id || undefined,
        destination_facility_id: params.destination_facility_id,
        destination_city: effectiveDestCity.slice(0, 64),
        customer_name: params.customer_name.slice(0, 120),
        cargo_type: params.cargo_type.slice(0, 80),
        required_dock_type: params.required_dock_type,
        priority_code: params.priority_code,
        original_eta_ts: etaTs,
        latest_eta_ts: etaTs,
        eta_source: 'plan',
        eta_confidence: 'HIGH',
        current_status: 'planned',
        unload_duration_min: params.required_dock_type === 'Heavy' ? 90 : 60,
        gps_lat: startLat,
        gps_lng: startLng,
        gps_speed_kmh: params.operation_direction === 'outbound' ? 0 : 55,
        gps_corridor: corridorLabel.slice(0, 120),
        delay_minutes: 0,
        updatedAt: serverTimestamp(),
      })
    );

    const dirLabel =
      params.operation_direction === 'outbound'
        ? 'Outbound (From Warehouse)'
        : params.operation_direction === 'transfer'
        ? 'Inter-Warehouse Transfer'
        : 'Inbound (To Warehouse)';

    await dispatchPushNotification({
      audience: 'driver',
      recipient_id: params.uid,
      shipment_id: id,
      category: 'new_assignment',
      title: `New ${dirLabel} — ${id} (${params.priority_code})`,
      message: `Assigned to ${params.driver_name}: ${params.cargo_type} (${corridorLabel}). Target window ${params.eta_hhmm} IST.`,
      created_by_uid: params.uid,
    });

    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `shipments/${id}`);
  }
}

export async function applyReschedulePlan(
  plan: FacilityReschedulePlan,
  shipments: Shipment[],
  uid: string
): Promise<{ applied: number; escalated: number }> {
  let applied = 0;
  let escalated = 0;

  for (const item of plan.items) {
    const shp = shipments.find((s) => s.shipment_id === item.shipment_id);
    if (!shp) continue;

    if (item.action === 'reassigned' && item.proposed_slot_id) {
      const res = await commitAtomicSlotBooking({
        slotId: item.proposed_slot_id,
        shipmentId: shp.shipment_id,
        driverId: shp.driver_id,
        uid,
        mode: 'confirm',
        leg: item.leg,
        operationDirection: item.operation_direction,
        silentNotification: true,
      });
      if (res.success) applied++;
    } else if (item.action === 'escalate') {
      await createEscalationRecord({
        shipment_id: shp.shipment_id,
        driver_id: shp.driver_id,
        trigger_reason: 'no_feasible_slot',
        severity: shp.priority_code === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
        summary: `To & From scheduler found zero feasible compatible slots for ${shp.shipment_id} (${item.leg}, ${shp.required_dock_type}) at ${plan.facility_name || plan.facility_id}.`,
        recommended_action: 'Manual bay override or shift extension required by warehouse planner.',
        uid,
      });
      escalated++;
    }
  }

  if (applied > 0) {
    await dispatchPushNotification({
      audience: 'warehouse',
      recipient_id: uid,
      category: 'dock_congestion',
      title: `To & From Schedule Applied (${plan.facility_name || plan.facility_id})`,
      message: `Scheduled ${applied} inbound/outbound dock slot(s) while keeping active docks locked. Estimated yard detention reduced by ${plan.wait_saved_min} min.`,
      created_by_uid: uid,
    });
  }

  return { applied, escalated };
}

/**
 * One-Click Scheduler for ALL operations "to and from" a selected warehouse or across the entire warehouse network.
 * Computes optimal non-overlapping slots for every inbound arrival, outbound dispatch, and inter-warehouse transfer,
 * commits every booking atomically via Firestore transactions, and dispatches a single operational push alert.
 */
export async function executeOneClickScheduleAll(params: {
  scope: 'ALL' | string;
  facilities: Facility[];
  shipments: Shipment[];
  slots: AppointmentSlot[];
  uid: string;
}): Promise<OneClickScheduleSummary> {
  const { scope, facilities, shipments, slots, uid } = params;
  const plans: FacilityReschedulePlan[] =
    scope === 'ALL'
      ? proposeNetworkReschedule(facilities, shipments, slots)
      : [proposeFacilityReschedule(scope, shipments, slots, facilities)];

  let inboundScheduled = 0;
  let outboundScheduled = 0;
  let unchangedCount = 0;
  let lockedCount = 0;
  let escalatedCount = 0;
  let waitSavedMin = 0;
  const details: OneClickScheduleSummary['details'] = [];

  for (const plan of plans) {
    waitSavedMin += plan.wait_saved_min;
    const facName = plan.facility_name || plan.facility_id;

    for (const item of plan.items) {
      const shp = shipments.find((s) => s.shipment_id === item.shipment_id);
      if (!shp) continue;

      if (item.action === 'keep_fixed') {
        lockedCount++;
        details.push({
          shipment_id: item.shipment_id,
          driver_name: item.driver_name,
          facility_id: plan.facility_id,
          facility_name: facName,
          leg: item.leg,
          direction: item.operation_direction,
          slot_label: item.proposed_slot_label,
          action: 'locked',
        });
        continue;
      }

      if (item.action === 'keep_unchanged') {
        unchangedCount++;
        details.push({
          shipment_id: item.shipment_id,
          driver_name: item.driver_name,
          facility_id: plan.facility_id,
          facility_name: facName,
          leg: item.leg,
          direction: item.operation_direction,
          slot_label: item.proposed_slot_label,
          action: 'unchanged',
        });
        continue;
      }

      if (item.action === 'reassigned' && item.proposed_slot_id) {
        const res = await commitAtomicSlotBooking({
          slotId: item.proposed_slot_id,
          shipmentId: shp.shipment_id,
          driverId: shp.driver_id,
          uid,
          mode: 'confirm',
          leg: item.leg,
          operationDirection: item.operation_direction,
          silentNotification: true,
        });
        if (res.success) {
          if (item.leg === 'outbound') outboundScheduled++;
          else inboundScheduled++;
          details.push({
            shipment_id: item.shipment_id,
            driver_name: item.driver_name,
            facility_id: plan.facility_id,
            facility_name: facName,
            leg: item.leg,
            direction: item.operation_direction,
            slot_label: item.proposed_slot_label,
            action: 'scheduled',
          });
        } else {
          escalatedCount++;
          details.push({
            shipment_id: item.shipment_id,
            driver_name: item.driver_name,
            facility_id: plan.facility_id,
            facility_name: facName,
            leg: item.leg,
            direction: item.operation_direction,
            slot_label: res.conflictReason || 'Slot conflict',
            action: 'escalated',
          });
        }
        continue;
      }

      if (item.action === 'escalate') {
        await createEscalationRecord({
          shipment_id: shp.shipment_id,
          driver_id: shp.driver_id,
          trigger_reason: 'no_feasible_slot',
          severity: shp.priority_code === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
          summary: `1-Click To & From scheduler found zero feasible ${shp.required_dock_type} slots for ${shp.shipment_id} (${item.leg}) at ${facName}.`,
          recommended_action: 'Review dock hours or assign manual coordinator override.',
          uid,
        });
        escalatedCount++;
        details.push({
          shipment_id: item.shipment_id,
          driver_name: item.driver_name,
          facility_id: plan.facility_id,
          facility_name: facName,
          leg: item.leg,
          direction: item.operation_direction,
          slot_label: 'Escalated to Human Ops',
          action: 'escalated',
        });
      }
    }
  }

  const totalCommitted = inboundScheduled + outboundScheduled;
  const scopeLabel =
    scope === 'ALL'
      ? `All ${plans.length} Warehouses`
      : facilities.find((f) => f.facility_id === scope)?.facility_name || scope;

  if (totalCommitted > 0 || escalatedCount > 0) {
    await dispatchPushNotification({
      audience: 'warehouse',
      recipient_id: uid,
      category: 'schedule_change',
      title: `1-Click To & From Schedule Executed (${scopeLabel})`,
      message: `Committed ${inboundScheduled} inbound (TO) and ${outboundScheduled} outbound (FROM) dock slot(s); ${unchangedCount + lockedCount} already optimal/active; ${escalatedCount} escalated. Est. wait saved: ${waitSavedMin} min.`,
      created_by_uid: uid,
    });
  }

  return {
    scope,
    facilitiesProcessed: plans.length,
    inboundScheduled,
    outboundScheduled,
    unchangedCount,
    lockedCount,
    escalatedCount,
    waitSavedMin,
    details,
  };
}

export async function submitDriverRating(params: {
  shipment_id: string;
  driver_id: string;
  driver_name: string;
  customer_name?: string;
  timeliness_score: number;
  accuracy_score: number;
  communication_score: number;
  customer_satisfaction: number;
  comment?: string;
  uid: string;
}): Promise<string> {
  const id = `RAT_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const overall = Number(
    (
      params.timeliness_score * 0.35 +
      params.accuracy_score * 0.25 +
      params.communication_score * 0.15 +
      params.customer_satisfaction * 0.25
    ).toFixed(1)
  );

  try {
    await setDoc(doc(db, 'driver_ratings', id), {
      rating_id: id,
      shipment_id: params.shipment_id,
      driver_id: params.driver_id,
      driver_name: params.driver_name.slice(0, 100),
      ...(params.customer_name ? { customer_name: params.customer_name.slice(0, 120) } : {}),
      timeliness_score: params.timeliness_score,
      accuracy_score: params.accuracy_score,
      communication_score: params.communication_score,
      customer_satisfaction: params.customer_satisfaction,
      overall_score: overall,
      ...(params.comment ? { comment: params.comment.slice(0, 500) } : {}),
      rated_by_uid: params.uid,
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `driver_ratings/${id}`);
  }
}

const chatWriteQueues = new Map<string, Promise<void>>();

export async function saveChatMessageToFirestore(params: {
  threadId: string;
  driverId: string;
  driverName: string;
  shipmentId: string;
  ownerUid: string;
  senderType: 'driver' | 'agent' | 'coordinator' | 'system';
  body: string;
  attachmentUrl?: string;
  intent?: string;
  threadStatus?: 'open' | 'awaiting_driver' | 'resolved' | 'escalated';
}): Promise<void> {
  const prev = chatWriteQueues.get(params.threadId) || Promise.resolve();
  const run = prev
    .catch(() => undefined)
    .then(async () => {
      const threadRef = doc(db, 'chat_threads', params.threadId);
      const msgId = `MSG_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const safeBody = (params.body.trim() || 'Message').slice(0, 2000);

      try {
        const threadSnap = await getDoc(threadRef);
        if (!threadSnap.exists()) {
          await setDoc(threadRef, {
            thread_id: params.threadId,
            driver_id: params.driverId,
            driver_name: (params.driverName || 'Driver').slice(0, 100),
            shipment_id: params.shipmentId,
            owner_uid: params.ownerUid,
            thread_status: params.threadStatus || 'open',
            thread_intent: (params.intent || 'delay_exception').slice(0, 80),
            last_message: safeBody.slice(0, 500),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(threadRef, {
            thread_status: params.threadStatus || 'open',
            last_message: safeBody.slice(0, 500),
            updatedAt: serverTimestamp(),
          });
        }

        await setDoc(doc(db, 'chat_threads', params.threadId, 'messages', msgId), {
          chat_message_id: msgId,
          thread_id: params.threadId,
          sender_type: params.senderType,
          sender_uid: params.ownerUid,
          thread_owner_uid: params.ownerUid,
          body: safeBody,
          ...(params.attachmentUrl ? { attachment_url: params.attachmentUrl.slice(0, 500) } : {}),
          is_duplicate: false,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `chat_threads/${params.threadId}/messages/${msgId}`);
      }
    });

  chatWriteQueues.set(params.threadId, run);
  return run;
}

export async function uploadDriverAttachment(file: File, shipmentId: string): Promise<string> {
  try {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60);
    const storageRef = ref(storage, `driver_evidence/${shipmentId}/${Date.now()}_${safeName}`);
    await uploadBytes(storageRef, file);
    return await getDownloadURL(storageRef);
  } catch {
    // Graceful fallback if Firebase Storage bucket rules are not yet initialized
    return `local-evidence://${shipmentId}/${file.name}`;
  }
}

export async function reportDriverDelayDirect(params: {
  shipment: Shipment;
  delayMinutes: number;
  revisedEtaTs: string;
  uid: string;
}): Promise<void> {
  const { shipment, delayMinutes, revisedEtaTs, uid } = params;
  const clampedDelay = Math.max(0, Math.min(720, Math.round(delayMinutes)));
  const keepCurrentStatus =
    shipment.current_status === 'unloading' ||
    shipment.current_status === 'at_gate' ||
    shipment.current_status === 'completed' ||
    shipment.current_status === 'cancelled';

  try {
    await updateDoc(doc(db, 'shipments', shipment.shipment_id), {
      latest_eta_ts: revisedEtaTs,
      eta_source: 'driver_declaration',
      eta_confidence: 'MEDIUM',
      current_status: keepCurrentStatus ? shipment.current_status : 'delayed',
      delay_minutes: clampedDelay,
      updatedAt: serverTimestamp(),
    });

    if (clampedDelay >= 30) {
      await dispatchPushNotification({
        audience: 'warehouse',
        recipient_id: uid,
        shipment_id: shipment.shipment_id,
        category: 'delay_alert',
        title: `Driver Delay Reported — ${shipment.shipment_id} (+${clampedDelay} min)`,
        message: `${shipment.driver_name} reported a ${clampedDelay}-minute delay. Revised ETA: ${formatIstTime(revisedEtaTs)} IST.`,
        created_by_uid: uid,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shipments/${shipment.shipment_id}`);
  }
}

export function buildFirestoreQueries(uid: string, isAdmin: boolean) {
  return {
    facilities: isAdmin
      ? query(collection(db, 'facilities'))
      : query(collection(db, 'facilities'), where('timezone', '==', 'Asia/Kolkata')),
    docks: isAdmin
      ? query(collection(db, 'docks'))
      : query(collection(db, 'docks'), where('dock_type', 'in', ['Standard', 'Reefer', 'Heavy'])),
    slots: isAdmin
      ? query(collection(db, 'appointment_slots'))
      : query(collection(db, 'appointment_slots'), where('dock_type', 'in', ['Standard', 'Reefer', 'Heavy'])),
    shipments: isAdmin
      ? query(collection(db, 'shipments'))
      : query(collection(db, 'shipments'), where('driver_uid', '==', uid)),
    escalations: isAdmin
      ? query(collection(db, 'escalations'))
      : query(collection(db, 'escalations'), where('created_by_uid', '==', uid)),
    notifications: isAdmin
      ? query(collection(db, 'notifications'))
      : query(collection(db, 'notifications'), where('recipient_id', '==', uid)),
    ratings: isAdmin
      ? query(collection(db, 'driver_ratings'))
      : query(collection(db, 'driver_ratings'), where('rated_by_uid', '==', uid)),
  };
}
