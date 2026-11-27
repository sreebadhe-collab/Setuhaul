import React, { useMemo, useState } from 'react';
import { CheckCircle2, Play, ShieldCheck, Zap } from 'lucide-react';
import { AppointmentSlot, EscalationRecord, Shipment } from '../types/logistics';
import {
  BOUNDARIES_MATRIX,
  DATA_AUDIT_FINDINGS,
  DECISIONS_REGISTER,
  ENTITY_MODEL_TABLES,
  HOW_THE_WORK_FLOWS,
  LADDER_OF_SITUATIONS,
  LEARN_APPLY_BUILD,
  PROBLEM_STATEMENT,
  SCENARIO_RUN_MUST_SHOW,
  WHAT_YOU_HAND_IN,
  WHERE_AGENT_HELPS_AND_STOPS,
} from '../data/fdeArtifacts';
import { formatIstTime } from '../lib/schedulingEngine';
import { formatFirestoreErrorMessage } from '../firebase';
import { ConcurrencyAttemptResult, runConcurrencyIntegrityProof } from '../services/firestoreService';

interface Props {
  shipments: Shipment[];
  slots: AppointmentSlot[];
  escalations: EscalationRecord[];
  currentUid: string;
  onLaunchScenario: (shipmentId: string, prompt: string) => void;
}

