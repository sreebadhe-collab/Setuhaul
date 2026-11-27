import React, { useMemo, useState } from 'react';
import { Building2, CheckCircle2, MapPin, Plus, X } from 'lucide-react';
import { Facility } from '../types/logistics';
import { formatFirestoreErrorMessage } from '../firebase';
import { createWarehouseFacility } from '../services/firestoreService';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  existingFacilities: Facility[];
  currentUid: string;
  onCreated?: (result: {
    facility: Facility;
    docksCreated: number;
    slotsCreated: number;
    sampleShipmentsCreated: number;
  }) => void;
}

interface HubPreset {
  label: string;
  facility_name: string;
  city: string;
  lat: number;
  lng: number;
  bayPrefix: string;
}

const HUB_PRESETS: HubPreset[] = [
  {
    label: 'Ahmedabad Park',
    facility_name: 'Ahmedabad West Logistics Park',
    city: 'Ahmedabad, GJ',
    lat: 23.0225,
    lng: 72.5714,
    bayPrefix: 'A',
  },
  {
    label: 'Pune Chakan',
    facility_name: 'Pune Chakan Fulfilment Hub',
    city: 'Pune, MH',
    lat: 18.7606,
    lng: 73.8636,
    bayPrefix: 'P',
  },
  {
    label: 'Bhiwandi Mumbai',
    facility_name: 'Bhiwandi Gateway Warehouse',
    city: 'Mumbai, MH',
    lat: 19.2967,
    lng: 73.0631,
    bayPrefix: 'B',
  },
  {
    label: 'Surat Freight',
    facility_name: 'Surat Corridor Distribution Centre',
    city: 'Surat, GJ',
    lat: 21.1702,
    lng: 72.8311,
    bayPrefix: 'S',
  },
  {
    label: 'Bengaluru Hosur',
    facility_name: 'Bengaluru Hosur Cold & Dry Hub',
    city: 'Bengaluru, KA',
    lat: 12.8406,
    lng: 77.6762,
    bayPrefix: 'K',
  },
  {
    label: 'Hyderabad South',
    facility_name: 'Hyderabad Shamshabad Logistics Hub',
    city: 'Hyderabad, TS',
    lat: 17.2403,
    lng: 78.4294,
    bayPrefix: 'H',
  },
];

