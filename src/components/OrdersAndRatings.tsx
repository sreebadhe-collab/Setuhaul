import React, { useMemo, useState } from 'react';
import { Building2, Plus, Search, Star, X, Zap } from 'lucide-react';
import {
  AppointmentSlot,
  DriverRating,
  Facility,
  OperationDirection,
  PriorityCode,
  Shipment,
} from '../types/logistics';
import { SEED_DRIVERS, SEED_VEHICLES } from '../data/seedData';
import { formatIstTime, getShipmentDirection } from '../lib/schedulingEngine';
import { formatFirestoreErrorMessage } from '../firebase';
import {
  createNewShipmentOrder,
  executeOneClickScheduleAll,
  submitDriverRating,
} from '../services/firestoreService';

interface Props {
  facilities: Facility[];
  slots: AppointmentSlot[];
  shipments: Shipment[];
  ratings: DriverRating[];
  currentUid: string;
  isAdmin: boolean;
  onOpenAddWarehouse?: () => void;
}

export const OrdersAndRatings: React.FC<Props> = ({
  facilities,
  slots,
  shipments,
  ratings,
  currentUid,
  isAdmin,
  onOpenAddWarehouse,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [ratingTarget, setRatingTarget] = useState<Shipment | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [schedulingAll, setSchedulingAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // New Order Form state (supports Inbound TO, Outbound FROM, and Transfer FROM -> TO)
  const [operationDirection, setOperationDirection] = useState<OperationDirection>('inbound');
  const [customerName, setCustomerName] = useState('');
  const [originCity, setOriginCity] = useState('Gurugram, HR');
  const [originFacility, setOriginFacility] = useState(facilities[0]?.facility_id || 'FAC001');
  const [destFacility, setDestFacility] = useState(facilities[0]?.facility_id || 'FAC001');
  const [destCity, setDestCity] = useState('Ahmedabad, GJ');
  const [cargoType, setCargoType] = useState('Industrial Spare Parts');
  const [dockType, setDockType] = useState<'Standard' | 'Reefer' | 'Heavy'>('Standard');
  const [priority, setPriority] = useState<PriorityCode>('HIGH');
  const [driverId, setDriverId] = useState(SEED_DRIVERS[0].driver_id);
  const [etaHhmm, setEtaHhmm] = useState('14:30');

  // New Rating Form state
  const [timeliness, setTimeliness] = useState(5);
  const [accuracy, setAccuracy] = useState(5);
  const [communication, setCommunication] = useState(5);
  const [csat, setCsat] = useState(5);
  const [ratingComment, setRatingComment] = useState('');

  const filteredShipments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return shipments.filter((s) => {
      if (statusFilter !== 'ALL' && s.current_status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.shipment_id.toLowerCase().includes(q) ||
        (s.carrier_name || '').toLowerCase().includes(q) ||
        (s.carrier_id || '').toLowerCase().includes(q) ||
        s.driver_name.toLowerCase().includes(q) ||
        (s.registration_number || '').toLowerCase().includes(q) ||
        (s.customer_name || '').toLowerCase().includes(q) ||
        (s.cargo_type || '').toLowerCase().includes(q) ||
        (s.origin_city || '').toLowerCase().includes(q) ||
        (s.destination_city || '').toLowerCase().includes(q) ||
        (s.gps_corridor || '').toLowerCase().includes(q)
      );
    });
  }, [shipments, searchTerm, statusFilter]);

  const driverLeaderboard = useMemo(() => {
    const map: Record<
      string,
      {
        driver_id: string;
        driver_name: string;
        count: number;
        timeliness: number;
        accuracy: number;
        csat: number;
        overall: number;
      }
    > = {};

    for (const r of ratings) {
      if (!map[r.driver_id]) {
        map[r.driver_id] = {
          driver_id: r.driver_id,
          driver_name: r.driver_name,
          count: 0,
          timeliness: 0,
          accuracy: 0,
          csat: 0,
          overall: 0,
        };
      }
      map[r.driver_id].count++;
      map[r.driver_id].timeliness += r.timeliness_score;
      map[r.driver_id].accuracy += r.accuracy_score;
      map[r.driver_id].csat += r.customer_satisfaction;
      map[r.driver_id].overall += r.overall_score;
    }

    return Object.values(map)
      .map((d) => ({
        ...d,
        timeliness: Number((d.timeliness / d.count).toFixed(1)),
        accuracy: Number((d.accuracy / d.count).toFixed(1)),
        csat: Number((d.csat / d.count).toFixed(1)),
        overall: Number((d.overall / d.count).toFixed(2)),
      }))
      .sort((a, b) => b.overall - a.overall);
  }, [ratings]);

  const getFacilityLabel = (facId?: string) => {
    if (!facId) return 'Warehouse';
    return facilities.find((f) => f.facility_id === facId)?.facility_name || facId;
  };

  const handleOpenOrderModal = () => {
    const firstId = facilities[0]?.facility_id || 'FAC001';
    const secondId = facilities[1]?.facility_id || firstId;
    if (!facilities.some((f) => f.facility_id === originFacility)) setOriginFacility(firstId);
    if (!facilities.some((f) => f.facility_id === destFacility)) setDestFacility(secondId);
    setShowOrderModal(true);
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim()) return;
    const drv = SEED_DRIVERS.find((d) => d.driver_id === driverId) || SEED_DRIVERS[0];
    const veh = SEED_VEHICLES.find((v) => v.carrier_id === drv.carrier_id) || SEED_VEHICLES[0];
    const resolvedOriginFac =
      operationDirection === 'inbound' ? undefined : originFacility || facilities[0]?.facility_id || 'FAC001';
    const resolvedDestFac =
      operationDirection === 'outbound'
        ? resolvedOriginFac || facilities[0]?.facility_id || 'FAC001'
        : destFacility || facilities[0]?.facility_id || 'FAC001';

    setSubmitting(true);
    try {
      const id = await createNewShipmentOrder({
        customer_name: customerName.trim(),
        operation_direction: operationDirection,
        origin_city: originCity.trim(),
        origin_facility_id: resolvedOriginFac,
        destination_facility_id: resolvedDestFac,
        destination_city: operationDirection === 'outbound' ? destCity.trim() : undefined,
        cargo_type: cargoType.trim(),
        required_dock_type: dockType,
        priority_code: priority,
        driver_id: drv.driver_id,
        driver_name: drv.driver_name,
        vehicle_id: veh.vehicle_id,
        registration_number: veh.registration_number,
        eta_hhmm: etaHhmm,
        facilities,
        uid: currentUid,
      });
      setShowOrderModal(false);
      setCustomerName('');
      setNotice(
        `Dispatched ${operationDirection} order ${id} to ${drv.driver_name} — click "1-Click Schedule All (To & From)" to assign dock bays automatically.`
      );
    } catch (err) {
      setNotice(`Could not create order: ${formatFirestoreErrorMessage(err)}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleScheduleAll = async () => {
    setSchedulingAll(true);
    setNotice(null);
    try {
      const summary = await executeOneClickScheduleAll({
        scope: 'ALL',
        facilities,
        shipments,
        slots,
        uid: currentUid,
      });
      setNotice(
        `1-Click Schedule complete across ${summary.facilitiesProcessed} warehouse(s): ${summary.inboundScheduled} inbound (TO) + ${summary.outboundScheduled} outbound (FROM) dock slot(s) committed atomically, ${summary.escalatedCount} escalated.`
      );
    } catch (err) {
      setNotice(`Scheduling failed: ${formatFirestoreErrorMessage(err)}`);
    } finally {
      setSchedulingAll(false);
    }
  };

  const handleSaveRating = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ratingTarget) return;
    setSubmitting(true);
    try {
      await submitDriverRating({
        shipment_id: ratingTarget.shipment_id,
        driver_id: ratingTarget.driver_id,
        driver_name: ratingTarget.driver_name,
        customer_name: ratingTarget.customer_name,
        timeliness_score: timeliness,
        accuracy_score: accuracy,
        communication_score: communication,
        customer_satisfaction: csat,
        comment: ratingComment.trim() || undefined,
        uid: currentUid,
      });
      setNotice(`Saved driver performance & customer satisfaction rating for ${ratingTarget.driver_name} (${ratingTarget.shipment_id}).`);
      setRatingTarget(null);
      setRatingComment('');
    } catch (err) {
      setNotice(`Could not save rating: ${formatFirestoreErrorMessage(err)}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Order History &amp; Driver Performance Ratings
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Inbound, outbound, and inter-warehouse orders across {facilities.length} warehouse{facilities.length === 1 ? '' : 's'} with 1-click To/From dock scheduling
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2.5">
            {onOpenAddWarehouse && (
              <button
                type="button"
                onClick={onOpenAddWarehouse}
                className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
              >
                <Building2 className="w-3.5 h-3.5 text-blue-700" />
                <span>Add Warehouse</span>
              </button>
            )}

            <button
              type="button"
              disabled={schedulingAll}
              onClick={() => void handleScheduleAll()}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <Zap className="w-3.5 h-3.5 text-amber-400" />
              <span>{schedulingAll ? 'Scheduling...' : '1-Click Schedule All (To & From)'}</span>
            </button>

            <button
              type="button"
              onClick={handleOpenOrderModal}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg flex items-center gap-2 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Dispatch To/From Order</span>
            </button>
          </div>
        )}
      </div>

      {notice && (
        <div className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-emerald-700 hover:text-emerald-950">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Order History Ledger */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search shipment #, carrier name, driver, or customer..."
              aria-label="Search orders by shipment number or carrier name"
              className="w-full pl-9 pr-8 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label="Clear order search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {['ALL', 'delayed', 'unloading', 'out_for_delivery', 'escalated', 'completed'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize whitespace-nowrap transition-colors ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'ALL' ? 'All Orders' : st.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                <th className="py-3 px-4">Order / Shipment</th>
                <th className="py-3 px-4">Carrier, Driver &amp; Vehicle</th>
                <th className="py-3 px-4">Route &amp; Cargo</th>
                <th className="py-3 px-4">Bay / Class</th>
                <th className="py-3 px-4 text-right">ETA (IST)</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Evaluate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredShipments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-6 text-center">
                    <p className="text-sm font-semibold text-slate-900">No matching orders found</p>
                    <p className="text-xs text-slate-500 mt-1">
                      Try another shipment number or carrier name, or reset the status filter.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchTerm('');
                        setStatusFilter('ALL');
                      }}
                      className="mt-3 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                    >
                      Clear Filters
                    </button>
                  </td>
                </tr>
              ) : (
              filteredShipments.map((s) => (
                <tr key={s.shipment_id} className="hover:bg-slate-50/70">
                  <td className="py-3.5 px-4">
                    <span className="font-mono font-bold text-slate-900">{s.shipment_id}</span>
                    <div className="text-slate-500 mt-0.5">{s.customer_name || 'SetuHaul Consignee'}</div>
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="font-medium text-slate-900">{s.carrier_name || s.carrier_id}</div>
                    <div className="text-slate-500 mt-0.5">
                      {s.driver_name} · <span className="font-mono text-[11px]">{s.registration_number}</span>
                    </div>
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="text-slate-800">
                      {getShipmentDirection(s) === 'outbound' ? (
                        <>
                          <span className="font-semibold text-emerald-700">FROM</span>{' '}
                          {getFacilityLabel(s.origin_facility_id || s.destination_facility_id)} →{' '}
                          {s.destination_city || s.customer_name}
                        </>
                      ) : getShipmentDirection(s) === 'transfer' ? (
                        <>
                          <span className="font-semibold text-blue-700">TRANSFER</span>{' '}
                          {getFacilityLabel(s.origin_facility_id)} → {getFacilityLabel(s.destination_facility_id)}
                        </>
                      ) : (
                        <>
                          {s.origin_city} → {getFacilityLabel(s.destination_facility_id)}
                        </>
                      )}
                    </div>
                    <div className="text-slate-500 mt-0.5">{s.cargo_type}</div>
                  </td>
                  <td className="py-3.5 px-4">
                    <span className="font-mono font-semibold text-slate-900">
                      {s.outbound_dock_code
                        ? `${s.outbound_dock_code} → ${s.current_dock_code || '—'}`
                        : s.current_dock_code || '—'}
                    </span>
                    <span className="text-slate-500"> · {s.required_dock_type}</span>
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                    {formatIstTime(s.latest_eta_ts)}
                  </td>
                  <td className="py-3.5 px-4 capitalize font-medium text-slate-700">
                    {s.current_status.replace(/_/g, ' ')}
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => setRatingTarget(s)}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-md whitespace-nowrap"
                    >
                      Rate Trip
                    </button>
                  </td>
                </tr>
              ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Driver Performance & Customer Satisfaction Rating System */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="text-sm font-bold text-slate-900">Driver Performance Scorecards</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Weighted formula: 35% Timeliness · 25% Delivery Accuracy · 15% Voice/Chat Clarity · 25% Customer CSAT
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2.5 px-4">Driver</th>
                  <th className="py-2.5 px-3 text-right">Timeliness</th>
                  <th className="py-2.5 px-3 text-right">Accuracy</th>
                  <th className="py-2.5 px-3 text-right">CSAT</th>
                  <th className="py-2.5 px-4 text-right">Composite</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {driverLeaderboard.map((d) => (
                  <tr key={d.driver_id}>
                    <td className="py-3 px-4 font-sans">
                      <span className="font-semibold text-slate-900">{d.driver_name}</span>
                      <span className="text-slate-500 ml-1.5 text-[11px]">({d.count} trips)</span>
                    </td>
                    <td className="py-3 px-3 text-right">{d.timeliness.toFixed(1)}</td>
                    <td className="py-3 px-3 text-right">{d.accuracy.toFixed(1)}</td>
                    <td className="py-3 px-3 text-right">{d.csat.toFixed(1)}</td>
                    <td className="py-3 px-4 text-right font-bold text-blue-700">{d.overall.toFixed(2)} / 5.0</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Recent Customer &amp; Operations Evaluations</h2>
            <span className="text-xs font-mono text-slate-500">{ratings.length} reviews</span>
          </div>
          <div className="divide-y divide-slate-100 max-h-[340px] overflow-y-auto">
            {ratings.map((r) => (
              <div key={r.rating_id} className="px-6 py-4 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">{r.driver_name}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-mono text-slate-600">{r.shipment_id}</span>
                    {r.customer_name && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-slate-500">{r.customer_name}</span>
                      </>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1 font-mono font-bold text-amber-700">
                    <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                    {r.overall_score.toFixed(1)}
                  </span>
                </div>
                {r.comment && <p className="text-slate-600 leading-relaxed">{r.comment}</p>}
                <div className="text-[11px] text-slate-500 font-mono">
                  Timeliness {r.timeliness_score} · Accuracy {r.accuracy_score} · Comms {r.communication_score} · CSAT {r.customer_satisfaction}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Dispatch New Order Modal */}
      {showOrderModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateOrder}
            className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Dispatch Warehouse Operation (To / From)</h2>
              <button type="button" onClick={() => setShowOrderModal(false)} className="text-slate-500 hover:text-slate-900">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 3-Way Direction Selector */}
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg text-xs">
              {([
                { id: 'inbound', label: 'Inbound (TO Hub)' },
                { id: 'outbound', label: 'Outbound (FROM Hub)' },
                { id: 'transfer', label: 'Hub → Hub Transfer' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setOperationDirection(opt.id)}
                  className={`py-1.5 px-2 font-medium rounded-md transition-colors ${
                    operationDirection === opt.id
                      ? 'bg-white text-slate-900 shadow-sm font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Customer / Consignee</label>
                <input
                  required
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="e.g. Ajmer Cold Pharma"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>

              {operationDirection === 'inbound' ? (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Origin City</label>
                  <input
                    required
                    type="text"
                    value={originCity}
                    onChange={(e) => setOriginCity(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              ) : (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Origin Warehouse (FROM)</label>
                  <select
                    value={originFacility}
                    onChange={(e) => setOriginFacility(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {facilities.map((fac) => (
                      <option key={fac.facility_id} value={fac.facility_id}>
                        {fac.facility_id} · {fac.facility_name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {operationDirection === 'outbound' ? (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Destination City</label>
                  <input
                    required
                    type="text"
                    value={destCity}
                    onChange={(e) => setDestCity(e.target.value)}
                    placeholder="e.g. Vadodara, GJ"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              ) : (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Destination Warehouse (TO)</label>
                  <select
                    value={destFacility}
                    onChange={(e) => setDestFacility(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {facilities.map((fac) => (
                      <option key={fac.facility_id} value={fac.facility_id}>
                        {fac.facility_id} · {fac.facility_name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">Required Dock Class</label>
                <select
                  value={dockType}
                  onChange={(e) => setDockType(e.target.value as 'Standard' | 'Reefer' | 'Heavy')}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="Standard">Standard</option>
                  <option value="Reefer">Reefer</option>
                  <option value="Heavy">Heavy</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Assign Driver</label>
                <select
                  value={driverId}
                  onChange={(e) => setDriverId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  {SEED_DRIVERS.map((d) => (
                    <option key={d.driver_id} value={d.driver_id}>
                      {d.driver_id} · {d.driver_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Priority &amp; Target ETA (IST)</label>
                <div className="flex gap-2">
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as PriorityCode)}
                    className="flex-1 px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="CRITICAL">CRITICAL</option>
                    <option value="HIGH">HIGH</option>
                    <option value="NORMAL">NORMAL</option>
                    <option value="LOW">LOW</option>
                  </select>
                  <input
                    type="time"
                    value={etaHhmm}
                    onChange={(e) => setEtaHhmm(e.target.value)}
                    className="w-28 px-2.5 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Cargo Description</label>
                <input
                  required
                  type="text"
                  value={cargoType}
                  onChange={(e) => setCargoType(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowOrderModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50"
              >
                {submitting ? 'Dispatching...' : 'Create Order & Push Alert to Driver'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Submit Driver & Customer Rating Modal */}
      {ratingTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveRating}
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">Evaluate Trip {ratingTarget.shipment_id}</h2>
                <p className="text-xs text-slate-500">
                  {ratingTarget.driver_name} · {ratingTarget.customer_name}
                </p>
              </div>
              <button type="button" onClick={() => setRatingTarget(null)} className="text-slate-500 hover:text-slate-900">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {[
                { label: 'Delivery Timeliness (35%)', value: timeliness, setter: setTimeliness },
                { label: 'Cargo & Dock Accuracy (25%)', value: accuracy, setter: setAccuracy },
                { label: 'Exception Communication (15%)', value: communication, setter: setCommunication },
                { label: 'Customer Satisfaction CSAT (25%)', value: csat, setter: setCsat },
              ].map((field) => (
                <div key={field.label} className="flex items-center justify-between gap-4">
                  <label className="font-medium text-slate-700">{field.label}</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={1}
                      max={5}
                      step={0.5}
                      value={field.value}
                      onChange={(e) => field.setter(Number(e.target.value))}
                      className="w-28"
                    />
                    <span className="font-mono font-bold text-slate-900 w-7 text-right">{field.value}</span>
                  </div>
                </div>
              ))}

              <div>
                <label className="block font-medium text-slate-700 mb-1">Evaluation Comment</label>
                <textarea
                  rows={3}
                  value={ratingComment}
                  onChange={(e) => setRatingComment(e.target.value)}
                  placeholder="Optional feedback on dock adherence, communication, or delivery condition..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRatingTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
              >
                {submitting ? 'Saving...' : 'Save Rating'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