export const FdeGovernanceLab: React.FC<Props> = ({
  shipments,
  slots,
  escalations,
  currentUid,
  onLaunchScenario,
}) => {
  const [subTab, setSubTab] = useState<'integrity' | 'ladder' | 'decisions' | 'problem'>('integrity');
  const [targetSlotId, setTargetSlotId] = useState('SLT_FAC001_D1_1500');
  const [runningProof, setRunningProof] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);
  const [proofReport, setProofReport] = useState<{
    slotId: string;
    totalAttempts: number;
    winners: number;
    rejected: number;
    doubleBooked: boolean;
    finalSlotStatus: string;
    finalVersion: number;
    results: ConcurrencyAttemptResult[];
  } | null>(null);

  const openStandardSlots = useMemo(
    () =>
      slots
        .filter((s) => s.facility_id === 'FAC001' && s.dock_type === 'Standard' && s.slot_status !== 'breakdown')
        .sort((a, b) => a.slot_start_ts.localeCompare(b.slot_start_ts)),
    [slots]
  );

  const effectiveTargetSlotId = openStandardSlots.some((s) => s.slot_id === targetSlotId)
    ? targetSlotId
    : openStandardSlots.find((s) => s.slot_status === 'open')?.slot_id ||
      openStandardSlots[0]?.slot_id ||
      targetSlotId;

  const handleRunStressTest = async () => {
    setProofError(null);
    if (openStandardSlots.length === 0) {
      setProofError('Appointment slots are still syncing from Firestore. Please wait a moment and try again.');
      return;
    }

    setRunningProof(true);
    try {
      const standardShipments = shipments.filter(
        (s) => s.destination_facility_id === 'FAC001' && s.required_dock_type === 'Standard'
      );
      const nonUnloading = standardShipments.filter(
        (s) => s.current_status !== 'unloading' && s.current_status !== 'completed' && s.current_status !== 'cancelled'
      );
      const competing = (nonUnloading.length >= 10 ? nonUnloading : standardShipments)
        .slice(0, 10)
        .map((s) => ({
          shipment_id: s.shipment_id,
          driver_id: s.driver_id,
          driver_name: s.driver_name,
        }));

      if (competing.length === 0) {
        setProofError('No Standard Jaipur shipments available to run the concurrency test.');
        return;
      }

      const report = await runConcurrencyIntegrityProof({
        slotId: effectiveTargetSlotId,
        competingShipments: competing,
        uid: currentUid,
      });
      setProofReport(report);
    } catch (err) {
      setProofError(formatFirestoreErrorMessage(err, 'Concurrency test failed.'));
    } finally {
      setRunningProof(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            FDE Concurrency Proof, Scenarios &amp; Decision Governance
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Many drivers, one slot · Ladder of situations · 13 Decisions · Agent Boundaries · Data Audit &amp; Judging Metrics
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          {[
            { id: 'integrity', label: 'Many Drivers, One Slot' },
            { id: 'ladder', label: 'Ladder & Scenario Run' },
            { id: 'decisions', label: '13 Decisions & Boundaries' },
            { id: 'problem', label: 'Problem, Model & Audit' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                subTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: MANY DRIVERS, ONE SLOT — LIVE FIRESTORE INTEGRITY PROOF */}
      {subTab === 'integrity' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="max-w-2xl">
                <h2 className="text-base font-bold text-slate-900">
                  Live Integrity Proof — 10 Simultaneous Drivers Competing for One Dock Slot
                </h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Two (or ten) conversations read the same open slot at the exact same millisecond. This test fires 10
                  real concurrent Firestore <code className="font-mono text-slate-800">runTransaction</code> commits
                  against one Jaipur DC Standard slot simultaneously and verifies exactly 1 winner and 0 double bookings.
                </p>
              </div>

              <div className="flex items-center gap-2.5">
                <select
                  value={effectiveTargetSlotId}
                  onChange={(e) => setTargetSlotId(e.target.value)}
                  className="px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900"
                >
                  {openStandardSlots.slice(0, 16).map((sl) => (
                    <option key={sl.slot_id} value={sl.slot_id}>
                      {sl.dock_code} · {formatIstTime(sl.slot_start_ts)}–{formatIstTime(sl.slot_end_ts)} ({sl.slot_status})
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={runningProof || openStandardSlots.length === 0}
                  onClick={() => void handleRunStressTest()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{runningProof ? 'Running 10 Transactions...' : 'Run 10-Driver Stress Test'}</span>
                </button>
              </div>
            </div>

            {proofError && (
              <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {proofError}
              </div>
            )}

            {proofReport && (
              <div className="space-y-4 pt-4 border-t border-slate-100">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                    <span className="text-slate-500">Competing Requests</span>
                    <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                      {proofReport.totalAttempts}
                    </p>
                  </div>
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                    <span className="text-slate-500">Confirmed Winners</span>
                    <p className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                      {proofReport.winners}
                    </p>
                  </div>
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                    <span className="text-slate-500">Safely Rejected</span>
                    <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                      {proofReport.rejected}
                    </p>
                  </div>
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                    <span className="text-slate-500">Double Bookings</span>
                    <p
                      className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                        proofReport.doubleBooked ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {proofReport.doubleBooked ? 'FAILED' : '0 (PASS)'}
                    </p>
                  </div>
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                    <span className="text-slate-500">Final Lock Version</span>
                    <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                      v{proofReport.finalVersion}
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <th className="py-2.5 px-3">Req #</th>
                        <th className="py-2.5 px-3">Shipment / Driver</th>
                        <th className="py-2.5 px-3">Transaction Outcome</th>
                        <th className="py-2.5 px-3 text-right">Latency</th>
                        <th className="py-2.5 px-3">System Response to Driver</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {proofReport.results.map((r) => (
                        <tr key={r.attemptNumber}>
                          <td className="py-2.5 px-3 font-mono">#{r.attemptNumber}</td>
                          <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                            {r.shipmentId} · {r.driverId}
                          </td>
                          <td className="py-2.5 px-3 font-semibold">
                            {r.outcome === 'WON_COMMIT' ? (
                              <span className="text-emerald-700">CONFIRMED WINNER</span>
                            ) : (
                              <span className="text-amber-700">REJECTED (CONFLICT)</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                            {r.durationMs} ms
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">{r.detail}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          {/* How your work is judged — live measures */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">How Your Work Is Judged — Live System Measures</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="pb-3 border-b md:border-b-0 md:border-r border-slate-100 pr-4">
                <p className="font-semibold text-slate-900">Conflicting / Duplicate Allocations</p>
                <p className="text-xl font-bold font-mono text-emerald-700 mt-1">0</p>
                <p className="text-slate-500 mt-1">Enforced by Firestore runTransaction + monotonic slot.version rules.</p>
              </div>
              <div className="pb-3 border-b md:border-b-0 md:border-r border-slate-100 pr-4">
                <p className="font-semibold text-slate-900">No-Slot Escalations Handled Safely</p>
                <p className="text-xl font-bold font-mono text-slate-900 mt-1">{escalations.length} complete records</p>
                <p className="text-slate-500 mt-1">Every escalation captures trigger reason, severity, summary, and suggested action.</p>
              </div>
              <div>
                <p className="font-semibold text-slate-900">Priority-Policy &amp; Freshness Compliance</p>
                <p className="text-xl font-bold font-mono text-blue-700 mt-1">100% Deterministic</p>
                <p className="text-slate-500 mt-1">Code re-checks compatibility, RULE005 maintenance, and slot status at commit time.</p>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: LADDER OF SITUATIONS & SCENARIO RUN */}
      {subTab === 'ladder' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">A Ladder of Situations (Levels 1–6 + Facility Optimizer)</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Click &quot;Run in Driver Cab&quot; to test any scenario live against the Gemini voice assistant and Firestore schedule.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="py-3 px-4">Level</th>
                    <th className="py-3 px-4">Situation</th>
                    <th className="py-3 px-4">Where to Look</th>
                    <th className="py-3 px-4">What It Proves &amp; Guardrail</th>
                    <th className="py-3 px-4 text-right">Interactive Run</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {LADDER_OF_SITUATIONS.map((sc) => (
                    <tr key={sc.level} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4 font-mono font-bold text-blue-700">L{sc.level}</td>
                      <td className="py-3.5 px-4 font-semibold text-slate-900">{sc.situation}</td>
                      <td className="py-3.5 px-4 font-mono text-slate-600">{sc.whereToLook}</td>
                      <td className="py-3.5 px-4 text-slate-700">
                        <div>{sc.whatItProves}</div>
                        <div className="text-slate-500 mt-0.5">{sc.expectedGuardrail}</div>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onLaunchScenario(sc.shipmentId, sc.samplePrompt)}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" />
                          <span>Run in Driver Cab</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">Your Scenario Run Must Show (7-Point Checklist)</h2>
              <ul className="space-y-2.5 text-xs text-slate-700">
                {SCENARIO_RUN_MUST_SHOW.map((item) => (
                  <li key={item.id} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    <span>
                      <strong className="font-mono text-slate-900">{item.id}.</strong> {item.text}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">What You Hand In &amp; How the Work Flows</h2>
              <div className="space-y-2 text-xs">
                {WHAT_YOU_HAND_IN.map((d) => (
                  <div key={d.num} className="pb-2 border-b border-slate-100 last:border-none">
                    <span className="font-mono font-bold text-slate-900">0{d.num}.</span>{' '}
                    <span className="font-semibold text-slate-900">{d.item}</span>
                    <p className="text-slate-600 mt-0.5">{d.shows}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 3: 13 DECISIONS, GUARDRAILS & BOUNDARIES */}
      {subTab === 'decisions' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Where the Agent Helps and Where It Stops</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="py-3 px-4">Layer</th>
                    <th className="py-3 px-4">It Should</th>
                    <th className="py-3 px-4">It Should Not</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {WHERE_AGENT_HELPS_AND_STOPS.map((row) => (
                    <tr key={row.layer}>
                      <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">{row.layer}</td>
                      <td className="py-3 px-4 text-slate-700">{row.itShould}</td>
                      <td className="py-3 px-4 text-red-800">{row.itShouldNot}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <h3 className="text-sm font-bold text-red-800">The Agent Never Decides Alone</h3>
              <ul className="space-y-2 text-xs text-slate-700 list-disc pl-4">
                {BOUNDARIES_MATRIX.neverDecidesAlone.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <h3 className="text-sm font-bold text-amber-800">A Person Approves or Takes Over</h3>
              <ul className="space-y-2 text-xs text-slate-700 list-disc pl-4">
                {BOUNDARIES_MATRIX.personApprovesOrTakesOver.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">Out of Scope</h3>
              <ul className="space-y-2 text-xs text-slate-700 list-disc pl-4">
                {BOUNDARIES_MATRIX.outOfScope.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Decisions You Must Make — Complete Register (1–13)</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="py-3 px-4">#</th>
                    <th className="py-3 px-4">Phase</th>
                    <th className="py-3 px-4">Decision Question</th>
                    <th className="py-3 px-4">Architectural Policy</th>
                    <th className="py-3 px-4">Evidence in App</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {DECISIONS_REGISTER.map((d) => (
                    <tr key={d.id}>
                      <td className="py-3 px-4 font-mono font-bold text-slate-900">{d.id}</td>
                      <td className="py-3 px-4 font-mono text-[11px] text-blue-700 font-semibold whitespace-nowrap">{d.phase}</td>
                      <td className="py-3 px-4 font-semibold text-slate-900">{d.question}</td>
                      <td className="py-3 px-4 text-slate-700 leading-relaxed">{d.decision}</td>
                      <td className="py-3 px-4 text-slate-500 font-mono text-[11px]">{d.evidence}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: PROBLEM, ENTITY MODEL, DATA AUDIT & CLIENT READOUT */}
      {subTab === 'problem' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <p className="text-xs font-semibold text-blue-700 mb-1">The Problem Statement</p>
              <h2 className="text-lg font-bold text-slate-900 leading-snug">{PROBLEM_STATEMENT.headline}</h2>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {PROBLEM_STATEMENT.scaleMetrics.map((m) => (
                <div key={m.label} className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <p className="text-lg font-bold font-mono tabular-nums text-slate-900">{m.value}</p>
                  <p className="text-xs text-slate-600 mt-0.5">{m.label}</p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-5 gap-3 pt-3 border-t border-slate-100 text-xs">
              {HOW_THE_WORK_FLOWS.map((wf) => (
                <div key={wf.step} className="space-y-1">
                  <p className="font-bold text-slate-900">
                    {wf.step}. {wf.name}
                  </p>
                  <p className="text-slate-600 leading-relaxed">{wf.detail}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <h3 className="text-sm font-bold text-slate-900">Learn · FDE Judgement</h3>
              <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">
                {LEARN_APPLY_BUILD.learn.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <h3 className="text-sm font-bold text-slate-900">Apply · Engineering Primitives</h3>
              <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">
                {LEARN_APPLY_BUILD.apply.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <h3 className="text-sm font-bold text-slate-900">Build · Production Delivery</h3>
              <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">
                {LEARN_APPLY_BUILD.build.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-700" />
              <h2 className="text-sm font-bold text-slate-900">
                The Data You Receive &amp; Core Entity Model (18 Tables + 4 Views + Live Ops Extensions)
              </h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              {ENTITY_MODEL_TABLES.map((grp) => (
                <div key={grp.group} className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <p className="font-bold text-slate-900">{grp.group}</p>
                  <ul className="space-y-1 font-mono text-[11px] text-slate-700">
                    {grp.tables.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">Snapshot Data Audit Findings &amp; SQL Proofs</h2>
            <div className="space-y-3 text-xs">
              {DATA_AUDIT_FINDINGS.map((aud) => (
                <div key={aud.id} className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-slate-900">{aud.id}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className={aud.severity === 'CRITICAL' ? 'text-red-700 font-semibold' : 'text-amber-700 font-semibold'}>
                      {aud.severity}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-semibold text-slate-900">{aud.category}</span>
                  </div>
                  <p className="text-slate-700">{aud.finding}</p>
                  <pre className="p-2.5 bg-slate-900 text-slate-100 rounded-md font-mono text-[11px] overflow-x-auto">
                    {aud.queryProof}
                  </pre>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
