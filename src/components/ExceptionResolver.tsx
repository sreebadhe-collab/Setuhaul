import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Mic,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  AppointmentSlot,
  Dock,
  EscalationRecord,
  ExceptionResolutionPlan,
  Facility,
  Shipment,
} from '../types/logistics';
import { formatIstTime, parseIstMinutes } from '../lib/schedulingEngine';
import {
  commitAtomicSlotBooking,
  dispatchPushNotification,
  resolveEscalationRecord,
} from '../services/firestoreService';
import { formatFirestoreErrorMessage } from '../firebase';

interface Props {
  facilities: Facility[];
  docks: Dock[];
  slots: AppointmentSlot[];
  shipments: Shipment[];
  escalations: EscalationRecord[];
  currentUid: string;
  isAdmin: boolean;
  onOpenDriverChat: (shipmentId: string, prompt?: string) => void;
  onOpenFacilitySchedule: (facilityId: string) => void;
}

type QueueFilter = 'open' | 'critical' | 'escalations' | 'delays' | 'resolved';

interface OperationalExceptionItem {
  id: string;
  shipment: Shipment;
  escalation?: EscalationRecord;
  facilityName: string;
  bookedSlot?: AppointmentSlot;
  exceptionType: 'escalation' | 'slot_miss' | 'bay_disruption' | 'transit_delay' | 'cutoff_risk';
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  title: string;
  summary: string;
  isResolved: boolean;
  delayMinutes: number;
}

interface EditableComms {
  driver: string;
  warehouse: string;
  customer: string;
  resolutionNote: string;
  selectedSlotId: string;
}

