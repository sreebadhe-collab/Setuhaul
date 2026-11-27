import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { onSnapshot } from 'firebase/firestore';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  Bell,
  Building2,
  CalendarClock,
  ClipboardList,
  Download,
  FileText,
  LayoutDashboard,
  LogOut,
  MapPin,
  Mic,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import {
  auth,
  formatFirestoreErrorMessage,
  handleFirestoreError,
  OperationType,
  testConnection,
} from './firebase';
import {
  buildFirestoreQueries,
  ensureHyderabadShipmentsSeeded,
  ensureUserProfile,
  seedOperationalDatabase,
} from './services/firestoreService';
import {
  AppointmentSlot,
  Dock,
  DriverRating,
  EscalationRecord,
  Facility,
  PushNotification,
  Shipment,
} from './types/logistics';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { NotificationCenter } from './components/NotificationCenter';
import { AddWarehouseModal } from './components/AddWarehouseModal';
import { OperationsOverview } from './components/OperationsOverview';
import { DockScheduleBoard } from './components/DockScheduleBoard';
import { LiveFleetMap } from './components/LiveFleetMap';
import { DriverVoiceChatbot } from './components/DriverVoiceChatbot';
import { OrdersAndRatings } from './components/OrdersAndRatings';
import { FdeGovernanceLab } from './components/FdeGovernanceLab';
import { CarrierPortal } from './components/CarrierPortal';
import { ExceptionResolver } from './components/ExceptionResolver';
import { StandaloneDriverVoiceCab } from './components/StandaloneDriverVoiceCab';

type NavTab =
  | 'overview'
  | 'exceptions'
  | 'carrier'
  | 'schedule'
  | 'map'
  | 'driver-chat'
  | 'standalone-cab'
  | 'orders'
  | 'governance';

const isStandaloneCabUrl = (): boolean => {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('mode') === 'driver-cab' || window.location.hash === '#driver-cab';
};

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';
const MAPS_LIBRARIES = ['marker'];

