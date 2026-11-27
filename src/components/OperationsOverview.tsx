import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Building2, CheckCircle2, Clock, Search, Truck, X, Zap } from 'lucide-react';
import {
  AppointmentSlot,
  DriverRating,
  EscalationRecord,
  Facility,
  PushNotification,
  Shipment,
} from '../types/logistics';
import { formatIstTime, getShipmentDirection, parseIstMinutes } from '../lib/schedulingEngine';
import { formatFirestoreErrorMessage } from '../firebase';
import {
  executeOneClickScheduleAll,
  resolveEscalationRecord,
  updateShipmentLifecycle,
} from '../services/firestoreService';

interface Props {
  facilities: Facility[];
  shipments: Shipment[];
  slots: AppointmentSlot[];
  escalations: EscalationRecord[];
  notifications: PushNotification[];
  ratings: DriverRating[];
  currentUid: string;
  isAdmin: boolean;
  onNavigate: (tab: string) => void;
  onOpenAddWarehouse?: () => void;
}

export const OperationsOverview: React.FC<Props> = ({
  facilities,
  shipments,
  slots,
  escalations,
  notifications,
  ratings,
  currentUid,
  isAdmin,
  onNavigate,
  onOpenAddWarehouse,
}) => {
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [facilityFilter, setFacilityFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [schedulingAll, setSchedulingAll] = useState(false);
  const [scheduleBanner, setScheduleBanner] = useState<string | null>(null);

  const filteredShipments = useMemo(
    () =>
      facilityFilter === 'ALL'
        ? shipments
        : shipments.filter(
            (s) => s.destination_facility_id === facilityFilter || s.origin_facility_id === facilityFilter
          ),
    [shipments, facilityFilter]
  );

  const metrics = useMemo(() => {
    const active = filteredShipments.filter((s) => !['completed', 'cancelled', 'no_show'].includes(s.current_status));
    const delayed = active.filter((s) => (s.delay_minutes || 0) >= 30 || s.current_status === 'delayed');
    const atDockOrGate = active.filter((s) => s.current_status === 'unloading' || s.current_status === 'at_gate');
    const openEscalations = escalations.filter((e) => e.status !== 'resolved');

    const facSlots = facilityFilter === 'ALL' ? slots : slots.filter((sl) => sl.facility_id === facilityFilter);
    const usableSlots = facSlots.filter((sl) => !['breakdown', 'maintenance', 'blocked'].includes(sl.slot_status));
    const bookedSlots = usableSlots.filter((sl) => ['confirmed', 'in_progress', 'held', 'completed'].includes(sl.slot_status));
    const utilizationPct = usableSlots.length ? Math.round((bookedSlots.length / usableSlots.length) * 100) : 0;

    const avgTurnaround =
      active.length > 0
        ? Math.round(active.reduce((sum, s) => sum + (s.unload_duration_min || 58), 0) / active.length)
        : 58;

    const avgRating =
      ratings.length > 0
        ? (ratings.reduce((sum, r) => sum + r.overall_score, 0) / ratings.length).toFixed(2)
        : '4.68';

    return {
      activeCount: active.length,
      delayedCount: delayed.length,
      atDockOrGateCount: atDockOrGate.length,
      openEscalationCount: openEscalations.length,
      utilizationPct,
      avgTurnaround,
      avgRating,
    };
  }, [filteredShipments, slots, escalations, ratings, facilityFilter]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchesShipmentSearch = (s: Shipment, q: string) =>
    s.shipment_id.toLowerCase().includes(q) ||
    (s.carrier_name || '').toLowerCase().includes(q) ||
    (s.carrier_id || '').toLowerCase().includes(q) ||
    s.driver_name.toLowerCase().includes(q) ||
    (s.registration_number || '').toLowerCase().includes(q) ||
    (s.customer_name || '').toLowerCase().includes(q);

  const turnaroundRows = useMemo(() => {
    const base = normalizedQuery
      ? filteredShipments.filter((s) => matchesShipmentSearch(s, normalizedQuery))
      : filteredShipments.filter((s) =>
          ['unloading', 'at_gate', 'out_for_delivery', 'delayed', 'escalated'].includes(s.current_status)
        );
    return [...base].sort((a, b) => parseIstMinutes(a.latest_eta_ts) - parseIstMinutes(b.latest_eta_ts));
  }, [filteredShipments, normalizedQuery]);

  const shipmentById = useMemo(
    () => Object.fromEntries(shipments.map((s) => [s.shipment_id, s])),
    [shipments]
  );

  const filteredEscalations = useMemo(() => {
    if (!normalizedQuery) return escalations;
    return escalations.filter((esc) => {
      const linked = shipmentById[esc.shipment_id];
      if (linked && matchesShipmentSearch(linked, normalizedQuery)) return true;
      return (
        esc.shipment_id.toLowerCase().includes(normalizedQuery) ||
        esc.driver_id.toLowerCase().includes(normalizedQuery) ||
        esc.summary.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [escalations, shipmentById, normalizedQuery]);

  const handleResolveEscalation = async (esc: EscalationRecord) => {
    const note =
      resolutionNotes[esc.escalation_id]?.trim() ||
      'Coordinator approved manual dock window override and notified driver & customer.';
    setBusyId(esc.escalation_id);
    try {
      await resolveEscalationRecord(esc.escalation_id, note, esc.shipment_id, currentUid);
    } catch (err) {
      setScheduleBanner(`Unable to resolve escalation: ${formatFirestoreErrorMessage(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleLifecycleStep = async (shp: Shipment, nextStatus: 'at_gate' | 'unloading' | 'completed' | 'out_for_delivery') => {
    setBusyId(shp.shipment_id);
    try {
      await updateShipmentLifecycle({ shipment: shp, newStatus: nextStatus, uid: currentUid });
    } catch (err) {
      setScheduleBanner(`Unable to update ${shp.shipment_id}: ${formatFirestoreErrorMessage(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  const statusColor = (status: string) => {
    if (status === 'unloading' || status === 'completed') return 'text-emerald-700 font-semibold';
    if (status === 'escalated' || status === 'delayed') return 'text-red-700 font-semibold';
    if (status === 'at_gate' || status === 'out_for_delivery') return 'text-blue-700 font-semibold';
    return 'text-slate-600';
  };

  const handleOneClickScheduleAll = async () => {
    setSchedulingAll(true);
    setScheduleBanner(null);
    try {
      const summary = await executeOneClickScheduleAll({
        scope: facilityFilter,
        facilities,
        shipments,
        slots,
        uid: currentUid,
      });
      const scopeLabel =
        facilityFilter === 'ALL'
          ? `all ${summary.facilitiesProcessed} warehouses`
          : facilities.find((f) => f.facility_id === facilityFilter)?.facility_name || facilityFilter;
      setScheduleBanner(
        `1-Click Schedule complete for ${scopeLabel}: ${summary.inboundScheduled} inbound (TO) + ${summary.outboundScheduled} outbound (FROM) slots committed atomically, ${summary.unchangedCount + summary.lockedCount} kept optimal/active, ${summary.escalatedCount} escalated.`
      );
    } catch (err) {
      setScheduleBanner(`Scheduling error: ${formatFirestoreErrorMessage(err)}`);
    } finally {
      setSchedulingAll(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Facility filter bar + One-Click Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Live Operations &amp; Dock Turnaround Monitor
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Real-time inbound &amp; outbound turnaround across {facilities.length} active warehouse{facilities.length === 1 ? '' : 's'} · 4 Aug 2026 (IST)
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
              disabled={schedulingAll}
              onClick={() => void handleOneClickScheduleAll()}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>
                {schedulingAll
                  ? 'Scheduling To & From...'
                  : facilityFilter === 'ALL'
                  ? '1-Click Schedule All (To & From)'
                  : '1-Click Schedule Selected Warehouse'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Dynamic Warehouse Filter Tabs + Shipment / Carrier Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => setFacilityFilter('ALL')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              facilityFilter === 'ALL' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All Warehouses ({facilities.length})
          </button>
          {facilities.map((f) => (
            <button
              key={f.facility_id}
              type="button"
              onClick={() => setFacilityFilter(f.facility_id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                facilityFilter === f.facility_id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f.facility_name}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search shipment # or carrier name..."
            aria-label="Search by shipment number or carrier name"
            className="w-full pl-8 pr-8 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear shipment search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {scheduleBanner && (
        <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-950 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-blue-700 shrink-0" />
            <span>{scheduleBanner}</span>
          </div>
          <button type="button" onClick={() => setScheduleBanner(null)} className="text-blue-700 hover:text-blue-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Active Loads</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5">{metrics.activeCount}</p>
          <p className="text-xs text-slate-500 mt-1">
            {metrics.atDockOrGateCount} at gate or dock · {metrics.delayedCount} delayed
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Dock Utilisation</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5">{metrics.utilizationPct}%</p>
          <p className="text-xs text-slate-500 mt-1">Against usable bays today</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Avg Turnaround</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5">{metrics.avgTurnaround} min</p>
          <p className="text-xs text-slate-500 mt-1">Gate-in to unload release</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Human Escalations</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1.5 ${
              metrics.openEscalationCount > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {metrics.openEscalationCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">Open guardrail hand-offs</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 col-span-2 lg:col-span-1">
          <p className="text-xs font-medium text-slate-500">Fleet Satisfaction</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5">{metrics.avgRating} / 5.0</p>
          <p className="text-xs text-slate-500 mt-1">Across {ratings.length} rated trips</p>
        </div>
      </div>

      {/* Main 2-column operational split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Live Loading Dock Turnaround Table */}
        <section className="xl:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {normalizedQuery ? 'Matching Shipments & Dock Turnaround' : 'Active Dock Turnaround & Arrival Queue'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {normalizedQuery ? (
                  <>
                    <span className="font-mono tabular-nums font-semibold text-slate-700">{turnaroundRows.length}</span>{' '}
                    shipment{turnaroundRows.length === 1 ? '' : 's'} matching &ldquo;{searchQuery.trim()}&rdquo; across all statuses
                  </>
                ) : (
                  'Advance truck stage to trigger automated customer push alerts and dock turnaround timers'
                )}
              </p>
            </div>
            <div className="flex items-center gap-3">
              {normalizedQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                >
                  Clear search
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('schedule')}
                className="text-xs font-semibold text-blue-700 hover:text-blue-900 flex items-center gap-1 whitespace-nowrap"
              >
                <span>Open Dock Gantt</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Shipment, Carrier &amp; Driver</th>
                  <th className="py-3 px-4">Bay / Type</th>
                  <th className="py-3 px-4 text-right">ETA (IST)</th>
                  <th className="py-3 px-4 text-right">Delay</th>
                  <th className="py-3 px-4">Stage</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {turnaroundRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 px-6 text-center">
                      <p className="text-sm font-semibold text-slate-900">
                        {normalizedQuery ? `No shipments found for "${searchQuery.trim()}"` : 'No active turnaround shipments'}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">
                        {normalizedQuery
                          ? 'Check the shipment number (e.g. SHP1005) or carrier name, or switch to All Warehouses.'
                          : 'Switch warehouse filters or dispatch a new shipment from Orders & Ratings.'}
                      </p>
                      {(normalizedQuery || facilityFilter !== 'ALL') && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setFacilityFilter('ALL');
                          }}
                          className="mt-3 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                        >
                          Reset Filters
                        </button>
                      )}
                    </td>
                  </tr>
                ) : (
                turnaroundRows.map((shp) => (
                  <tr key={shp.shipment_id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">{shp.shipment_id}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="font-medium text-slate-800">{shp.driver_name}</span>
                      </div>
                      <p className="text-slate-600 mt-0.5 font-medium">
                        {shp.carrier_name || shp.carrier_id}
                        <span aria-hidden="true" className="text-slate-300 mx-1.5">·</span>
                        <span className="font-normal text-slate-500">
                          {getShipmentDirection(shp) === 'outbound'
                            ? 'FROM Warehouse'
                            : getShipmentDirection(shp) === 'transfer'
                            ? 'Transfer (FROM → TO)'
                            : 'TO Warehouse'}{' '}
                          · {shp.customer_name} · {shp.priority_code}
                        </span>
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="font-mono font-semibold text-slate-900">
                        {shp.current_dock_code || 'Unassigned'}
                      </span>
                      <span className="text-slate-500"> · {shp.required_dock_type}</span>
                      <p className="text-slate-500 mt-0.5 truncate max-w-[160px]">{shp.gps_corridor}</p>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {formatIstTime(shp.latest_eta_ts)}
                      <div className="text-[11px] text-slate-500 font-sans">
                        {shp.eta_confidence || 'MED'} conf.
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                      {(shp.delay_minutes || 0) > 0 ? (
                        <span className="text-red-700 font-semibold">+{shp.delay_minutes}m</span>
                      ) : (shp.delay_minutes || 0) < 0 ? (
                        <span className="text-blue-700 font-semibold">{shp.delay_minutes}m</span>
                      ) : (
                        <span className="text-emerald-700">On time</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className={`capitalize ${statusColor(shp.current_status)}`}>
                        {shp.current_status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      {shp.current_status === 'delayed' || shp.current_status === 'in_transit' ? (
                        <button
                          type="button"
                          disabled={busyId === shp.shipment_id}
                          onClick={() => void handleLifecycleStep(shp, 'out_for_delivery')}
                          className="px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-md whitespace-nowrap disabled:opacity-50"
                        >
                          Mark Out for Delivery
                        </button>
                      ) : shp.current_status === 'out_for_delivery' ? (
                        <button
                          type="button"
                          disabled={busyId === shp.shipment_id}
                          onClick={() => void handleLifecycleStep(shp, 'at_gate')}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap disabled:opacity-50"
                        >
                          Gate Check-In
                        </button>
                      ) : shp.current_status === 'at_gate' ? (
                        <button
                          type="button"
                          disabled={busyId === shp.shipment_id}
                          onClick={() => void handleLifecycleStep(shp, 'unloading')}
                          className="px-2.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap disabled:opacity-50"
                        >
                          Dock In
                        </button>
                      ) : shp.current_status === 'unloading' ? (
                        <button
                          type="button"
                          disabled={busyId === shp.shipment_id}
                          onClick={() => void handleLifecycleStep(shp, 'completed')}
                          className="px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50 border border-emerald-200 rounded-md whitespace-nowrap disabled:opacity-50"
                        >
                          Complete Unload
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onNavigate('driver-chat')}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap"
                        >
                          Inspect Thread
                        </button>
                      )}
                    </td>
                  </tr>
                ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right column: Human Coordinator Escalation Queue + Recent Alerts */}
        <div className="xl:col-span-4 space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
                <h2 className="text-sm font-bold text-slate-900 truncate">Human Coordinator Hand-Off Queue</h2>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {filteredEscalations.filter((e) => e.status !== 'resolved').length} open
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('exceptions')}
                  className="text-xs font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
                >
                  Open Resolver
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {filteredEscalations.length === 0 ? (
                <div className="p-5 text-xs text-slate-500 text-center">
                  No escalations match &ldquo;{searchQuery.trim()}&rdquo;.
                </div>
              ) : (
              filteredEscalations.map((esc) => (
                <div key={esc.escalation_id} className="p-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-slate-900">
                      {esc.shipment_id} · {esc.driver_id}
                    </span>
                    <span
                      className={
                        esc.status === 'resolved'
                          ? 'text-emerald-700 font-semibold'
                          : esc.severity === 'CRITICAL'
                          ? 'text-red-700 font-semibold'
                          : 'text-amber-700 font-semibold'
                      }
                    >
                      {esc.status === 'resolved' ? 'Resolved' : `${esc.severity} · ${esc.trigger_reason.replace(/_/g, ' ')}`}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">{esc.summary}</p>
                  {esc.recommended_action && (
                    <p className="text-xs text-slate-500">
                      <span className="font-semibold text-slate-700">Suggested action:</span> {esc.recommended_action}
                    </p>
                  )}

                  {esc.status !== 'resolved' && isAdmin && (
                    <div className="pt-2 flex gap-2">
                      <input
                        type="text"
                        value={resolutionNotes[esc.escalation_id] || ''}
                        onChange={(e) =>
                          setResolutionNotes((prev) => ({ ...prev, [esc.escalation_id]: e.target.value }))
                        }
                        placeholder="Coordinator override / resolution note..."
                        className="flex-1 px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md"
                      />
                      <button
                        type="button"
                        disabled={busyId === esc.escalation_id}
                        onClick={() => void handleResolveEscalation(esc)}
                        className="px-3 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-md whitespace-nowrap disabled:opacity-50"
                      >
                        Approve &amp; Resolve
                      </button>
                    </div>
                  )}

                  {esc.status === 'resolved' && esc.resolution_note && (
                    <div className="flex items-start gap-1.5 text-xs text-emerald-800 pt-1">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{esc.resolution_note}</span>
                    </div>
                  )}
                </div>
              ))
              )}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-blue-700" />
                <h2 className="text-sm font-bold text-slate-900">Automated Push Dispatch Log</h2>
              </div>
              <span className="text-xs text-slate-500">{notifications.length} total</span>
            </div>
            <div className="divide-y divide-slate-100">
              {notifications.slice(0, 4).map((n) => (
                <div key={n.notification_id} className="px-5 py-3.5">
                  <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mb-0.5">
                    <span className="font-semibold text-slate-700 capitalize">{n.audience}</span>
                    <span aria-hidden="true">·</span>
                    <span>{n.category.replace(/_/g, ' ')}</span>
                  </div>
                  <p className="text-xs font-semibold text-slate-900">{n.title}</p>
                  <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">{n.message}</p>
                </div>
              ))}
            </div>
          </section>

          <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Truck className="w-5 h-5 text-blue-700 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-slate-900">Need to prove zero double-booking?</p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Launch the live 10-driver concurrency stress test against Firestore.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('governance')}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
            >
              Run Proof
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