export const ExceptionResolver: React.FC<Props> = ({
  facilities,
  docks,
  slots,
  shipments,
  escalations,
  currentUid,
  isAdmin,
  onOpenDriverChat,
  onOpenFacilitySchedule,
}) => {
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('open');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedExceptionId, setSelectedExceptionId] = useState<string | null>(null);
  const [managerNotesById, setManagerNotesById] = useState<Record<string, string>>({});
  const [plansById, setPlansById] = useState<Record<string, ExceptionResolutionPlan>>({});
  const [editableById, setEditableById] = useState<Record<string, EditableComms>>({});
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [executingAction, setExecutingAction] = useState<boolean>(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const facilityMap = useMemo(
    () => Object.fromEntries(facilities.map((f) => [f.facility_id, f])),
    [facilities]
  );

  const slotMap = useMemo(
    () => Object.fromEntries(slots.map((s) => [s.slot_id, s])),
    [slots]
  );

  const shipmentMap = useMemo(
    () => Object.fromEntries(shipments.map((s) => [s.shipment_id, s])),
    [shipments]
  );

  const dockByFacilityAndCode = useMemo(() => {
    const map: Record<string, Dock> = {};
    for (const d of docks) {
      map[`${d.facility_id}:${d.dock_code}`] = d;
    }
    return map;
  }, [docks]);

  // Build unified, live operational exception queue from Firestore escalations, shipments, slots & docks
  const exceptionItems = useMemo<OperationalExceptionItem[]>(() => {
    const items: OperationalExceptionItem[] = [];
    const coveredOpenShipmentIds = new Set<string>();

    // 1. All Escalation records (open + resolved)
    for (const esc of escalations) {
      const shp = shipmentMap[esc.shipment_id];
      if (!shp) continue;
      const fac = facilityMap[shp.destination_facility_id];
      const bookedSlot = shp.current_slot_id ? slotMap[shp.current_slot_id] : undefined;
      const isResolved = esc.status === 'resolved';
      if (!isResolved) coveredOpenShipmentIds.add(shp.shipment_id);

      items.push({
        id: `ESC:${esc.escalation_id}`,
        shipment: shp,
        escalation: esc,
        facilityName: fac?.facility_name || shp.destination_facility_id,
        bookedSlot,
        exceptionType: 'escalation',
        severity: esc.severity,
        title: `Escalation · ${esc.trigger_reason.replace(/_/g, ' ')}`,
        summary: esc.summary,
        isResolved,
        delayMinutes: shp.delay_minutes || 0,
      });
    }

    // 2. Live operational exceptions on active shipments without an open escalation
    for (const shp of shipments) {
      if (coveredOpenShipmentIds.has(shp.shipment_id)) continue;
      if (['completed', 'cancelled', 'no_show'].includes(shp.current_status)) continue;

      const fac = facilityMap[shp.destination_facility_id];
      const facilityName = fac?.facility_name || shp.destination_facility_id;
      const bookedSlot = shp.current_slot_id ? slotMap[shp.current_slot_id] : undefined;
      const activeDock = shp.current_dock_code
        ? dockByFacilityAndCode[`${shp.destination_facility_id}:${shp.current_dock_code}`]
        : undefined;

      const delayMin = shp.delay_minutes || 0;
      const latestEtaMin = parseIstMinutes(shp.latest_eta_ts);
      const slotStartMin = bookedSlot ? parseIstMinutes(bookedSlot.slot_start_ts) : 0;

      // Priority A: Missed drop-off slot (RULE002 > 20m past slot start)
      if (
        bookedSlot &&
        !['unloading', 'at_gate'].includes(shp.current_status) &&
        slotStartMin > 0 &&
        latestEtaMin > slotStartMin + 20
      ) {
        const pastMin = latestEtaMin - slotStartMin;
        items.push({
          id: `SLOT_MISS:${shp.shipment_id}`,
          shipment: shp,
          facilityName,
          bookedSlot,
          exceptionType: 'slot_miss',
          severity: shp.priority_code === 'CRITICAL' || pastMin >= 60 ? 'CRITICAL' : 'HIGH',
          title: `Missed Drop-Off Slot (+${pastMin}m past ${formatIstTime(bookedSlot.slot_start_ts)})`,
          summary: `${shp.shipment_id} (${shp.driver_name}, ${shp.required_dock_type}) has revised ETA ${formatIstTime(shp.latest_eta_ts)} IST (+${delayMin}m delay), missing booked Bay ${bookedSlot.dock_code} (${formatIstTime(bookedSlot.slot_start_ts)}–${formatIstTime(bookedSlot.slot_end_ts)} IST) at ${facilityName}. Route: ${shp.gps_corridor || 'in transit'}.`,
          isResolved: false,
          delayMinutes: delayMin,
        });
        continue;
      }

      // Priority B: Assigned bay disruption (breakdown, maintenance, reduced capacity)
      const bayDisrupted =
        (bookedSlot && ['breakdown', 'maintenance', 'reduced_capacity'].includes(bookedSlot.slot_status)) ||
        (activeDock && activeDock.dock_status !== 'active');
      if (bayDisrupted) {
        const statusLabel =
          (bookedSlot && ['breakdown', 'maintenance', 'reduced_capacity'].includes(bookedSlot.slot_status)
            ? bookedSlot.slot_status
            : activeDock?.dock_status) || 'reduced_capacity';
        items.push({
          id: `BAY:${shp.shipment_id}`,
          shipment: shp,
          facilityName,
          bookedSlot,
          exceptionType: 'bay_disruption',
          severity: statusLabel === 'reduced_capacity' ? 'MEDIUM' : 'HIGH',
          title: `Bay ${shp.current_dock_code || '--'} ${statusLabel.replace(/_/g, ' ')}`,
          summary: `${shp.shipment_id} (${shp.driver_name}) is assigned to Bay ${shp.current_dock_code || '--'} at ${facilityName}, currently flagged ${statusLabel.replace(/_/g, ' ')}. ${bookedSlot?.event_note || 'Turnaround slowdown or reallocation check needed.'}`,
          isResolved: false,
          delayMinutes: delayMin,
        });
        continue;
      }

      // Priority C: Active transit delay (>= 30m or delayed status)
      if (delayMin >= 30 || shp.current_status === 'delayed') {
        items.push({
          id: `DELAY:${shp.shipment_id}`,
          shipment: shp,
          facilityName,
          bookedSlot,
          exceptionType: 'transit_delay',
          severity: delayMin >= 60 || shp.priority_code === 'CRITICAL' ? 'HIGH' : 'MEDIUM',
          title: `Transit Delay (+${delayMin}m)`,
          summary: `${shp.shipment_id} (${shp.driver_name}, ${shp.carrier_name || shp.carrier_id}) delayed +${delayMin}m on ${shp.gps_corridor || 'route'}. Original ETA ${formatIstTime(shp.original_eta_ts)} → Revised ${formatIstTime(shp.latest_eta_ts)} IST for ${facilityName}.`,
          isResolved: false,
          delayMinutes: delayMin,
        });
      }
    }

    const sevWeight = (s: OperationalExceptionItem['severity']) =>
      s === 'CRITICAL' ? 3 : s === 'HIGH' ? 2 : 1;

    return items.sort((a, b) => {
      if (a.isResolved !== b.isResolved) return a.isResolved ? 1 : -1;
      if (sevWeight(b.severity) !== sevWeight(a.severity)) return sevWeight(b.severity) - sevWeight(a.severity);
      return b.delayMinutes - a.delayMinutes;
    });
  }, [escalations, shipments, shipmentMap, facilityMap, slotMap, dockByFacilityAndCode]);

  const counts = useMemo(() => {
    const open = exceptionItems.filter((i) => !i.isResolved);
    return {
      open: open.length,
      critical: open.filter((i) => i.severity === 'CRITICAL').length,
      escalations: open.filter((i) => i.exceptionType === 'escalation').length,
      delays: open.filter((i) => i.exceptionType !== 'escalation').length,
      resolved: exceptionItems.filter((i) => i.isResolved).length,
      plansReady: Object.keys(plansById).length,
    };
  }, [exceptionItems, plansById]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return exceptionItems.filter((item) => {
      if (queueFilter === 'open' && item.isResolved) return false;
      if (queueFilter === 'critical' && (item.isResolved || item.severity !== 'CRITICAL')) return false;
      if (queueFilter === 'escalations' && (item.isResolved || item.exceptionType !== 'escalation')) return false;
      if (queueFilter === 'delays' && (item.isResolved || item.exceptionType === 'escalation')) return false;
      if (queueFilter === 'resolved' && !item.isResolved) return false;

      if (!q) return true;
      const haystack = [
        item.shipment.shipment_id,
        item.shipment.carrier_name || '',
        item.shipment.carrier_id || '',
        item.shipment.driver_name,
        item.shipment.registration_number || '',
        item.facilityName,
        item.shipment.current_dock_code || '',
        item.title,
        item.summary,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [exceptionItems, queueFilter, searchQuery]);

  const selectedItem = useMemo(() => {
    if (selectedExceptionId) {
      const found = exceptionItems.find((i) => i.id === selectedExceptionId);
      if (found) return found;
    }
    return filteredItems[0] || exceptionItems[0] || null;
  }, [selectedExceptionId, exceptionItems, filteredItems]);

  const activePlan = selectedItem ? plansById[selectedItem.id] : undefined;
  const activeEditable = selectedItem ? editableById[selectedItem.id] : undefined;

  const generateResolutionWithModel = async (item: OperationalExceptionItem) => {
    setGeneratingId(item.id);
    setModelError(null);
    setActionBanner(null);

    const requestBody = JSON.stringify({
      exceptionType: item.exceptionType,
      severity: item.severity,
      summary: item.summary,
      shipment: item.shipment,
      escalation: item.escalation || null,
      slots,
      facilities,
      docks,
      allShipments: shipments,
      managerNotes: managerNotesById[item.id] || '',
      forceRegenerate: Boolean(plansById[item.id]),
    });

    const callOnce = async () => {
      const res = await fetch('/api/resolve-exception', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        body: requestBody,
      });
      const rawText = await res.text();
      const trimmed = rawText.trim().toLowerCase();
      const isHtml =
        trimmed.startsWith('<!doctype') ||
        trimmed.startsWith('<html') ||
        trimmed.includes('<head>');
      return { res, rawText, isHtml };
    };

    try {
      let result = await callOnce();
      if (result.isHtml) {
        await new Promise((r) => setTimeout(r, 1800));
        result = await callOnce();
      }

      if (result.isHtml) {
        throw new Error(
          'Resolution service was temporarily warming up. Please tap Generate Resolution Plan again.'
        );
      }

      let data: (ExceptionResolutionPlan & { error?: string; upstreamStatus?: number; retryable?: boolean }) | null = null;
      try {
        data = result.rawText
          ? (JSON.parse(result.rawText) as ExceptionResolutionPlan & {
              error?: string;
              upstreamStatus?: number;
              retryable?: boolean;
            })
          : null;
      } catch {
        throw new Error(`Unexpected response from resolution service (HTTP ${result.res.status}). Please retry.`);
      }

      // One polite automatic retry if all upstream pools hit a brief 503 demand spike
      if (!result.res.ok && data?.retryable && (data.upstreamStatus === 503 || data.upstreamStatus === 504)) {
        await new Promise((r) => setTimeout(r, 2000));
        const retryResult = await callOnce();
        if (!retryResult.isHtml && retryResult.rawText) {
          try {
            const retryData = JSON.parse(retryResult.rawText) as ExceptionResolutionPlan & {
              error?: string;
              upstreamStatus?: number;
              retryable?: boolean;
            };
            result = retryResult;
            data = retryData;
          } catch {
            // Keep original error payload if retry response is unparseable
          }
        }
      }

      if (!result.res.ok || !data || data.error) {
        throw new Error(data?.error || `Model resolution request failed (HTTP ${result.res.status}).`);
      }

      setPlansById((prev) => ({ ...prev, [item.id]: data! }));
      setEditableById((prev) => ({
        ...prev,
        [item.id]: {
          driver: data!.stakeholder_comms.driver_message,
          warehouse: data!.stakeholder_comms.warehouse_message,
          customer: data!.stakeholder_comms.customer_message,
          resolutionNote: `${data!.recommended_strategy} — ${data!.root_cause}`.slice(0, 480),
          selectedSlotId: data!.recommended_slot_id || '',
        },
      }));
    } catch (err) {
      setModelError(err instanceof Error ? err.message : 'Unable to generate resolution plan.');
    } finally {
      setGeneratingId(null);
    }
  };

  const updateEditableField = (itemId: string, patch: Partial<EditableComms>) => {
    setEditableById((prev) => {
      const curr = prev[itemId] || {
        driver: '',
        warehouse: '',
        customer: '',
        resolutionNote: '',
        selectedSlotId: '',
      };
      return { ...prev, [itemId]: { ...curr, ...patch } };
    });
  };

  const handleApplyResolution = async (item: OperationalExceptionItem, alertsOnly = false) => {
    if (!isAdmin) {
      setActionBanner({
        tone: 'error',
        text: 'Only Operations Manager accounts can commit dock reassignments and resolve escalations.',
      });
      return;
    }
    const edits = editableById[item.id];
    if (!edits) return;

    setExecutingAction(true);
    setActionBanner(null);

    try {
      const completedActions: string[] = [];

      // 1. Optional atomic dock slot reassignment
      if (!alertsOnly && edits.selectedSlotId) {
        const targetSlot = slotMap[edits.selectedSlotId];
        if (!targetSlot || targetSlot.slot_status !== 'open') {
          throw new Error(
            `Selected slot ${edits.selectedSlotId} is no longer open. Regenerate the plan or pick another open bay.`
          );
        }
        const booking = await commitAtomicSlotBooking({
          slotId: edits.selectedSlotId,
          shipmentId: item.shipment.shipment_id,
          driverId: item.shipment.driver_id,
          uid: currentUid,
          mode: 'confirm',
          etaSource: 'ops_override',
          silentNotification: true,
        });
        if (!booking.success) {
          throw new Error(booking.conflictReason || 'Could not commit slot reassignment due to a booking conflict.');
        }
        completedActions.push(
          `booked Bay ${booking.slotCode || targetSlot.dock_code} (${booking.slotWindow || formatIstTime(targetSlot.slot_start_ts)})`
        );
      }

      // 2. Resolve linked escalation if open
      if (!alertsOnly && item.escalation && item.escalation.status !== 'resolved') {
        const note =
          edits.resolutionNote.trim() ||
          'Operations Manager approved model-recommended resolution plan and dispatched stakeholder updates.';
        await resolveEscalationRecord(item.escalation.escalation_id, note, item.shipment.shipment_id, currentUid);
        completedActions.push(`resolved ${item.escalation.escalation_id}`);
      }

      // 3. Dispatch tailored stakeholder push alerts
      const alertJobs: Promise<void>[] = [];
      if (edits.driver.trim()) {
        alertJobs.push(
          dispatchPushNotification({
            audience: 'driver',
            recipient_id: currentUid,
            shipment_id: item.shipment.shipment_id,
            category: 'schedule_change',
            title: `Ops Resolution — ${item.shipment.shipment_id}`,
            message: edits.driver.trim(),
            created_by_uid: currentUid,
          })
        );
      }
      if (edits.warehouse.trim()) {
        alertJobs.push(
          dispatchPushNotification({
            audience: 'warehouse',
            recipient_id: currentUid,
            shipment_id: item.shipment.shipment_id,
            category: 'schedule_change',
            title: `Dock Action — ${item.shipment.shipment_id}`,
            message: edits.warehouse.trim(),
            created_by_uid: currentUid,
          })
        );
      }
      if (edits.customer.trim()) {
        alertJobs.push(
          dispatchPushNotification({
            audience: 'customer',
            recipient_id: currentUid,
            shipment_id: item.shipment.shipment_id,
            category: 'delay_alert',
            title: `Delivery Schedule Update — ${item.shipment.shipment_id}`,
            message: edits.customer.trim(),
            created_by_uid: currentUid,
          })
        );
      }
      await Promise.all(alertJobs);
      if (alertJobs.length > 0) {
        completedActions.push(`sent ${alertJobs.length} stakeholder alert${alertJobs.length === 1 ? '' : 's'}`);
      }

      setActionBanner({
        tone: 'success',
        text: `Applied resolution for ${item.shipment.shipment_id}: ${completedActions.join(', ')}.`,
      });
    } catch (err) {
      setActionBanner({
        tone: 'error',
        text: formatFirestoreErrorMessage(err, 'Failed to execute resolution action.'),
      });
    } finally {
      setExecutingAction(false);
    }
  };

  const severityTextClass = (sev: 'CRITICAL' | 'HIGH' | 'MEDIUM') => {
    if (sev === 'CRITICAL') return 'text-red-700 font-semibold';
    if (sev === 'HIGH') return 'text-amber-700 font-semibold';
    return 'text-slate-700 font-medium';
  };

  const actionTypeLabel = (t: ExceptionResolutionPlan['action_type']) => {
    switch (t) {
      case 'reassign_slot':
        return 'Dock Slot Reassignment';
      case 'coordinator_override':
        return 'Operations Manager Override';
      case 'stagger_arrival':
        return 'Staggered Arrival Wave';
      case 'reroute_facility':
        return 'Alternate Hub Reroute';
      default:
        return 'Notify & Monitor';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Operations Exception Resolution Center
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Model-assisted root-cause analysis, verified open-bay matching, and stakeholder dispatch for active exceptions · 4 Aug 2026 (IST)
          </p>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Open Exceptions</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1.5 ${
              counts.open > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {counts.open}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {counts.critical} critical · {counts.escalations} human escalations
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Slot &amp; Delay Risks</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5">
            {counts.delays}
          </p>
          <p className="text-xs text-slate-500 mt-1">Missed windows, bay disruptions &amp; delays</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Model Plans Drafted</p>
          <p className="text-2xl font-bold text-blue-700 font-mono tabular-nums mt-1.5">
            {counts.plansReady}
          </p>
          <p className="text-xs text-slate-500 mt-1">Grounded in live Firestore dock rules</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Resolved Escalations</p>
          <p className="text-2xl font-bold text-emerald-700 font-mono tabular-nums mt-1.5">
            {counts.resolved}
          </p>
          <p className="text-xs text-slate-500 mt-1">Audit trail preserved in Firestore</p>
        </div>
      </div>

      {actionBanner && (
        <div
          className={`p-4 rounded-xl border text-xs flex items-center justify-between gap-4 ${
            actionBanner.tone === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : 'bg-red-50 border-red-200 text-red-950'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionBanner.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
            )}
            <span>{actionBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            aria-label="Dismiss status message"
            className="p-1 text-slate-500 hover:text-slate-900 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Split: 5 cols Queue / 7 cols Model Resolution Workbench */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Live Exception Queue */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
                <h2 className="text-sm font-bold text-slate-900">Exception Queue</h2>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {filteredItems.length} item{filteredItems.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
              {(
                [
                  { id: 'open', label: `Open (${counts.open})` },
                  { id: 'critical', label: `Critical (${counts.critical})` },
                  { id: 'escalations', label: `Escalations (${counts.escalations})` },
                  { id: 'delays', label: `Delays (${counts.delays})` },
                  { id: 'resolved', label: `Resolved (${counts.resolved})` },
                ] as Array<{ id: QueueFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setQueueFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    queueFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search shipment #, carrier name, driver, or bay..."
                aria-label="Search exceptions by shipment number or carrier name"
                className="w-full pl-8 pr-8 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear exception search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <div className="p-8 text-center">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-900">No exceptions in this view</p>
              <p className="text-xs text-slate-500 mt-1">
                Switch filter tabs or clear your search term to inspect other operational events.
              </p>
              <button
                type="button"
                onClick={() => {
                  setQueueFilter('open');
                  setSearchQuery('');
                }}
                className="mt-4 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
              >
                Show All Open
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[760px] overflow-y-auto">
              {filteredItems.map((item) => {
                const isSelected = selectedItem?.id === item.id;
                const hasPlan = Boolean(plansById[item.id]);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedExceptionId(item.id);
                      setModelError(null);
                      setActionBanner(null);
                    }}
                    className={`w-full text-left px-5 py-4 transition-colors block ${
                      isSelected ? 'bg-blue-50/75' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {item.shipment.shipment_id} · {item.shipment.driver_name}
                      </span>
                      <span className={item.isResolved ? 'text-emerald-700 font-semibold' : severityTextClass(item.severity)}>
                        {item.isResolved ? 'Resolved' : item.severity}
                      </span>
                    </div>

                    <p className="text-xs font-semibold text-slate-800 mt-1">{item.title}</p>
                    <p className="text-xs text-slate-600 mt-1 line-clamp-2 leading-relaxed">{item.summary}</p>

                    <div className="flex items-center justify-between gap-2 mt-2 text-[11px] text-slate-500">
                      <span className="truncate">
                        {item.shipment.carrier_name || item.shipment.carrier_id} · {item.facilityName} · ETA{' '}
                        <span className="font-mono tabular-nums">{formatIstTime(item.shipment.latest_eta_ts)}</span>
                      </span>
                      {hasPlan && (
                        <span className="text-blue-700 font-semibold whitespace-nowrap shrink-0">
                          Plan ready
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Model Resolution Workbench */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          {!selectedItem ? (
            <div className="p-10 text-center">
              <p className="text-sm font-semibold text-slate-900">Select an exception to analyze</p>
              <p className="text-xs text-slate-500 mt-1">
                Pick any active escalation, missed dock slot, or delay from the queue to generate a model-backed resolution plan.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {/* Selected Exception Brief */}
              <div className="p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-semibold text-slate-900">
                        {selectedItem.shipment.shipment_id}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={selectedItem.isResolved ? 'text-emerald-700 font-semibold' : severityTextClass(selectedItem.severity)}>
                        {selectedItem.isResolved ? 'Resolved' : `${selectedItem.severity} Priority Exception`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{selectedItem.shipment.carrier_name || selectedItem.shipment.carrier_id}</span>
                    </div>
                    <h2 className="text-lg font-bold text-slate-900 mt-1">{selectedItem.title}</h2>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenFacilitySchedule(selectedItem.shipment.destination_facility_id)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <CalendarClock className="w-3.5 h-3.5 text-blue-700" />
                      <span>Dock Board</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenDriverChat(selectedItem.shipment.shipment_id)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Mic className="w-3.5 h-3.5 text-slate-600" />
                      <span>Driver Cab</span>
                    </button>
                  </div>
                </div>

                <p className="text-xs text-slate-700 leading-relaxed">{selectedItem.summary}</p>

                {/* Operational Facts Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
                  <div>
                    <p className="text-slate-500">Driver &amp; Truck</p>
                    <p className="font-semibold text-slate-900 mt-0.5">{selectedItem.shipment.driver_name}</p>
                    <p className="text-slate-500 font-mono text-[11px]">
                      {selectedItem.shipment.registration_number || selectedItem.shipment.vehicle_id}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Cargo &amp; Bay Req.</p>
                    <p className="font-semibold text-slate-900 mt-0.5">{selectedItem.shipment.required_dock_type} Bay</p>
                    <p className="text-slate-500 truncate">{selectedItem.shipment.cargo_type || 'FTL Cargo'}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">ETA Shift (IST)</p>
                    <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                      {formatIstTime(selectedItem.shipment.original_eta_ts)} →{' '}
                      <span className={selectedItem.delayMinutes > 0 ? 'text-red-700' : 'text-emerald-700'}>
                        {formatIstTime(selectedItem.shipment.latest_eta_ts)}
                      </span>
                    </p>
                    <p className="text-slate-500 font-mono tabular-nums text-[11px]">
                      {selectedItem.delayMinutes > 0 ? `+${selectedItem.delayMinutes} min delay` : 'On schedule'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Current Dock Slot</p>
                    <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                      {selectedItem.bookedSlot
                        ? `${selectedItem.bookedSlot.dock_code} · ${formatIstTime(selectedItem.bookedSlot.slot_start_ts)}–${formatIstTime(selectedItem.bookedSlot.slot_end_ts)}`
                        : 'Unassigned'}
                    </p>
                    <p className="text-slate-500 truncate">{selectedItem.facilityName}</p>
                  </div>
                </div>

                {/* Manager Guidance + Generate Resolution CTA */}
                <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <input
                    type="text"
                    value={managerNotesById[selectedItem.id] || ''}
                    onChange={(e) =>
                      setManagerNotesById((prev) => ({ ...prev, [selectedItem.id]: e.target.value }))
                    }
                    placeholder="Optional manager constraints (e.g., protect 21:00 pickup cutoff, keep cold chain)..."
                    className="flex-1 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                  />
                  <button
                    type="button"
                    disabled={generatingId === selectedItem.id}
                    onClick={() => void generateResolutionWithModel(selectedItem)}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${generatingId === selectedItem.id ? 'animate-spin' : ''}`}
                    />
                    <span>
                      {generatingId === selectedItem.id
                        ? 'Analyzing Live Dock Grid...'
                        : activePlan
                        ? 'Regenerate Resolution'
                        : 'Generate Resolution Plan'}
                    </span>
                  </button>
                </div>

                {modelError && (
                  <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900 flex items-center justify-between gap-3">
                    <span>{modelError}</span>
                    <button
                      type="button"
                      onClick={() => void generateResolutionWithModel(selectedItem)}
                      className="px-3 py-1 bg-red-700 hover:bg-red-800 text-white font-semibold rounded-md whitespace-nowrap shrink-0"
                    >
                      Retry
                    </button>
                  </div>
                )}
              </div>

              {/* Loading Skeleton State */}
              {generatingId === selectedItem.id && !activePlan && (
                <div className="p-6 space-y-4">
                  <div className="h-4 w-48 bg-slate-100 rounded" />
                  <div className="h-3 w-full bg-slate-100 rounded" />
                  <div className="h-3 w-5/6 bg-slate-100 rounded" />
                  <div className="grid grid-cols-3 gap-3 pt-2">
                    <div className="h-14 bg-slate-100 rounded-lg" />
                    <div className="h-14 bg-slate-100 rounded-lg" />
                    <div className="h-14 bg-slate-100 rounded-lg" />
                  </div>
                </div>
              )}

              {/* Empty pre-generation prompt */}
              {!activePlan && generatingId !== selectedItem.id && (
                <div className="p-8 text-center">
                  <Clock className="w-5 h-5 text-blue-700 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-slate-900">
                    Ready to generate a model-backed resolution plan
                  </p>
                  <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
                    The system will evaluate compatible open bays, facility rules (RULE001–RULE006), maintenance lockouts, and pickup cutoffs to draft an executable resolution and stakeholder alerts.
                  </p>
                </div>
              )}

              {/* Generated Model Resolution Output */}
              {activePlan && activeEditable && (
                <div className="divide-y divide-slate-100">
                  {/* Diagnosis & Executive Strategy */}
                  <div className="p-6 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-semibold text-blue-700">
                        {actionTypeLabel(activePlan.action_type)}
                      </span>
                      <span className="font-mono tabular-nums">
                        Confidence: {activePlan.confidence}
                        {activePlan.estimated_wait_reduction_min > 0
                          ? ` · Est. wait saved ${activePlan.estimated_wait_reduction_min}m`
                          : ''}{' '}
                        · Model: {activePlan.model_used}
                      </span>
                    </div>

                    <h3 className="text-base font-bold text-slate-900">
                      {activePlan.recommended_strategy}
                    </h3>

                    <p className="text-xs text-slate-700 leading-relaxed">
                      <span className="font-semibold text-slate-900">Root Cause:</span> {activePlan.root_cause}
                    </p>
                  </div>

                  {/* Verified Open Slot Reassignment Selector */}
                  {activePlan.verified_feasible_slots.length > 0 && (
                    <div className="p-6 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs font-bold text-slate-900">
                          Verified Open {selectedItem.shipment.required_dock_type} Slots (RULE001 Compliant)
                        </h4>
                        {activeEditable.selectedSlotId && (
                          <button
                            type="button"
                            onClick={() => updateEditableField(selectedItem.id, { selectedSlotId: '' })}
                            className="text-xs text-slate-500 hover:text-slate-900"
                          >
                            Clear slot selection
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {activePlan.verified_feasible_slots.map((opt) => {
                          const isPicked = activeEditable.selectedSlotId === opt.slot.slot_id;
                          const isModelTop = activePlan.recommended_slot_id === opt.slot.slot_id;
                          return (
                            <button
                              key={opt.slot.slot_id}
                              type="button"
                              onClick={() =>
                                updateEditableField(selectedItem.id, { selectedSlotId: opt.slot.slot_id })
                              }
                              className={`text-left p-3 rounded-lg border transition-colors ${
                                isPicked
                                  ? 'bg-blue-50 border-blue-600'
                                  : 'bg-slate-50/60 border-slate-200 hover:border-slate-300'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                                  Bay {opt.slot.dock_code} · {formatIstTime(opt.slot.slot_start_ts)}–
                                  {formatIstTime(opt.slot.slot_end_ts)} IST
                                </span>
                                <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                                  {opt.wait_minutes}m wait
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-600 mt-1">
                                {isModelTop ? 'Model primary match · ' : ''}
                                {opt.reason}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Step-by-Step Execution Playbook */}
                  <div className="p-6 space-y-3">
                    <h4 className="text-xs font-bold text-slate-900">Execution Playbook</h4>
                    <ol className="space-y-2 text-xs text-slate-700 leading-relaxed">
                      {activePlan.step_by_step_plan.map((step, idx) => (
                        <li key={idx} className="flex items-start gap-2.5">
                          <span className="font-mono font-semibold text-slate-400 tabular-nums shrink-0">
                            {String(idx + 1).padStart(2, '0')}.
                          </span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>
                  </div>

                  {/* Rule Compliance & Alternative Fallbacks */}
                  <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
                    <div className="space-y-2">
                      <h4 className="font-bold text-slate-900">Rule Compliance Verification</h4>
                      <ul className="space-y-1.5 text-slate-600 leading-relaxed">
                        {activePlan.rule_compliance_notes.map((note, idx) => (
                          <li key={idx}>• {note}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="space-y-2">
                      <h4 className="font-bold text-slate-900">Fallback Alternatives</h4>
                      <div className="space-y-2">
                        {activePlan.alternative_options.map((alt, idx) => (
                          <div key={idx} className="space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-semibold text-slate-800">{alt.option_title}</p>
                              {alt.slot_id && slotMap[alt.slot_id]?.slot_status === 'open' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateEditableField(selectedItem.id, { selectedSlotId: alt.slot_id! })
                                  }
                                  className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
                                >
                                  Use Slot
                                </button>
                              )}
                            </div>
                            <p className="text-slate-600 leading-relaxed">{alt.tradeoff}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Editable Stakeholder Comms & Approve/Execute */}
                  <div className="p-6 space-y-4">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900">
                        Approve &amp; Dispatch Stakeholder Updates
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Review or edit the model-drafted alerts before committing to Firestore
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                      <label className="block space-y-1">
                        <span className="font-semibold text-slate-700">Driver Alert</span>
                        <textarea
                          rows={3}
                          value={activeEditable.driver}
                          onChange={(e) =>
                            updateEditableField(selectedItem.id, { driver: e.target.value })
                          }
                          className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="font-semibold text-slate-700">Warehouse Team</span>
                        <textarea
                          rows={3}
                          value={activeEditable.warehouse}
                          onChange={(e) =>
                            updateEditableField(selectedItem.id, { warehouse: e.target.value })
                          }
                          className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="font-semibold text-slate-700">Customer Update</span>
                        <textarea
                          rows={3}
                          value={activeEditable.customer}
                          onChange={(e) =>
                            updateEditableField(selectedItem.id, { customer: e.target.value })
                          }
                          className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                        />
                      </label>
                    </div>

                    {selectedItem.escalation && !selectedItem.isResolved && (
                      <label className="block space-y-1 text-xs">
                        <span className="font-semibold text-slate-700">
                          Escalation Resolution Note ({selectedItem.escalation.escalation_id})
                        </span>
                        <input
                          type="text"
                          value={activeEditable.resolutionNote}
                          onChange={(e) =>
                            updateEditableField(selectedItem.id, { resolutionNote: e.target.value })
                          }
                          className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                        />
                      </label>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <p className="text-xs text-slate-500">
                        {!isAdmin
                          ? 'Sign in with an Operations Manager account to apply dock changes.'
                          : activeEditable.selectedSlotId
                          ? `Will book ${slotMap[activeEditable.selectedSlotId]?.dock_code || activeEditable.selectedSlotId} (${formatIstTime(slotMap[activeEditable.selectedSlotId]?.slot_start_ts)} IST)${selectedItem.escalation && !selectedItem.isResolved ? ', close escalation,' : ''} and dispatch alerts.`
                          : selectedItem.escalation && !selectedItem.isResolved
                          ? `Will close ${selectedItem.escalation.escalation_id} and dispatch alerts.`
                          : 'Will dispatch driver, warehouse, and customer alerts.'}
                      </p>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={!isAdmin || executingAction}
                          onClick={() => void handleApplyResolution(selectedItem, true)}
                          className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                        >
                          <Send className="w-3.5 h-3.5 text-slate-600" />
                          <span>Send Alerts Only</span>
                        </button>

                        <button
                          type="button"
                          disabled={!isAdmin || executingAction}
                          onClick={() => void handleApplyResolution(selectedItem, false)}
                          className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            {executingAction
                              ? 'Applying...'
                              : activeEditable.selectedSlotId
                              ? 'Book Slot & Apply Resolution'
                              : 'Apply Resolution & Notify'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
