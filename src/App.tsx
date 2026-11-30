import { Bell, CheckCheck, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccountSettingsView } from './components/AccountSettingsView';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthModal } from './components/AuthModal';
import { AviatorArena } from './components/AviatorArena';
import { DemoPage } from './components/DemoPage';
import { MyBetsView } from './components/MyBetsView';
import { RewardsView } from './components/RewardsView';
import { SupportView } from './components/SupportView';
import { type ActiveTab, TopBar } from './components/TopBar';
import { WalletView } from './components/WalletView';
import type {
  AdminPredictionsPayload,
  BootstrapStatus,
  ChatMessageItem,
  LiveBetItem,
  OfferItem,
  PlayerNotificationItem,
  PublicGameSnapshot,
  PublicUser,
} from './types';
import { apiRequest, formatDateTime, formatKes } from './utils/api';
import { soundFx } from './utils/sound';

const INITIAL_GAME: PublicGameSnapshot = {
  phase: 'WAITING',
  roundNumber: 1001,
  roundCode: 'BK-1001',
  seedHash: '0000000000000000',
  multiplier: 1.0,
  countdownMs: 5000,
  elapsedMs: 0,
  lastCrashPoint: null,
  history: [],
  activeBets: [],
  connectedCount: 1,
};

interface ToastMessage {
  id: number;
  text: string;
  tone: 'success' | 'error';
}

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/demo')) {
      return 'demo';
    }
    return 'aviator';
  });
  const [game, setGame] = useState<PublicGameSnapshot>(INITIAL_GAME);
  const [guestDemoBalance, setGuestDemoBalance] = useState<number>(100000);
  const [serverDemoBets, setServerDemoBets] = useState<LiveBetItem[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageItem[]>([]);
  const [offers, setOffers] = useState<OfferItem[]>([]);
  const [livePredictions, setLivePredictions] = useState<AdminPredictionsPayload | null>(null);
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus>({
    hasAdmin: false,
    envPasscodeConfigured: false,
    darajaConfigured: false,
  });

  const [authModal, setAuthModal] = useState<'signup' | 'login' | null>(() => {
    try {
      return new URLSearchParams(window.location.search).get('ref') ? 'signup' : null;
    } catch {
      return null;
    }
  });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [notifications, setNotifications] = useState<PlayerNotificationItem[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const tokenRef = useRef<string | null>(null);
  tokenRef.current = token;

  const notify = useCallback((text: string, tone: 'success' | 'error' = 'success') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const refreshBootstrapStatus = useCallback(() => {
    apiRequest<BootstrapStatus>('/api/auth/bootstrap-status')
      .then((res) => {
        if (res && typeof res.hasAdmin === 'boolean') {
          setBootstrapStatus(res);
        }
      })
      .catch(() => {});
  }, []);

  const refreshChat = useCallback((authToken: string | null) => {
    apiRequest<{ messages?: ChatMessageItem[] }>('/api/chat/messages', { token: authToken })
      .then((res) => {
        if (Array.isArray(res?.messages)) {
          setChatMessages(res.messages);
        }
      })
      .catch(() => {});
  }, []);

  const refreshOffers = useCallback(() => {
    apiRequest<{ offers?: OfferItem[] }>('/api/offers')
      .then((res) => {
        if (Array.isArray(res?.offers)) {
          setOffers(res.offers);
        }
      })
      .catch(() => {});
  }, []);

  const refreshNotifications = useCallback((authToken: string | null) => {
    if (!authToken) {
      setNotifications([]);
      return;
    }
    apiRequest<{ notifications?: PlayerNotificationItem[] }>('/api/notifications', { token: authToken })
      .then((res) => {
        if (Array.isArray(res?.notifications)) {
          setNotifications(res.notifications);
        }
      })
      .catch(() => {});
  }, []);

  const refreshDemoState = useCallback((authToken: string | null) => {
    if (!authToken) {
      setServerDemoBets([]);
      return;
    }
    apiRequest<{ demoBalance?: number; demoBets?: LiveBetItem[] }>('/api/demo/state', { token: authToken })
      .then((res) => {
        if (typeof res?.demoBalance === 'number') {
          setUser((prev) => (prev ? { ...prev, demoBalance: res.demoBalance! } : prev));
        }
        if (Array.isArray(res?.demoBets)) {
          setServerDemoBets(res.demoBets);
        }
      })
      .catch(() => {});
  }, []);

  // Initial game snapshot, chat, offers & status
  useEffect(() => {
    apiRequest<PublicGameSnapshot>('/api/game/state')
      .then((snap) => {
        if (snap && Array.isArray(snap.activeBets) && Array.isArray(snap.history)) {
          setGame(snap);
        }
      })
      .catch(() => {});
    refreshBootstrapStatus();
    refreshChat(null);
    refreshOffers();
  }, [refreshBootstrapStatus, refreshChat, refreshOffers]);

  useEffect(() => {
    refreshChat(token);
    refreshNotifications(token);
    refreshDemoState(token);
  }, [token, refreshChat, refreshNotifications, refreshDemoState]);

  // Real-time WebSocket connection with automatic reconnect
  useEffect(() => {
    let closedByUnmount = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closedByUnmount) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const qs = tokenRef.current ? `?token=${encodeURIComponent(tokenRef.current)}` : '';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws${qs}`);
      wsRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            type: string;
            data?: unknown;
            balance?: number;
            demoBalance?: number;
            demoBets?: LiveBetItem[];
            cashoutInfo?: { payout: number; multiplier: number };
          };
          if (msg.type === 'game:state' && msg.data && typeof msg.data === 'object') {
            const snap = msg.data as PublicGameSnapshot;
            if (Array.isArray(snap.activeBets) && Array.isArray(snap.history)) {
              setGame(snap);
            }
          } else if (msg.type === 'admin:predictions' && msg.data) {
            setLivePredictions(msg.data as AdminPredictionsPayload);
          } else if (msg.type === 'chat:message' && msg.data) {
            const payload = msg.data as
              | ChatMessageItem
              | { id: string; kind: 'rain_update'; rain_remaining_slots: number };
            if (payload.kind === 'rain_update') {
              setChatMessages((prev) => {
                const list = Array.isArray(prev) ? prev : [];
                return list.map((m) =>
                  m.id === payload.id
                    ? { ...m, rain_remaining_slots: payload.rain_remaining_slots }
                    : m
                );
              });
            } else {
              const chatItem = payload as ChatMessageItem;
              setChatMessages((prev) => {
                const list = Array.isArray(prev) ? prev : [];
                if (list.some((m) => m.id === chatItem.id)) return list;
                return [...list.slice(-44), chatItem];
              });
            }
          } else if (msg.type === 'offers:update') {
            refreshOffers();
          } else if (msg.type === 'notifications:update') {
            refreshNotifications(tokenRef.current);
          } else if (msg.type === 'wallet:update' && typeof msg.balance === 'number') {
            setUser((prev) => (prev ? { ...prev, balance: msg.balance! } : prev));
            if (msg.cashoutInfo) {
              soundFx.playCashout();
              notify(
                `Auto Cash Out ${msg.cashoutInfo.multiplier.toFixed(2)}x · Won ${formatKes(msg.cashoutInfo.payout)}`,
                'success'
              );
            }
          } else if (msg.type === 'demo:wallet:update' && typeof msg.demoBalance === 'number') {
            setUser((prev) => (prev ? { ...prev, demoBalance: msg.demoBalance! } : prev));
            if (msg.cashoutInfo) {
              soundFx.playCashout();
              notify(
                `Demo Auto Cash Out ${msg.cashoutInfo.multiplier.toFixed(2)}x · +${formatKes(msg.cashoutInfo.payout)} (Demo)`,
                'success'
              );
            }
          } else if (msg.type === 'demo:bets:update' && Array.isArray(msg.demoBets)) {
            setServerDemoBets(msg.demoBets);
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      ws.onclose = () => {
        if (!closedByUnmount) {
          reconnectTimer = setTimeout(connect, 1800);
        }
      };
    };

    connect();
    return () => {
      closedByUnmount = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [notify, refreshOffers, refreshNotifications]);

  // Sync auth token over active WebSocket when signing in/out
  useEffect(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'auth', token: token || '' }));
    }
  }, [token]);

  function handleAuthSuccess(newToken: string, newUser: PublicUser) {
    setToken(newToken);
    setUser(newUser);
    setAuthModal(null);
    refreshBootstrapStatus();
    notify(`Welcome, ${newUser.fullName}!`, 'success');
  }

  const navigateTab = useCallback((tab: ActiveTab) => {
    setShowNotifications(false);
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      const targetPath = tab === 'demo' ? '/demo' : '/';
      if (window.location.pathname !== targetPath) {
        window.history.pushState(null, '', targetPath);
      }
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setShowNotifications(false);
      setActiveTab(window.location.pathname.startsWith('/demo') ? 'demo' : 'aviator');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function handleLogout() {
    setToken(null);
    setUser(null);
    setServerDemoBets([]);
    setLivePredictions(null);
    setNotifications([]);
    setShowNotifications(false);
    navigateTab('aviator');
    notify('Signed out of BETKENYA.', 'success');
  }

  async function handleMarkNotificationsRead() {
    if (!token) return;
    try {
      await apiRequest('/api/notifications/read', { method: 'POST', token });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: 1 })));
    } catch {
      // Ignore silent read error
    }
  }

  function handleBalanceChange(newBalance: number) {
    setUser((prev) => (prev ? { ...prev, balance: newBalance } : prev));
  }

  const handleDemoBalanceChange = useCallback(
    (newDemoBalance: number) => {
      if (user) {
        setUser((prev) => (prev ? { ...prev, demoBalance: newDemoBalance } : prev));
      } else {
        setGuestDemoBalance(newDemoBalance);
      }
    },
    [user]
  );

  const handleResetDemoBalance = useCallback(async () => {
    if (user && token) {
      try {
        const res = await apiRequest<{ demoBalance: number }>('/api/demo/reset', { method: 'POST', token });
        setUser((prev) => (prev ? { ...prev, demoBalance: res.demoBalance } : prev));
        notify('Demo balance reset to KES 100,000.00.', 'success');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not reset demo balance.', 'error');
      }
    } else {
      setGuestDemoBalance(100000);
      notify('Demo balance reset to KES 100,000.00.', 'success');
    }
  }, [user, token, notify]);

  function handleMarkRainClaimed(rainId: string, remainingSlots: number) {
    setChatMessages((prev) => {
      const list = Array.isArray(prev) ? prev : [];
      return list.map((m) =>
        m.id === rainId
          ? { ...m, claimedByMe: true, rain_remaining_slots: remainingSlots }
          : m
      );
    });
  }

  const unreadNotifications = notifications.filter((n) => !n.isRead).length;
  const activeDemoBalance = user ? user.demoBalance : guestDemoBalance;

  return (
    <div className="flex min-h-screen flex-col bg-[#090C12] text-[#F8FAFC]">
      <TopBar
        user={user}
        activeTab={activeTab}
        demoBalance={activeDemoBalance}
        unreadNotifications={unreadNotifications}
        onSelectTab={navigateTab}
        onToggleNotifications={() => {
          const next = !showNotifications;
          setShowNotifications(next);
          if (next && token) {
            refreshNotifications(token);
          }
        }}
        onOpenAuth={(mode) => setAuthModal(mode)}
        onLogout={handleLogout}
      />

      <main className="flex-1">
        {/* Clean onboarding bar for new visitors before signup */}
        {!user && activeTab === 'aviator' && (
          <div className="border-b border-white/[0.07] bg-[#0E131E]">
            <div className="mx-auto flex max-w-[1440px] flex-col items-start justify-between gap-3 px-4 py-3 sm:flex-row sm:items-center sm:px-6">
              <h1 className="font-display text-base font-bold text-white">
                BETKENYA Aviator
              </h1>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => navigateTab('demo')}
                  className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 transition-colors whitespace-nowrap cursor-pointer"
                >
                  Demo (100K)
                </button>
                <button
                  type="button"
                  onClick={() => setAuthModal('login')}
                  className="rounded-lg border border-white/15 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-white/5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => setAuthModal('signup')}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 transition-colors whitespace-nowrap cursor-pointer"
                >
                  Create Account
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'aviator' && (
          <AviatorArena
            game={game}
            user={user}
            token={token}
            chatMessages={chatMessages}
            offers={offers}
            onBalanceChange={handleBalanceChange}
            onRainClaimed={handleMarkRainClaimed}
            onRequireAuth={() => setAuthModal('signup')}
            onOpenWallet={() => (user ? navigateTab('wallet') : setAuthModal('signup'))}
            onNotify={notify}
          />
        )}

        {activeTab === 'demo' && (
          <DemoPage
            game={game}
            user={user}
            token={token}
            demoBalance={activeDemoBalance}
            serverDemoBets={serverDemoBets}
            onServerDemoBetsChange={setServerDemoBets}
            onDemoBalanceChange={handleDemoBalanceChange}
            onResetDemoBalance={handleResetDemoBalance}
            onOpenLive={() => navigateTab('aviator')}
            onNotify={notify}
          />
        )}

        {activeTab === 'rewards' && (
          <RewardsView
            user={user}
            token={token}
            onBalanceChange={handleBalanceChange}
            onOpenWallet={() => (user ? navigateTab('wallet') : setAuthModal('signup'))}
            onRequireAuth={() => setAuthModal('signup')}
            onNotify={notify}
          />
        )}

        {activeTab === 'wallet' && user && token && (
          <WalletView
            user={user}
            token={token}
            bootstrapStatus={bootstrapStatus}
            onBalanceChange={handleBalanceChange}
            onNotify={notify}
          />
        )}

        {activeTab === 'bets' && user && token && <MyBetsView token={token} />}

        {activeTab === 'support' && (
          <SupportView
            user={user}
            token={token}
            onRequireAuth={() => setAuthModal('signup')}
            onNotify={notify}
          />
        )}

        {activeTab === 'account' && user && token && (
          <AccountSettingsView
            user={user}
            token={token}
            onUserUpdate={(updatedUser) => setUser(updatedUser)}
            onNotify={notify}
          />
        )}

        {activeTab === 'admin' && user?.role === 'admin' && token && (
          <AdminDashboard
            token={token}
            currentUser={user}
            game={game}
            livePredictions={livePredictions}
            onAdminBalanceChange={handleBalanceChange}
            onNotify={notify}
          />
        )}
      </main>

      {showNotifications && user && (
        <div className="fixed inset-0 z-40 flex items-start justify-end bg-black/50 p-4 pt-16 sm:p-6 sm:pt-20">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0F1623] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-rose-400" />
                <h2 className="font-display text-sm font-bold text-white">Notifications</h2>
                {unreadNotifications > 0 && (
                  <span className="text-xs font-semibold text-rose-400">
                    ({unreadNotifications} new)
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {unreadNotifications > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkNotificationsRead}
                    className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/5 hover:text-white cursor-pointer"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    Mark read
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowNotifications(false)}
                  aria-label="Close notifications"
                  className="rounded-md p-1 text-slate-400 hover:bg-white/5 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="max-h-[420px] overflow-y-auto divide-y divide-white/[0.06]">
              {notifications.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-slate-500">
                  No notifications yet. Promotions, tournament wins, and wallet updates appear here.
                </div>
              ) : (
                notifications.map((item) => (
                  <div
                    key={item.id}
                    className={`px-4 py-3 ${!item.isRead ? 'bg-rose-500/[0.05]' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-white">{item.title}</div>
                      <span className="text-[10px] text-slate-500 whitespace-nowrap">
                        {formatDateTime(item.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-300 leading-relaxed">{item.message}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <footer className="border-t border-white/[0.06] bg-[#090C12] py-4 text-center text-xs text-slate-500">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
          ©2026 BETKENYA. All Rights Reserved.
        </div>
      </footer>

      {authModal && (
        <AuthModal
          initialMode={authModal}
          onClose={() => setAuthModal(null)}
          onSuccess={handleAuthSuccess}
        />
      )}

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`rounded-lg border px-4 py-3 text-xs font-medium shadow-xl backdrop-blur-md ${
                t.tone === 'success'
                  ? 'border-emerald-500/30 bg-[#0B1F17]/95 text-emerald-200'
                  : 'border-rose-500/30 bg-[#250D14]/95 text-rose-200'
              }`}
            >
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