export const AddWarehouseModal: React.FC<Props> = ({
  isOpen,
  onClose,
  existingFacilities,
  currentUid,
  onCreated,
}) => {
  const [facilityName, setFacilityName] = useState('Ahmedabad West Logistics Park');
  const [city, setCity] = useState('Ahmedabad, GJ');
  const [lat, setLat] = useState('23.0225');
  const [lng, setLng] = useState('72.5714');
  const [openTime, setOpenTime] = useState('07:00');
  const [closeTime, setCloseTime] = useState('22:00');
  const [bayPrefix, setBayPrefix] = useState('A');
  const [standardBays, setStandardBays] = useState(2);
  const [reeferBays, setReeferBays] = useState(1);
  const [heavyBays, setHeavyBays] = useState(1);
  const [seedSampleOps, setSeedSampleOps] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const previewCounts = useMemo(() => {
    const parseMins = (t: string) => {
      const [h, m] = t.split(':').map(Number);
      return (h || 0) * 60 + (m || 0);
    };
    const span = Math.max(60, parseMins(closeTime) - parseMins(openTime));
    const stdSlots = Math.floor(span / 60) * (standardBays + reeferBays);
    const heavySlots = Math.floor(span / 90) * heavyBays;
    return {
      totalBays: standardBays + reeferBays + heavyBays,
      totalSlots: stdSlots + heavySlots,
    };
  }, [openTime, closeTime, standardBays, reeferBays, heavyBays]);

  if (!isOpen) return null;

  const applyPreset = (p: HubPreset) => {
    setFacilityName(p.facility_name);
    setCity(p.city);
    setLat(String(p.lat));
    setLng(String(p.lng));
    setBayPrefix(p.bayPrefix);
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!facilityName.trim() || !city.trim()) {
      setErrorMsg('Please provide a warehouse name and city.');
      return;
    }
    const parsedLat = Number(lat);
    const parsedLng = Number(lng);
    if (Number.isNaN(parsedLat) || Number.isNaN(parsedLng)) {
      setErrorMsg('Please enter valid numeric GPS coordinates.');
      return;
    }
    if (openTime >= closeTime) {
      setErrorMsg('Closing time must be later than opening time.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await createWarehouseFacility({
        facility_name: facilityName.trim(),
        city: city.trim(),
        open_time: openTime,
        close_time: closeTime,
        lat: parsedLat,
        lng: parsedLng,
        bayPrefix: bayPrefix.trim() || 'W',
        standardBayCount: standardBays,
        reeferBayCount: reeferBays,
        heavyBayCount: heavyBays,
        seedSampleOperations: seedSampleOps,
        existingFacilities,
        uid: currentUid,
      });
      onCreated?.(res);
      onClose();
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessage(err, 'Failed to create warehouse.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4 overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-xl max-w-xl w-full p-6 space-y-5 shadow-xl my-auto"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Add New Warehouse Facility</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Auto-provisions loading docks, full-day slots, map pin, and optional To &amp; From shipments
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close add warehouse modal"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick Regional Hub Presets */}
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-700">Quick-Fill Regional Hub Presets</p>
          <div className="flex flex-wrap gap-1.5">
            {HUB_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyPreset(preset)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                  facilityName === preset.facility_name
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {/* Warehouse Identity & Location */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="sm:col-span-2">
            <label className="block font-medium text-slate-700 mb-1">Warehouse Name</label>
            <input
              required
              type="text"
              value={facilityName}
              onChange={(e) => setFacilityName(e.target.value)}
              placeholder="e.g. Ahmedabad West Logistics Park"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">City &amp; State</label>
            <input
              required
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="e.g. Ahmedabad, GJ"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Dock Bay Code Prefix</label>
            <input
              required
              type="text"
              maxLength={3}
              value={bayPrefix}
              onChange={(e) => setBayPrefix(e.target.value.toUpperCase())}
              placeholder="A"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono uppercase text-slate-900"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3 h-3 text-slate-400" /> Latitude
              </span>
            </label>
            <input
              required
              type="number"
              step="0.0001"
              value={lat}
              onChange={(e) => setLat(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-slate-900"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3 h-3 text-slate-400" /> Longitude
              </span>
            </label>
            <input
              required
              type="number"
              step="0.0001"
              value={lng}
              onChange={(e) => setLng(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-slate-900"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Opening Hour (IST)</label>
            <input
              type="time"
              value={openTime}
              onChange={(e) => setOpenTime(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-slate-900"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Closing Hour (IST)</label>
            <input
              type="time"
              value={closeTime}
              onChange={(e) => setCloseTime(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-slate-900"
            />
          </div>
        </div>

        {/* Dock Bay Configuration */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800">Loading Bay Provisioning</span>
            <span className="font-mono text-slate-600 tabular-nums">
              {previewCounts.totalBays} bays · {previewCounts.totalSlots} open slots
            </span>
          </div>
          <div className="grid grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-slate-600 mb-1">Standard (24T)</label>
              <input
                type="number"
                min={1}
                max={8}
                value={standardBays}
                onChange={(e) => setStandardBays(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Reefer (22T)</label>
              <input
                type="number"
                min={0}
                max={4}
                value={reeferBays}
                onChange={(e) => setReeferBays(Math.max(0, Math.min(4, Number(e.target.value) || 0)))}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Heavy (42T)</label>
              <input
                type="number"
                min={0}
                max={4}
                value={heavyBays}
                onChange={(e) => setHeavyBays(Math.max(0, Math.min(4, Number(e.target.value) || 0)))}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
              />
            </div>
          </div>

          <label className="flex items-start gap-2.5 pt-2 border-t border-slate-200 cursor-pointer text-xs">
            <input
              type="checkbox"
              checked={seedSampleOps}
              onChange={(e) => setSeedSampleOps(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-blue-700"
            />
            <span className="text-slate-700 leading-relaxed">
              Generate ready-to-schedule <span className="font-semibold text-slate-900">Inbound (To)</span>,{' '}
              <span className="font-semibold text-slate-900">Outbound (From)</span>, and{' '}
              <span className="font-semibold text-slate-900">Inter-Warehouse Transfer</span> operations for immediate
              1-click scheduling
            </span>
          </label>
        </div>

        {errorMsg && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{errorMsg}</p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg flex items-center gap-2 disabled:opacity-50"
          >
            {saving ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 animate-pulse" />
                <span>Provisioning Warehouse...</span>
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" />
                <span>Create Warehouse &amp; Open Slots</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};
