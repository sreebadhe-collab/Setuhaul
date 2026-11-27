import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { Truck, ShieldCheck, Radio, CalendarClock } from 'lucide-react';
import { auth, googleProvider } from '../firebase';

interface Props {
  onSignedIn?: () => void;
  onOpenStandaloneCab?: () => void;
}

export const AuthGate: React.FC<Props> = ({ onOpenStandaloneCab }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in could not be completed.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
      <header className="w-full border-b border-slate-200 bg-white px-6 lg:px-10 py-4 flex items-center justify-between gap-8">
        <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          SetuHaul Logistics
        </span>
        <span className="text-xs text-slate-500 hidden sm:inline whitespace-nowrap">
          North &amp; West India Freight Coordination · Jaipur DC &amp; Manesar Hub
        </span>
        <div className="flex items-center gap-2.5 shrink-0">
          {onOpenStandaloneCab && (
            <button
              type="button"
              onClick={onOpenStandaloneCab}
              className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Radio className="w-3.5 h-3.5 text-blue-700" />
              <span>Standalone Driver Cab</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {loading ? 'Signing in...' : 'Sign in'}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center">
            <p className="text-sm font-medium text-blue-700 mb-3">
              Dock Scheduling, Voice Exception Handling &amp; Live Fleet Control
            </p>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight mb-4">
              Keep every loading bay conflict-free when ten drivers want one slot.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed mb-8 max-w-2xl">
              Coordinate full-truckload arrivals across Jaipur Distribution Centre and Manesar Consolidation Hub
              with atomic Firestore slot locking, road-safe voice chat for drivers, real-time GPS tracking, and
              automated delay notifications.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5 pt-6 border-t border-slate-200">
              <div className="flex items-start gap-3">
                <CalendarClock className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Atomic Capacity Integrity</h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Version-locked transactions guarantee one active booking per dock slot even during NH-48 delay spikes.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Radio className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Voice-Activated Driver Cab</h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Hands-free voice commands and guardrail-bound Gemini tools keep drivers focused on the highway.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Truck className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Live GPS &amp; Anti-Congestion</h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Track trucks on Google Maps and stagger incoming warehouse waves to eliminate dock detention.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Role-Based Access Control</h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Verified Google Authentication isolates coordinator overrides, driver workspaces, and customer alerts.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col justify-center">
            <div className="bg-white border border-slate-200 rounded-xl p-8">
              <h2 className="text-xl font-bold text-slate-900 mb-2">Sign in to SetuHaul</h2>
              <p className="text-sm text-slate-600 mb-6">
                Authenticate with Google to access the Operations Coordinator Dashboard, Driver Cab Voice Assistant, and
                real-time Firestore schedule.
              </p>

              {error && (
                <div className="mb-5 p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {error}
                </div>
              )}

              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={loading}
                className="w-full py-3 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-3 disabled:opacity-50"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M12 5.04c1.94 0 3.51.68 4.75 1.81l3.51-3.51C18.12 1.19 15.27 0 12 0 7.31 0 3.25 2.69 1.28 6.6l4.08 3.17C6.34 6.95 8.94 5.04 12 5.04z"
                  />
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.7 2.87c2.16-1.99 3.72-4.93 3.72-8.69z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.36 14.23a7.12 7.12 0 0 1 0-4.46L1.28 6.6A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.28 5.4l4.08-3.17z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.7-2.87c-1.08.72-2.45 1.16-4.23 1.16-3.06 0-5.66-1.91-6.64-4.65l-4.08 3.17C3.25 21.31 7.31 24 12 24z"
                  />
                </svg>
                <span>{loading ? 'Connecting to Firebase Auth...' : 'Continue with Google'}</span>
              </button>

              {onOpenStandaloneCab && (
                <div className="mt-4 pt-4 border-t border-slate-100 space-y-2">
                  <button
                    type="button"
                    onClick={onOpenStandaloneCab}
                    className="w-full py-2.5 px-4 bg-white hover:bg-slate-50 text-slate-900 border border-slate-300 text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
                  >
                    <Radio className="w-4 h-4 text-blue-700 shrink-0" />
                    <span>Launch Standalone Driver Cab Demo</span>
                  </button>
                  <p className="text-[11px] text-slate-500 text-center">
                    Independent voice cab experience — runs without signing in
                  </p>
                </div>
              )}

              <div className="mt-6 pt-5 border-t border-slate-100 space-y-2 text-xs text-slate-500">
                <p>Snapshot baseline: 4 August 2026 (Asia/Kolkata +05:30)</p>
                <p>2 Facilities · 9 Docks · 106 Appointment Slots · 21 Active Shipments</p>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white px-6 lg:px-10 py-4 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-4">
        <span>SetuHaul Logistics Pvt. Ltd.</span>
        <div className="flex flex-wrap items-center gap-4">
          <a
            href="/SetuHaul_Logistics_Presentation.pptx"
            download="SetuHaul_Logistics_Presentation.pptx"
            className="font-medium text-blue-700 hover:text-blue-900 whitespace-nowrap"
          >
            Download PPT Deck (.pptx)
          </a>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <a
            href="/SetuHaul_Logistics_Documentation.md"
            download="SetuHaul_Logistics_Documentation.md"
            className="font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap"
          >
            Download Documentation (.md)
          </a>
          <span aria-hidden="true" className="text-slate-300 hidden sm:inline">·</span>
          <span className="hidden sm:inline">Secured by Firebase Authentication &amp; Hardened Firestore Rules</span>
        </div>
      </footer>
    </div>
  );
};
