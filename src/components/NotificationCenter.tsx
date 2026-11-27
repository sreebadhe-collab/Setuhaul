import React, { useMemo, useState } from 'react';
import { Bell, Check, CheckCheck, Send, Volume2, VolumeX, X } from 'lucide-react';
import { NotificationAudience, NotificationCategory, PushNotification } from '../types/logistics';
import { dispatchPushNotification, markNotificationRead } from '../services/firestoreService';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  notifications: PushNotification[];
  currentUid: string;
  isAdmin: boolean;
  inAppAlertsEnabled: boolean;
  onToggleInAppAlerts: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
}

function getTimestampMillis(ts: unknown): number {
  // Pending serverTimestamp() writes emit null locally before server ack — sort newest-first at top
  if (ts === null || ts === undefined) return Date.now();
  if (typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  if (typeof ts === 'object' && 'seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    return (ts as { seconds: number }).seconds * 1000;
  }
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? Date.now() : parsed;
  }
  return Date.now();
}

const DEFAULT_HEADLINES: Record<NotificationCategory, string> = {
  new_assignment: 'New Order Assignment',
  schedule_change: 'Warehouse Schedule Update',
  out_for_delivery: 'Order Out for Delivery',
  delay_alert: 'Transit Delay Notification',
  dock_congestion: 'Warehouse Dock Congestion Advisory',
  escalation: 'Operations Escalation Alert',
};