function SetuHaulWorkspace() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [listenerRetryKey, setListenerRetryKey] = useState(0);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [standaloneCabMode, setStandaloneCabMode] = useState<boolean>(() => isStandaloneCabUrl());
  const [notifOpen, setNotifOpen] = useState(false);
  const [addWarehouseOpen, setAddWarehouseOpen] = useState(false);
  const [focusedFacilityId, setFocusedFacilityId] = useState<string | undefined>(undefined);
  const [seeding, setSeeding] = useState(false);
  const [inAppAlertsEnabled, setInAppAlertsEnabled] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [liveToasts, setLiveToasts] = useState<PushNotification[]>([]);

  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const notifInitializedRef = useRef(false);
  const inAppAlertsRef = useRef(true);
  const soundEnabledRef = useRef(true);
  const authSeqRef = useRef(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const toastTimersRef = useRef<number[]>([]);

  useEffect(() => {
    inAppAlertsRef.current = inAppAlertsEnabled;
  }, [inAppAlertsEnabled]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    return () => {
      toastTimersRef.current.forEach((id) => window.clearTimeout(id));
      toastTimersRef.current = [];
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => undefined);
      }
      audioCtxRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onPopState = () => setStandaloneCabMode(isStandaloneCabUrl());
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', onPopState);
    };
  }, []);

  const enterStandaloneCab = () => {
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('mode', 'driver-cab');
      url.hash = '';
      window.history.pushState({}, '', url.toString());
    }
    setStandaloneCabMode(true);
  };

  const exitStandaloneCab = () => {
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('mode');
      url.hash = '';
      window.history.pushState({}, '', url.toString());
    }
    setStandaloneCabMode(false);
  };

  const playPushChime = () => {
    if (!soundEnabledRef.current || typeof window === 'undefined') return;
    const activation = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation;
    if (activation && !activation.hasBeenActive) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      const startTone = () => {
        if (ctx.state !== 'running') return;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, ctx.currentTime);
        osc.frequency.setValueAtTime(880, ctx.currentTime + 0.08);
        gain.gain.setValueAtTime(0.06, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.25);
      };

      if (ctx.state === 'suspended') {
        void ctx.resume().then(startTone).catch(() => undefined);
      } else {
        startTone();
      }
    } catch {
      // Ignore audio autoplay restrictions cleanly
    }
  };

  // Live Firestore collections
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [docks, setDocks] = useState<Dock[]>([]);
  const [slots, setSlots] = useState<AppointmentSlot[]>([]);
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [escalations, setEscalations] = useState<EscalationRecord[]>([]);
  const [notifications, setNotifications] = useState<PushNotification[]>([]);
  const [ratings, setRatings] = useState<DriverRating[]>([]);

  // Scenario deep-link state from Ladder of Situations -> Driver Voice Chatbot
  const [scenarioShipmentId, setScenarioShipmentId] = useState<string | undefined>(undefined);
  const [scenarioPrompt, setScenarioPrompt] = useState<string | undefined>(undefined);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      const seq = ++authSeqRef.current;
      setProfileReady(false);
      setSyncError(null);
      setUser(firebaseUser);

      if (firebaseUser) {
        void testConnection();
        try {
          const profile = await ensureUserProfile(firebaseUser);
          if (authSeqRef.current !== seq) return;
          setIsAdmin(profile.isAdmin);
          setProfileReady(true);

          if (profile.isAdmin) {
            setSeeding(true);
            try {
              await seedOperationalDatabase(firebaseUser.uid, false);
              await ensureHyderabadShipmentsSeeded(firebaseUser.uid);
            } catch (seedErr) {
              console.error('Operational seed error:', seedErr);
              if (authSeqRef.current === seq) {
                setSyncError(formatFirestoreErrorMessage(seedErr, 'Unable to initialize Firestore operational data.'));
              }
            } finally {
              if (authSeqRef.current === seq) {
                setSeeding(false);
              }
            }
          }
        } catch (err) {
          console.error('Bootstrap error:', err);
          if (authSeqRef.current === seq) {
            setSyncError(formatFirestoreErrorMessage(err, 'Unable to load your Firebase profile.'));
            setProfileReady(true);
            setSeeding(false);
          }
        }
      } else {
        setIsAdmin(false);
        setProfileReady(false);
        setFacilities([]);
        setDocks([]);
        setSlots([]);
        setShipments([]);
        setEscalations([]);
        setNotifications([]);
        setRatings([]);
      }

      if (authSeqRef.current === seq) {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !profileReady || !user) return;

    const onListenerError = (err: unknown, path: string) => {
      // Ignore transient listener cancellation when signing out
      if (!auth.currentUser) return;
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrappedErr) {
        setSyncError(formatFirestoreErrorMessage(wrappedErr, `Failed to sync ${path} from Firestore.`));
      }
    };

    const queries = buildFirestoreQueries(user.uid, isAdmin);
    const unsubs = [
      onSnapshot(
        queries.facilities,
        (snap) => {
          setSyncError(null);
          setFacilities(
            snap.docs
              .map((d) => d.data() as Facility)
              .sort((a, b) => a.facility_id.localeCompare(b.facility_id, undefined, { numeric: true }))
          );
        },
        (err) => onListenerError(err, 'facilities')
      ),
      onSnapshot(
        queries.docks,
        (snap) => setDocks(snap.docs.map((d) => d.data() as Dock)),
        (err) => onListenerError(err, 'docks')
      ),
      onSnapshot(
        queries.slots,
        (snap) => setSlots(snap.docs.map((d) => d.data() as AppointmentSlot)),
        (err) => onListenerError(err, 'appointment_slots')
      ),
      onSnapshot(
        queries.shipments,
        (snap) =>
          setShipments(
            snap.docs
              .map((d) => d.data() as Shipment)
              .sort((a, b) => a.shipment_id.localeCompare(b.shipment_id))
          ),
        (err) => onListenerError(err, 'shipments')
      ),
      onSnapshot(
        queries.escalations,
        (snap) => setEscalations(snap.docs.map((d) => d.data() as EscalationRecord)),
        (err) => onListenerError(err, 'escalations')
      ),
      onSnapshot(
        queries.notifications,
        (snap) => {
          const items = snap.docs.map((d) => d.data() as PushNotification);
          setNotifications(items);

          if (!notifInitializedRef.current) {
            items.forEach((n) => seenNotifIdsRef.current.add(n.notification_id));
            notifInitializedRef.current = true;
            return;
          }

          const fresh = items.filter((n) => !seenNotifIdsRef.current.has(n.notification_id));
          if (fresh.length > 0) {
            fresh.forEach((n) => seenNotifIdsRef.current.add(n.notification_id));
            if (inAppAlertsRef.current) {
              playPushChime();
              setLiveToasts((prev) => [...fresh, ...prev].slice(0, 3));
              fresh.forEach((n) => {
                const timerId = window.setTimeout(() => {
                  setLiveToasts((prev) => prev.filter((t) => t.notification_id !== n.notification_id));
                  toastTimersRef.current = toastTimersRef.current.filter((id) => id !== timerId);
                }, 6500);
                toastTimersRef.current.push(timerId);
              });
            }
          }
        },
        (err) => onListenerError(err, 'notifications')
      ),
      onSnapshot(
        queries.ratings,
        (snap) => setRatings(snap.docs.map((d) => d.data() as DriverRating)),
        (err) => onListenerError(err, 'driver_ratings')
      ),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, profileReady, user, isAdmin, listenerRetryKey]);

  const handleResetSnapshot = async () => {
    if (!user || !isAdmin) return;
    setSeeding(true);
    setSyncError(null);
    try {
      await seedOperationalDatabase(user.uid, true);
    } catch (err) {
      setSyncError(formatFirestoreErrorMessage(err, 'Could not reset Firestore operational snapshot.'));
    } finally {
      setSeeding(false);
    }
  };

  if (standaloneCabMode) {
    return (
      <StandaloneDriverVoiceCab
        isFullscreen
        isSignedIn={Boolean(user)}
        onExitFullscreen={exitStandaloneCab}
      />
    );
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm text-slate-600">Connecting to SetuHaul Logistics workspace...</p>
      </div>
    );
  }

  if (!user) {
    return <AuthGate onOpenStandaloneCab={enterStandaloneCab} />;
  }

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const navItems: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Operations Overview', icon: LayoutDashboard },
    { id: 'exceptions', label: 'Exception Resolution', icon: ShieldAlert },
    { id: 'carrier', label: 'Carrier Portal', icon: Truck },
    { id: 'schedule', label: 'Dock Schedule', icon: CalendarClock },
    { id: 'map', label: 'Live GPS Fleet', icon: MapPin },
    { id: 'driver-chat', label: 'Driver Voice Cab', icon: Mic },
    { id: 'standalone-cab', label: 'Standalone Cab Demo', icon: Radio },
    { id: 'orders', label: 'Orders & Ratings', icon: ClipboardList },
    { id: 'governance', label: 'Concurrency & FDE Lab', icon: ShieldCheck },
  ];

  const activeTitle = navItems.find((n) => n.id === activeTab)?.label || 'Operations Overview';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Left Sidebar Navigation */}
      <aside className="hidden lg:flex w-64 bg-white border-r border-slate-200 flex-col justify-between shrink-0">
        <div>
          <div className="px-6 py-5 border-b border-slate-200">
            <span className="text-lg font-bold tracking-tight text-slate-900 block">
              SetuHaul Logistics
            </span>
          </div>

          <nav className="p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-blue-50 text-blue-800 font-semibold'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200 space-y-2.5">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setAddWarehouseOpen(true)}
              className="w-full px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Add Warehouse</span>
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              disabled={seeding}
              onClick={() => void handleResetSnapshot()}
              className="w-full px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg flex items-center justify-center gap-2 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${seeding ? 'animate-spin' : ''}`} />
              <span>{seeding ? 'Syncing Snapshot...' : 'Reset 4 Aug Snapshot'}</span>
            </button>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            <a
              href="/SetuHaul_Logistics_Presentation.pptx"
              download="SetuHaul_Logistics_Presentation.pptx"
              className="px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Download className="w-3 h-3 text-blue-700 shrink-0" />
              <span>PPT Deck</span>
            </a>
            <a
              href="/SetuHaul_Logistics_Documentation.md"
              download="SetuHaul_Logistics_Documentation.md"
              className="px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <FileText className="w-3 h-3 text-slate-500 shrink-0" />
              <span>Docs</span>
            </a>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">
                {user.displayName || user.email}
              </p>
              <p className="text-[11px] text-slate-500">
                {isAdmin ? 'Operations Coordinator' : 'Driver Account'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              title="Sign out"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb on left, clean primary action on right */}
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-6 sticky top-0 z-30">
          <div className="flex items-center gap-2 text-sm text-slate-500 min-w-0">
            <span className="lg:hidden font-bold text-slate-900 whitespace-nowrap">SetuHaul</span>
            <span className="hidden lg:inline text-slate-400">SetuHaul Operations</span>
            <span aria-hidden="true" className="text-slate-300">/</span>
            <span className="font-semibold text-slate-900 truncate">{activeTitle}</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setNotifOpen(true)}
              className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-2 whitespace-nowrap transition-colors"
            >
              <Bell className="w-3.5 h-3.5 text-blue-700" />
              <span>Notifications</span>
              {unreadCount > 0 && (
                <span className="font-mono font-bold text-blue-700 tabular-nums">({unreadCount})</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('driver-chat')}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap transition-colors"
            >
              Open Voice Cab
            </button>
          </div>
        </header>

        {/* Mobile Nav Strip */}
        <div className="lg:hidden bg-white border-b border-slate-200 px-4 py-2 overflow-x-auto flex items-center gap-1.5">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                activeTab === item.id ? 'bg-blue-700 text-white' : 'text-slate-600 bg-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="flex-1 p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {syncError && (
            <div className="mb-5 p-4 bg-red-50 border border-red-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-red-900">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Firestore Sync Notice</p>
                <p className="text-red-800 mt-0.5 break-words">{syncError}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setSyncError(null);
                    setListenerRetryKey((k) => k + 1);
                  }}
                  className="px-3 py-1.5 bg-red-700 hover:bg-red-800 text-white font-semibold rounded-lg whitespace-nowrap"
                >
                  Retry Sync
                </button>
                <button
                  type="button"
                  onClick={() => setSyncError(null)}
                  className="p-1 text-red-600 hover:text-red-900 rounded"
                  aria-label="Dismiss sync notice"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {seeding && facilities.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <p className="text-sm font-semibold text-slate-900">Seeding SetuHaul Logistics Operational Snapshot...</p>
              <p className="text-xs text-slate-500 mt-1">
                Writing facilities, loading docks, appointment slots, shipments, escalations, and scorecards to Firestore.
              </p>
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OperationsOverview
                  facilities={facilities}
                  shipments={shipments}
                  slots={slots}
                  escalations={escalations}
                  notifications={notifications}
                  ratings={ratings}
                  currentUid={user.uid}
                  isAdmin={isAdmin}
                  onNavigate={(t) => setActiveTab(t as NavTab)}
                  onOpenAddWarehouse={() => setAddWarehouseOpen(true)}
                />
              )}

              {activeTab === 'exceptions' && (
                <ExceptionResolver
                  facilities={facilities}
                  docks={docks}
                  slots={slots}
                  shipments={shipments}
                  escalations={escalations}
                  currentUid={user.uid}
                  isAdmin={isAdmin}
                  onOpenDriverChat={(shpId, prompt) => {
                    setScenarioShipmentId(shpId);
                    setScenarioPrompt(prompt);
                    setActiveTab('driver-chat');
                  }}
                  onOpenFacilitySchedule={(facId) => {
                    setFocusedFacilityId(facId);
                    setActiveTab('schedule');
                  }}
                />
              )}

              {activeTab === 'carrier' && (
                <CarrierPortal
                  facilities={facilities}
                  docks={docks}
                  slots={slots}
                  shipments={shipments}
                  escalations={escalations}
                  notifications={notifications}
                  currentUid={user.uid}
                  onOpenDriverChat={(shpId, prompt) => {
                    setScenarioShipmentId(shpId);
                    setScenarioPrompt(prompt);
                    setActiveTab('driver-chat');
                  }}
                  onOpenFacilitySchedule={(facId) => {
                    setFocusedFacilityId(facId);
                    setActiveTab('schedule');
                  }}
                />
              )}

              {activeTab === 'schedule' && (
                <DockScheduleBoard
                  facilities={facilities}
                  docks={docks}
                  slots={slots}
                  shipments={shipments}
                  currentUid={user.uid}
                  isAdmin={isAdmin}
                  onOpenAddWarehouse={() => setAddWarehouseOpen(true)}
                  selectedFacilityOverride={focusedFacilityId}
                  onConsumeFacilityOverride={() => setFocusedFacilityId(undefined)}
                />
              )}

              {activeTab === 'map' && (
                <LiveFleetMap facilities={facilities} shipments={shipments} currentUid={user.uid} />
              )}

              {activeTab === 'driver-chat' && (
                <DriverVoiceChatbot
                  facilities={facilities}
                  shipments={shipments}
                  slots={slots}
                  currentUid={user.uid}
                  initialShipmentId={scenarioShipmentId}
                  initialPrompt={scenarioPrompt}
                  onPromptConsumed={() => setScenarioPrompt(undefined)}
                />
              )}

              {activeTab === 'standalone-cab' && (
                <StandaloneDriverVoiceCab
                  isSignedIn={Boolean(user)}
                  onEnterFullscreen={enterStandaloneCab}
                />
              )}

              {activeTab === 'orders' && (
                <OrdersAndRatings
                  facilities={facilities}
                  slots={slots}
                  shipments={shipments}
                  ratings={ratings}
                  currentUid={user.uid}
                  isAdmin={isAdmin}
                  onOpenAddWarehouse={() => setAddWarehouseOpen(true)}
                />
              )}

              {activeTab === 'governance' && (
                <FdeGovernanceLab
                  shipments={shipments}
                  slots={slots}
                  escalations={escalations}
                  currentUid={user.uid}
                  onLaunchScenario={(shpId, prompt) => {
                    setScenarioShipmentId(shpId);
                    setScenarioPrompt(prompt);
                    setActiveTab('driver-chat');
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>

      <AddWarehouseModal
        isOpen={addWarehouseOpen}
        onClose={() => setAddWarehouseOpen(false)}
        existingFacilities={facilities}
        currentUid={user.uid}
        onCreated={(res) => {
          setFocusedFacilityId(res.facility.facility_id);
          setActiveTab('schedule');
        }}
      />

      <NotificationCenter
        isOpen={notifOpen}
        onClose={() => setNotifOpen(false)}
        notifications={notifications}
        currentUid={user.uid}
        isAdmin={isAdmin}
        inAppAlertsEnabled={inAppAlertsEnabled}
        onToggleInAppAlerts={() => setInAppAlertsEnabled((v) => !v)}
        soundEnabled={soundEnabled}
        onToggleSound={() => setSoundEnabled((v) => !v)}
      />

      {/* Live In-App Push Toast Stack (Positioned clear of the bottom-right alert composer) */}
      {liveToasts.length > 0 && (
        <div
          aria-live="polite"
          className={`fixed top-16 z-[60] flex flex-col gap-2.5 w-full max-w-sm pointer-events-none transition-all ${
            notifOpen ? 'right-5 md:right-[29rem]' : 'right-5'
          }`}
        >
          {liveToasts.map((toast) => (
            <div
              key={toast.notification_id}
              className="pointer-events-auto bg-slate-900 text-white border border-slate-700 rounded-xl p-4 shadow-lg flex items-start gap-3"
            >
              <Bell className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
              <div
                onClick={() => {
                  setLiveToasts((prev) => prev.filter((t) => t.notification_id !== toast.notification_id));
                  setNotifOpen(true);
                }}
                className="flex-1 min-w-0 cursor-pointer"
              >
                <p className="text-[11px] font-medium text-blue-300 capitalize">
                  {toast.audience} · {toast.category.replace(/_/g, ' ')}
                  {toast.shipment_id ? ` · ${toast.shipment_id}` : ''}
                </p>
                <p className="text-xs font-semibold text-white mt-0.5">{toast.title}</p>
                <p className="text-xs text-slate-300 mt-1 line-clamp-2">{toast.message}</p>
              </div>
              <button
                type="button"
                aria-label="Dismiss alert"
                onClick={() =>
                  setLiveToasts((prev) => prev.filter((t) => t.notification_id !== toast.notification_id))
                }
                className="p-1 text-slate-400 hover:text-white rounded"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const workspace = <SetuHaulWorkspace />;
  return (
    <ErrorBoundary>
      {MAPS_API_KEY ? (
        <APIProvider apiKey={MAPS_API_KEY} libraries={MAPS_LIBRARIES} language="en" region="IN">
          {workspace}
        </APIProvider>
      ) : (
        workspace
      )}
    </ErrorBoundary>
  );
}