export const NotificationCenter: React.FC<Props> = ({
  isOpen,
  onClose,
  notifications,
  currentUid,
  isAdmin,
  inAppAlertsEnabled,
  onToggleInAppAlerts,
  soundEnabled,
  onToggleSound,
}) => {
  const [audienceFilter, setAudienceFilter] = useState<'all' | NotificationAudience>('all');
  const [browserPerm, setBrowserPerm] = useState<string>(
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastMsg, setBroadcastMsg] = useState('');
  const [broadcastAudience, setBroadcastAudience] = useState<NotificationAudience>('driver');
  const [broadcastCategory, setBroadcastCategory] = useState<NotificationCategory>('schedule_change');
  const [sending, setSending] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const isEmbeddedIframe = useMemo(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  }, []);

  const sortedFiltered = useMemo(() => {
    return [...notifications]
      .filter((n) => audienceFilter === 'all' || n.audience === audienceFilter)
      .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
  }, [notifications, audienceFilter]);

  if (!isOpen) return null;

  const unreadItems = sortedFiltered.filter((n) => !n.is_read);

  const requestBrowserPush = async () => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        const result = await Notification.requestPermission();
        setBrowserPerm(result);
      } catch {
        setBrowserPerm('denied');
      }
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await Promise.all(unreadItems.map((item) => markNotificationRead(item.notification_id)));
    } catch (err) {
      setSendFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to mark notifications as read.',
      });
    }
  };

  const handleSendTestAlert = async () => {
    setTestingPush(true);
    setSendFeedback(null);
    try {
      await dispatchPushNotification({
        audience: 'driver',
        recipient_id: currentUid,
        category: 'schedule_change',
        title: 'Push Alert Check — SetuHaul Live Channel',
        message: 'Real-time dispatch alerts are active for schedule shifts, new orders, and customer delivery updates.',
        created_by_uid: currentUid,
      });
    } catch (err) {
      setSendFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to send test notification.',
      });
    } finally {
      setTestingPush(false);
    }
  };

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendFeedback(null);

    const trimmedMsg = broadcastMsg.trim();
    const trimmedTitle = broadcastTitle.trim();

    if (!trimmedMsg && !trimmedTitle) {
      setSendFeedback({
        type: 'error',
        text: 'Enter an alert headline or message before sending.',
      });
      return;
    }

    const finalTitle = trimmedTitle || DEFAULT_HEADLINES[broadcastCategory];
    const finalMessage = trimmedMsg || trimmedTitle;

    setSending(true);
    try {
      await dispatchPushNotification({
        audience: broadcastAudience,
        recipient_id: currentUid,
        category: broadcastCategory,
        title: finalTitle,
        message: finalMessage,
        created_by_uid: currentUid,
      });

      if (audienceFilter !== 'all' && audienceFilter !== broadcastAudience) {
        setAudienceFilter('all');
      }
      setBroadcastTitle('');
      setBroadcastMsg('');
      setSendFeedback({
        type: 'success',
        text: `Alert dispatched to ${broadcastAudience} channel.`,
      });
    } catch (err) {
      let errText = 'Failed to send operational alert.';
      if (err instanceof Error) {
        try {
          const parsed = JSON.parse(err.message) as { error?: string };
          errText = parsed.error || err.message;
        } catch {
          errText = err.message;
        }
      }
      setSendFeedback({ type: 'error', text: errText });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30">
      <div className="w-full max-w-md bg-white h-full border-l border-slate-200 flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Bell className="w-4 h-4 text-blue-700" />
            <h2 className="text-base font-bold text-slate-900">Real-Time Notifications</h2>
          </div>
          <div className="flex items-center gap-2">
            {unreadItems.length > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md flex items-center gap-1 transition-colors whitespace-nowrap"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Mark all read</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Push Delivery Controls (Always works in-app + optional OS desktop push when top-level) */}
        <div className="px-6 py-3.5 border-b border-slate-200 bg-slate-50 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs text-slate-700">
              In-app live push:{' '}
              <span className={`font-semibold ${inAppAlertsEnabled ? 'text-emerald-700' : 'text-slate-500'}`}>
                {inAppAlertsEnabled ? 'Active' : 'Paused'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleSound}
                title={soundEnabled ? 'Mute alert chime' : 'Enable alert chime'}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md flex items-center gap-1 whitespace-nowrap"
              >
                {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-blue-700" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
                <span>{soundEnabled ? 'Chime On' : 'Muted'}</span>
              </button>
              <button
                type="button"
                onClick={onToggleInAppAlerts}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap transition-colors ${
                  inAppAlertsEnabled
                    ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                    : 'bg-blue-700 border-blue-700 text-white hover:bg-blue-800'
                }`}
              >
                {inAppAlertsEnabled ? 'Pause' : 'Resume'}
              </button>
              <button
                type="button"
                disabled={testingPush}
                onClick={() => void handleSendTestAlert()}
                className="px-2.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap disabled:opacity-50"
              >
                {testingPush ? 'Sending...' : 'Test'}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200/80 text-[11px] text-slate-600">
            {browserPerm === 'granted' ? (
              <span>
                OS desktop push: <strong className="text-emerald-700">Enabled</strong>
              </span>
            ) : browserPerm === 'default' && !isEmbeddedIframe ? (
              <>
                <span>OS desktop push: Ready to enable</span>
                <button
                  type="button"
                  onClick={() => void requestBrowserPush()}
                  className="px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
                >
                  Enable Desktop Push
                </button>
              </>
            ) : isEmbeddedIframe ? (
              <span>
                Embedded preview uses live in-app push banners; OS desktop popups unlock when opened in its own browser tab.
              </span>
            ) : browserPerm === 'denied' ? (
              <span>
                OS desktop push is blocked in browser site settings. Live in-app alerts remain active above.
              </span>
            ) : (
              <span>OS desktop push unavailable on this device. Live in-app alerts remain active above.</span>
            )}
          </div>
        </div>

        <div className="px-6 py-3 border-b border-slate-200">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['all', 'driver', 'customer', 'warehouse', 'admin'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setAudienceFilter(tab)}
                className={`flex-1 py-1.5 px-2 text-xs font-medium rounded-md transition-colors capitalize whitespace-nowrap ${
                  audienceFilter === tab
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {sortedFiltered.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No notifications in this channel yet.
            </div>
          ) : (
            sortedFiltered.map((item) => (
              <div
                key={item.notification_id}
                className={`px-6 py-4 transition-colors ${item.is_read ? 'bg-white' : 'bg-blue-50/40'}`}
              >
                <div className="flex items-start justify-between gap-3 mb-1">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-slate-700 capitalize">{item.audience}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{item.category.replace(/_/g, ' ')}</span>
                    {item.shipment_id && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-slate-700">{item.shipment_id}</span>
                      </>
                    )}
                  </div>
                  {!item.is_read && (
                    <button
                      type="button"
                      onClick={() =>
                        void markNotificationRead(item.notification_id).catch((err) => {
                          setSendFeedback({
                            type: 'error',
                            text: err instanceof Error ? err.message : 'Unable to mark notification as read.',
                          });
                        })
                      }
                      className="text-xs text-blue-700 hover:text-blue-900 font-medium flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Read</span>
                    </button>
                  )}
                </div>
                <p className="text-sm font-semibold text-slate-900 mb-1">{item.title}</p>
                <p className="text-xs text-slate-600 leading-relaxed">{item.message}</p>
              </div>
            ))
          )}
        </div>

        {isAdmin && (
          <form onSubmit={handleBroadcast} className="p-5 border-t border-slate-200 bg-slate-50 space-y-2.5 shrink-0">
            <p className="text-xs font-semibold text-slate-900">Send Instant Operational Alert</p>

            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Alert audience"
                value={broadcastAudience}
                onChange={(e) => setBroadcastAudience(e.target.value as NotificationAudience)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-800"
              >
                <option value="driver">Audience: Driver</option>
                <option value="customer">Audience: Customer</option>
                <option value="warehouse">Audience: Warehouse</option>
                <option value="admin">Audience: Coordinator</option>
              </select>

              <select
                aria-label="Alert category"
                value={broadcastCategory}
                onChange={(e) => setBroadcastCategory(e.target.value as NotificationCategory)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-800"
              >
                <option value="schedule_change">Schedule Change</option>
                <option value="new_assignment">New Assignment</option>
                <option value="out_for_delivery">Out for Delivery</option>
                <option value="delay_alert">Delay Alert</option>
                <option value="dock_congestion">Dock Congestion</option>
              </select>
            </div>

            <input
              type="text"
              value={broadcastTitle}
              onChange={(e) => {
                setBroadcastTitle(e.target.value);
                if (sendFeedback) setSendFeedback(null);
              }}
              placeholder="Alert headline (optional — defaults to category)"
              className="w-full min-w-0 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900"
            />

            <div className="flex gap-2">
              <input
                type="text"
                value={broadcastMsg}
                onChange={(e) => {
                  setBroadcastMsg(e.target.value);
                  if (sendFeedback) setSendFeedback(null);
                }}
                placeholder="Schedule shift, delay notice, or gate instruction..."
                className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900"
              />
              <button
                type="submit"
                disabled={sending || (!broadcastTitle.trim() && !broadcastMsg.trim())}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sending ? 'Sending...' : 'Send'}</span>
              </button>
            </div>

            {sendFeedback && (
              <p
                className={`text-xs font-medium ${
                  sendFeedback.type === 'error' ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {sendFeedback.text}
              </p>
            )}
          </form>
        )}
      </div>
    </div>
  );
};
