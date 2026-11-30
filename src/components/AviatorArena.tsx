import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudRain,
  Megaphone,
  Send,
  ShieldCheck,
  Trophy,
  X,
} from 'lucide-react';
import type {
  ChatMessageItem,
  FlightStatsPayload,
  LiveBetItem,
  OfferItem,
  PlayerBetRecord,
  PublicGameSnapshot,
  PublicUser,
  RoundHistoryItem,
  TopWinRecord,
} from '../types';
import { apiRequest, formatDateTime, formatKes, formatTime } from '../utils/api';
import { soundFx } from '../utils/sound';
import { FlightCanvas } from './FlightCanvas';

interface AviatorArenaProps {
  game: PublicGameSnapshot;
  user: PublicUser | null;
  token: string | null;
  chatMessages: ChatMessageItem[];
  offers: OfferItem[];
  onBalanceChange: (newBalance: number) => void;
  onRainClaimed: (rainId: string, remainingSlots: number) => void;
  onRequireAuth: () => void;
  onOpenWallet: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

interface PanelState {
  mode: 'bet' | 'auto';
  stake: string;
  autoCashoutEnabled: boolean;
  autoCashoutValue: string;
  autoBetActive: boolean;
  autoRoundsLeft: number;
  autoRoundsTotal: number;
  stopOnWinEnabled: boolean;
  stopOnWinAmount: string;
  lastAutoRoundPlaced: number | null;
  submitting: boolean;
}

type LeftFeedTab = 'all' | 'my' | 'top' | 'chat';

function getMultiplierColor(val: number): string {
  if (val >= 10) return 'text-amber-400 border-amber-500/30 bg-amber-500/10';
  if (val >= 2) return 'text-sky-400 border-sky-500/30 bg-sky-500/10';
  return 'text-slate-300 border-white/10 bg-[#151B26]';
}

export function AviatorArena({
  game,
  user,
  token,
  chatMessages,
  offers,
  onBalanceChange,
  onRainClaimed,
  onRequireAuth,
  onOpenWallet,
  onNotify,
}: AviatorArenaProps) {
  const [offerIdx, setOfferIdx] = useState(0);
  const [brokenOfferIds, setBrokenOfferIds] = useState<Record<string, boolean>>({});

  // Provably Fair modal & SHA-256 verification state
  const [selectedRound, setSelectedRound] = useState<RoundHistoryItem | null>(null);
  const [verifiedHash, setVerifiedHash] = useState<string | null>(null);

  // Left feed tabs state
  const [feedTab, setFeedTab] = useState<LeftFeedTab>('all');
  const [myBets, setMyBets] = useState<PlayerBetRecord[]>([]);
  const [topPeriod, setTopPeriod] = useState<'day' | 'week' | 'all'>('all');
  const [topMetric, setTopMetric] = useState<'payout' | 'multiplier'>('payout');
  const [topPayouts, setTopPayouts] = useState<TopWinRecord[]>([]);
  const [topMultipliers, setTopMultipliers] = useState<TopWinRecord[]>([]);

  // Live Chat input state
  const [chatText, setChatText] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Hot/Cold Flight Stats drawer state
  const [showStats, setShowStats] = useState(false);
  const [flightStats, setFlightStats] = useState<FlightStatsPayload | null>(null);

  const [panels, setPanels] = useState<[PanelState, PanelState]>([
    {
      mode: 'bet',
      stake: '100',
      autoCashoutEnabled: false,
      autoCashoutValue: '2.00',
      autoBetActive: false,
      autoRoundsLeft: 0,
      autoRoundsTotal: 10,
      stopOnWinEnabled: false,
      stopOnWinAmount: '5000',
      lastAutoRoundPlaced: null,
      submitting: false,
    },
    {
      mode: 'bet',
      stake: '500',
      autoCashoutEnabled: false,
      autoCashoutValue: '3.00',
      autoBetActive: false,
      autoRoundsLeft: 0,
      autoRoundsTotal: 10,
      stopOnWinEnabled: false,
      stopOnWinAmount: '10000',
      lastAutoRoundPlaced: null,
      submitting: false,
    },
  ]);

  // Load My Bets or Top Wins when those tabs are opened
  useEffect(() => {
    if (feedTab === 'my' && token) {
      apiRequest<{ bets: PlayerBetRecord[] }>('/api/game/my-bets', { token })
        .then((res) => setMyBets(res.bets))
        .catch(() => {});
    } else if (feedTab === 'top') {
      apiRequest<{ topPayouts: TopWinRecord[]; topMultipliers: TopWinRecord[] }>(
        `/api/game/top-wins?period=${topPeriod}`
      )
        .then((res) => {
          setTopPayouts(res.topPayouts);
          setTopMultipliers(res.topMultipliers);
        })
        .catch(() => {});
    }
  }, [feedTab, topPeriod, token, game.phase]);

  useEffect(() => {
    if (feedTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages, feedTab]);

  // Refresh Hot/Cold Flight Stats when opened or when a round finishes
  useEffect(() => {
    if (!showStats) return;
    apiRequest<FlightStatsPayload>('/api/game/stats')
      .then((res) => setFlightStats(res))
      .catch(() => {});
  }, [showStats, game.phase]);

  // Auto-Bet Engine: fires real-money bets automatically on new WAITING round
  useEffect(() => {
    if (game.phase !== 'WAITING' || !user || !token) return;

    ([0, 1] as const).forEach((idx) => {
      const p = panels[idx];
      if (!p.autoBetActive || p.autoRoundsLeft <= 0) return;
      if (p.lastAutoRoundPlaced === game.roundNumber) return;

      const alreadyPlaced = game.activeBets.some(
        (b) => b.userId === user.id && b.panelIndex === idx
      );
      if (alreadyPlaced) return;

      const stake = Number(p.stake);
      const autoCashout = p.autoCashoutEnabled ? Number(p.autoCashoutValue) : null;

      setPanels((prev) => {
        const next: [PanelState, PanelState] = [{ ...prev[0] }, { ...prev[1] }];
        next[idx].lastAutoRoundPlaced = game.roundNumber;
        next[idx].autoRoundsLeft = Math.max(0, next[idx].autoRoundsLeft - 1);
        if (next[idx].autoRoundsLeft === 0) {
          next[idx].autoBetActive = false;
        }
        return next;
      });

      apiRequest<{ balance: number }>('/api/game/bet', {
        method: 'POST',
        token,
        body: { panelIndex: idx, stake, autoCashout },
      })
        .then((res) => {
          onBalanceChange(res.balance);
          soundFx.playBetPlaced();
        })
        .catch((err) => {
          setPanels((prev) => {
            const next: [PanelState, PanelState] = [{ ...prev[0] }, { ...prev[1] }];
            next[idx].autoBetActive = false;
            next[idx].autoRoundsLeft = 0;
            return next;
          });
          onNotify(err instanceof Error ? err.message : 'Auto-bet stopped.', 'error');
        });
    });
  }, [game.phase, game.roundNumber, game.activeBets, user, token, panels, onBalanceChange, onNotify]);

  function updatePanel(idx: 0 | 1, patch: Partial<PanelState>) {
    setPanels((prev) => {
      const next: [PanelState, PanelState] = [{ ...prev[0] }, { ...prev[1] }];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }

  function getMyPanelBet(panelIndex: 0 | 1): LiveBetItem | undefined {
    if (!user) return undefined;
    return game.activeBets.find(
      (b) => b.userId === user.id && b.panelIndex === panelIndex && (b.status === 'ACTIVE' || b.status === 'QUEUED')
    );
  }

  async function handlePlaceBet(panelIndex: 0 | 1) {
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    const p = panels[panelIndex];
    const stake = Number(p.stake);
    const autoCashout = p.autoCashoutEnabled ? Number(p.autoCashoutValue) : null;

    updatePanel(panelIndex, { submitting: true });
    try {
      const res = await apiRequest<{ balance: number }>('/api/game/bet', {
        method: 'POST',
        token,
        body: { panelIndex, stake, autoCashout },
      });
      onBalanceChange(res.balance);
      soundFx.playBetPlaced();
    } catch (err) {
      soundFx.playError();
      onNotify(err instanceof Error ? err.message : 'Unable to place bet.', 'error');
    } finally {
      updatePanel(panelIndex, { submitting: false });
    }
  }

  async function handleCancelBet(panelIndex: 0 | 1) {
    if (!token) return;
    updatePanel(panelIndex, { submitting: true });
    try {
      const res = await apiRequest<{ balance: number }>('/api/game/cancel', {
        method: 'POST',
        token,
        body: { panelIndex },
      });
      onBalanceChange(res.balance);
      soundFx.playBetCancelled();
      onNotify('Bet cancelled and refunded to wallet.', 'success');
    } catch (err) {
      soundFx.playError();
      onNotify(err instanceof Error ? err.message : 'Unable to cancel bet.', 'error');
    } finally {
      updatePanel(panelIndex, { submitting: false });
    }
  }

  async function handleCashout(panelIndex: 0 | 1) {
    if (!token) return;
    updatePanel(panelIndex, { submitting: true });
    try {
      const res = await apiRequest<{ payout: number; multiplier: number; balance: number }>('/api/game/cashout', {
        method: 'POST',
        token,
        body: { panelIndex },
      });
      onBalanceChange(res.balance);
      soundFx.playCashout();
      onNotify(`Cashed out ${res.multiplier.toFixed(2)}x · Won ${formatKes(res.payout)}`, 'success');

      const p = panels[panelIndex];
      if (p.autoBetActive && p.stopOnWinEnabled && res.payout >= Number(p.stopOnWinAmount)) {
        updatePanel(panelIndex, { autoBetActive: false, autoRoundsLeft: 0 });
        onNotify(`Auto-Bet stopped: single win target reached (${formatKes(res.payout)}).`, 'success');
      }
    } catch (err) {
      soundFx.playError();
      onNotify(err instanceof Error ? err.message : 'Cash out missed.', 'error');
    } finally {
      updatePanel(panelIndex, { submitting: false });
    }
  }

  async function handleHalfCashout(panelIndex: 0 | 1) {
    if (!token) return;
    updatePanel(panelIndex, { submitting: true });
    try {
      const res = await apiRequest<{
        payout: number;
        multiplier: number;
        balance: number;
        remainingStake: number;
      }>('/api/game/cashout-half', {
        method: 'POST',
        token,
        body: { panelIndex },
      });
      onBalanceChange(res.balance);
      soundFx.playCashout();
      onNotify(
        `50% Cashed Out at ${res.multiplier.toFixed(2)}x (+${formatKes(res.payout)}) · KES ${res.remainingStake.toFixed(0)} still flying!`,
        'success'
      );
    } catch (err) {
      soundFx.playError();
      onNotify(err instanceof Error ? err.message : '50% Cash out unavailable.', 'error');
    } finally {
      updatePanel(panelIndex, { submitting: false });
    }
  }

  function handleToggleAutoBet(panelIndex: 0 | 1) {
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    const p = panels[panelIndex];
    if (p.autoBetActive) {
      updatePanel(panelIndex, { autoBetActive: false, autoRoundsLeft: 0 });
      onNotify(`Panel ${panelIndex + 1} Auto-Bet stopped.`, 'success');
    } else {
      updatePanel(panelIndex, {
        autoBetActive: true,
        autoRoundsLeft: p.autoRoundsTotal,
        lastAutoRoundPlaced: null,
      });
      onNotify(`Panel ${panelIndex + 1} Auto-Bet started (${p.autoRoundsTotal} rounds).`, 'success');
    }
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    const msg = chatText.trim();
    if (!msg) return;
    setSendingChat(true);
    try {
      await apiRequest('/api/chat/send', {
        method: 'POST',
        token,
        body: { message: msg },
      });
      setChatText('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to send message.', 'error');
    } finally {
      setSendingChat(false);
    }
  }

  async function handleClaimRain(rainId: string) {
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    try {
      const res = await apiRequest<{ amount: number; balance: number; remainingSlots: number }>(
        `/api/chat/rain/${rainId}/claim`,
        { method: 'POST', token }
      );
      onBalanceChange(res.balance);
      onRainClaimed(rainId, res.remainingSlots);
      soundFx.playCashout();
      onNotify(`Claimed ${formatKes(res.amount)} Free-Bet Rain!`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to claim Rain bonus.', 'error');
    }
  }

  async function handleVerifySeed(seed: string) {
    const buf = new TextEncoder().encode(seed);
    const digest = await window.crypto.subtle.digest('SHA-256', buf);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    setVerifiedHash(hex);
  }

  const totalPool = useMemo(
    () => game.activeBets.reduce((sum, b) => sum + b.stake, 0),
    [game.activeBets]
  );

  const displayedTopWins = topMetric === 'payout' ? topPayouts : topMultipliers;
  const activeOffer = offers.length > 0 ? offers[offerIdx % offers.length] : null;

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-4 sm:px-6 space-y-4">
      {activeOffer && (
        <div className="relative overflow-hidden rounded-xl border border-amber-500/25 bg-gradient-to-r from-[#131926] via-[#111622] to-[#1A1320]">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-3 sm:p-4">
            <div className="h-28 sm:h-20 sm:w-44 w-full shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#090C12] flex items-center justify-center">
              {!brokenOfferIds[activeOffer.id] ? (
                <img
                  src={activeOffer.imageUrl}
                  alt={activeOffer.title}
                  referrerPolicy="no-referrer"
                  onError={() => setBrokenOfferIds((prev) => ({ ...prev, [activeOffer.id]: true }))}
                  className="h-full w-full object-cover"
                />
              ) : (
                <Megaphone className="h-7 w-7 text-amber-400/60" />
              )}
            </div>

            <div className="flex-1 min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
                {activeOffer.title}
              </h2>
              <p className="mt-0.5 text-xs sm:text-sm text-slate-300 line-clamp-2">
                {activeOffer.message}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {offers.length > 1 && (
                <div className="flex items-center gap-1 mr-1">
                  <button
                    type="button"
                    aria-label="Previous offer"
                    onClick={() => setOfferIdx((prev) => (prev - 1 + offers.length) % offers.length)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#0B0F17] text-slate-300 hover:text-white cursor-pointer"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next offer"
                    onClick={() => setOfferIdx((prev) => (prev + 1) % offers.length)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#0B0F17] text-slate-300 hover:text-white cursor-pointer"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
              {activeOffer.ctaLabel && (
                <button
                  type="button"
                  onClick={onOpenWallet}
                  className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-[#1C1400] hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {activeOffer.ctaLabel}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Community & Leaderboard Feed (4 cols on desktop) */}
        <aside className="order-2 flex flex-col rounded-xl border border-white/[0.08] bg-[#111622] lg:order-1 lg:col-span-4 h-[540px] lg:h-[640px]">
          {/* Segmented Feed Tabs */}
          <div className="border-b border-white/[0.06] p-2.5">
            <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#0B0F17] p-1 border border-white/[0.06]">
              {[
                { id: 'all' as const, label: 'All Bets' },
                { id: 'my' as const, label: 'My Bets' },
                { id: 'top' as const, label: 'Top Wins' },
                { id: 'chat' as const, label: 'Chat' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFeedTab(t.id)}
                  className={`rounded-md py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    feedTab === t.id ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* TAB 1: ALL BETS */}
          {feedTab === 'all' && (
            <>
              <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-2.5 text-xs">
                <span className="text-slate-400 tabular-nums">
                  {game.activeBets.length} Bets · Pool {formatKes(totalPool)}
                </span>
                <span className="font-mono text-slate-300">{game.roundCode}</span>
              </div>
              <div className="grid grid-cols-4 border-b border-white/[0.06] px-4 py-2 text-[11px] font-medium text-slate-500">
                <span>Player</span>
                <span className="text-right">Stake</span>
                <span className="text-right">Odds</span>
                <span className="text-right">Payout</span>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-white/[0.04]">
                {game.activeBets.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                    <p className="text-sm font-medium text-slate-300">No bets placed in {game.roundCode} yet</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Place a stake on Panel 1 or Panel 2 to join the flight.
                    </p>
                  </div>
                ) : (
                  game.activeBets.map((b) => {
                    const isMine = user?.id === b.userId;
                    return (
                      <div
                        key={b.id}
                        className={`grid grid-cols-4 items-center px-4 py-2.5 text-xs tabular-nums ${
                          b.status === 'CASHED_OUT'
                            ? 'bg-emerald-500/[0.07]'
                            : isMine
                              ? 'bg-rose-500/[0.06]'
                              : ''
                        }`}
                      >
                        <span className="truncate font-medium text-slate-200 pr-2">
                          {b.username}
                          {isMine ? ' (You)' : ''}
                        </span>
                        <span className="text-right font-mono text-slate-300">{b.stake.toFixed(0)}</span>
                        <span className="text-right font-mono">
                          {b.status === 'CASHED_OUT' && b.cashoutMultiplier ? (
                            <span className="text-emerald-400 font-semibold">{b.cashoutMultiplier.toFixed(2)}x</span>
                          ) : b.status === 'QUEUED' ? (
                            <span className="text-amber-400">Queued</span>
                          ) : b.status === 'LOST' ? (
                            <span className="text-rose-400">Lost</span>
                          ) : game.phase === 'WAITING' ? (
                            <span className="text-sky-400">Ready</span>
                          ) : (
                            <span className="text-slate-400">Flying</span>
                          )}
                        </span>
                        <span className="text-right font-mono font-semibold">
                          {b.payout > 0 ? (
                            <span className="text-emerald-400">{b.payout.toFixed(2)}</span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* TAB 2: MY BETS */}
          {feedTab === 'my' && (
            <div className="flex-1 overflow-y-auto">
              {!user ? (
                <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                  <p className="text-sm font-medium text-slate-300">Sign in to view your bets</p>
                  <button
                    type="button"
                    onClick={onRequireAuth}
                    className="mt-3 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 cursor-pointer"
                  >
                    Sign In / Sign Up
                  </button>
                </div>
              ) : myBets.length === 0 ? (
                <div className="px-6 py-16 text-center text-xs text-slate-400">
                  No personal bets recorded yet.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.04]">
                  {myBets.map((b) => (
                    <div key={b.id} className="flex items-center justify-between px-4 py-2.5 text-xs tabular-nums">
                      <div>
                        <div className="font-mono text-slate-200">
                          BK-{b.roundId} · {formatKes(b.stake)}
                        </div>
                        <div className="text-[11px] text-slate-500">{formatDateTime(b.createdAt)}</div>
                      </div>
                      <div className="text-right">
                        {b.payout > 0 ? (
                          <div className="font-mono font-semibold text-emerald-400">
                            +{formatKes(b.payout)}
                          </div>
                        ) : (
                          <div className="font-mono text-rose-400">Flew Away</div>
                        )}
                        <div className="font-mono text-[11px] text-slate-400">
                          {b.cashoutMultiplier ? `${b.cashoutMultiplier.toFixed(2)}x` : '—'}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: TOP WINS & BIGGEST MULTIPLIERS */}
          {feedTab === 'top' && (
            <div className="flex flex-1 flex-col overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2">
                <div className="flex items-center gap-1 text-[11px]">
                  {(['day', 'week', 'all'] as const).map((per) => (
                    <button
                      key={per}
                      type="button"
                      onClick={() => setTopPeriod(per)}
                      className={`rounded px-2 py-1 font-medium capitalize cursor-pointer ${
                        topPeriod === per ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {per === 'all' ? 'All Time' : per}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setTopMetric('payout')}
                    className={`rounded px-2 py-1 font-medium cursor-pointer ${
                      topMetric === 'payout' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'
                    }`}
                  >
                    Payouts
                  </button>
                  <button
                    type="button"
                    onClick={() => setTopMetric('multiplier')}
                    className={`rounded px-2 py-1 font-medium cursor-pointer ${
                      topMetric === 'multiplier' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'
                    }`}
                  >
                    Odds
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-white/[0.04]">
                {displayedTopWins.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                    <Trophy className="h-8 w-8 text-amber-500/40 mb-2" />
                    <p className="text-sm font-medium text-slate-300">No winning flights in this window yet</p>
                    <p className="mt-1 text-xs text-slate-500">Cash out big to claim #1 on the leaderboard.</p>
                  </div>
                ) : (
                  displayedTopWins.map((win, idx) => (
                    <div key={win.id} className="flex items-center justify-between px-4 py-2.5 text-xs tabular-nums">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono text-[11px] font-bold text-amber-400 w-5 shrink-0">
                          #{idx + 1}
                        </span>
                        <div className="truncate">
                          <div className="font-semibold text-white truncate">{win.username}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            Stake {formatKes(win.stake)}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono font-bold text-emerald-400">{formatKes(win.payout)}</div>
                        <div className="font-mono text-[11px] text-amber-300">
                          {Number(win.cashoutMultiplier).toFixed(2)}x
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 4: LIVE PLAYER CHAT & RAIN PROMOS */}
          {feedTab === 'chat' && (
            <div className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto space-y-2.5 p-3">
                {chatMessages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    Chat room open. Say hello to fellow flyers!
                  </div>
                ) : (
                  chatMessages.map((m) => {
                    if (m.kind === 'rain') {
                      const depleted = m.rain_remaining_slots <= 0;
                      return (
                        <div
                          key={m.id}
                          className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                              <CloudRain className="h-3.5 w-3.5" />
                              <span>Free-Bet Rain Drop</span>
                            </span>
                            <span className="font-mono text-[11px] text-emerald-200 tabular-nums">
                              {m.rain_remaining_slots}/{m.rain_slots} left
                            </span>
                          </div>
                          <div className="mt-1 font-mono text-sm font-bold text-white">
                            {formatKes(m.rain_amount)} per player
                          </div>
                          <div className="mt-0.5 text-[11px] text-emerald-200/80">
                            KES 200+ deposit required
                          </div>
                          <button
                            type="button"
                            disabled={depleted || m.claimedByMe}
                            onClick={() => handleClaimRain(m.id)}
                            className="mt-2 w-full rounded-md bg-emerald-600 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:bg-white/10 disabled:text-slate-400 cursor-pointer"
                          >
                            {m.claimedByMe
                              ? 'Claimed'
                              : depleted
                                ? 'All Spots Claimed'
                                : `Claim ${formatKes(m.rain_amount)}`}
                          </button>
                        </div>
                      );
                    }

                    if (m.kind === 'withdrawal') {
                      return (
                        <div
                          key={m.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.06] px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <ArrowUpRight className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                            <div className="truncate">
                              <span className="font-semibold text-white">{m.username}</span>{' '}
                              <span className="text-emerald-300">{m.message}</span>
                            </div>
                          </div>
                          <span className="font-mono text-[10px] text-slate-500 shrink-0 tabular-nums">
                            {formatTime(m.created_at)}
                          </span>
                        </div>
                      );
                    }

                    if (m.kind === 'offer') {
                      return (
                        <div
                          key={m.id}
                          className="rounded-lg border border-amber-500/35 bg-amber-500/12 px-3 py-2.5 text-xs"
                        >
                          <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                            <Megaphone className="h-3.5 w-3.5" />
                            <span>{m.username}</span>
                          </div>
                          <div className="mt-1 text-amber-50 leading-relaxed">{m.message}</div>
                        </div>
                      );
                    }

                    if (m.kind === 'big_win') {
                      return (
                        <div
                          key={m.id}
                          className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs"
                        >
                          <div className="font-semibold text-amber-300">{m.username}</div>
                          <div className="text-amber-100">{m.message}</div>
                        </div>
                      );
                    }

                    return (
                      <div key={m.id} className="rounded-lg border border-white/[0.06] bg-[#0B0F17] px-3 py-2 text-xs leading-relaxed">
                        <span className="font-semibold text-amber-400">{m.username}</span>
                        <span className="mx-1.5 text-slate-600">·</span>
                        <span className="text-slate-200 break-words">{m.message}</span>
                        <span className="ml-2 font-mono text-[10px] text-slate-600">
                          {formatTime(m.created_at)}
                        </span>
                      </div>
                    );
                  })
                )}
                <div ref={chatEndRef} />
              </div>

              {user?.role === 'admin' && (
                <form onSubmit={handleSendChat} className="border-t border-white/[0.06] p-2.5 flex gap-2">
                  <input
                    type="text"
                    maxLength={250}
                    value={chatText}
                    onChange={(e) => setChatText(e.target.value)}
                    placeholder="Send offer or announcement to chat..."
                    className="flex-1 rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={sendingChat}
                    aria-label="Send message"
                    className="flex h-8 w-9 items-center justify-center rounded-lg bg-amber-500 text-[#1C1400] hover:bg-amber-400 disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
              )}
            </div>
          )}
        </aside>

        {/* Right Flight Arena + Dual Bet Panels (8 cols on desktop) */}
        <section className="order-1 flex flex-col gap-4 lg:order-2 lg:col-span-8">
          {/* Multiplier History Ribbon */}
          <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#111622] px-3 py-2.5">
            <span className="text-xs font-medium text-slate-400 whitespace-nowrap shrink-0 pr-1">
              Recent Rounds
            </span>
            <div className="flex flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
              {game.history.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSelectedRound(item);
                    setVerifiedHash(null);
                  }}
                  className={`rounded-md border px-2.5 py-1 font-mono text-xs font-semibold tabular-nums whitespace-nowrap shrink-0 hover:brightness-125 transition-all cursor-pointer ${getMultiplierColor(
                    item.crashPoint
                  )}`}
                >
                  {item.crashPoint.toFixed(2)}x
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowStats((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                showStats
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                  : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:text-white'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>Trends</span>
            </button>
          </div>

          {/* Expandable Hot/Cold Trends & Analytics Panel */}
          {showStats && flightStats && (
            <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-4 space-y-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs tabular-nums">
                <div className="rounded-lg border border-white/[0.06] bg-[#0B0F17] p-3">
                  <div className="text-[11px] text-slate-400">Since Last 10x+</div>
                  <div className="mt-0.5 font-mono text-base font-bold text-amber-400">
                    {flightStats.roundsSince10x} rounds
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    {flightStats.last10xMultiplier
                      ? `Last: ${flightStats.last10xMultiplier.toFixed(2)}x`
                      : 'None in 50 rounds'}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0B0F17] p-3">
                  <div className="text-[11px] text-slate-400">Since Last 5x+</div>
                  <div className="mt-0.5 font-mono text-base font-bold text-sky-400">
                    {flightStats.roundsSince5x} rounds
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    Peak (50): {flightStats.highestRecent.toFixed(2)}x
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0B0F17] p-3 col-span-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
                    <span>Last {flightStats.sampleSize} Rounds Distribution</span>
                    <span className="font-mono">
                      &lt;2x {flightStats.distribution.below2xPct}% · 2–10x {flightStats.distribution.mid2to10xPct}% · 10x+ {flightStats.distribution.high10xPlusPct}%
                    </span>
                  </div>
                  <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="bg-slate-500"
                      style={{ width: `${flightStats.distribution.below2xPct}%` }}
                    />
                    <div
                      className="bg-sky-500"
                      style={{ width: `${flightStats.distribution.mid2to10xPct}%` }}
                    />
                    <div
                      className="bg-amber-400"
                      style={{ width: `${flightStats.distribution.high10xPlusPct}%` }}
                    />
                  </div>
                  {flightStats.recentBiggestWins.length > 0 && (
                    <div className="mt-2 flex items-center gap-3 overflow-x-auto text-[11px] text-slate-300">
                      <span className="text-slate-500 shrink-0">Hot Cashouts:</span>
                      {flightStats.recentBiggestWins.slice(0, 3).map((w) => (
                        <span key={w.id} className="font-mono whitespace-nowrap shrink-0">
                          {w.username.split(' ')[0]} ·{' '}
                          <span className="text-emerald-400">{w.multiplier.toFixed(2)}x</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Live Flight Canvas Stage */}
          <FlightCanvas game={game} mode="real" />

          {/* Dual Bet Control Panels with Manual / Auto-Bet & 50% Half Cash Out */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {([0, 1] as const).map((panelIndex) => {
              const p = panels[panelIndex];
              const myBet = getMyPanelBet(panelIndex);
              const numericStake = Math.max(10, Number(p.stake) || 0);
              const liveCashoutAmount = myBet ? myBet.stake * game.multiplier : 0;
              const canHalfCashout =
                Boolean(myBet) &&
                myBet?.status === 'ACTIVE' &&
                game.phase === 'FLYING' &&
                !myBet.halfCashedOut &&
                myBet.stake >= 20;

              return (
                <div
                  key={panelIndex}
                  className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111622] p-4"
                >
                  {/* Panel Header: Manual / Auto Mode Switch + Auto Cash Out */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
                    <div className="flex items-center gap-1 rounded-md bg-[#0B0F17] p-0.5 border border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => updatePanel(panelIndex, { mode: 'bet' })}
                        className={`rounded px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                          p.mode === 'bet' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Bet
                      </button>
                      <button
                        type="button"
                        onClick={() => updatePanel(panelIndex, { mode: 'auto' })}
                        className={`rounded px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                          p.mode === 'auto' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Auto
                      </button>
                    </div>

                    <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={p.autoCashoutEnabled}
                        onChange={(e) => updatePanel(panelIndex, { autoCashoutEnabled: e.target.checked })}
                        className="h-3.5 w-3.5 accent-emerald-500 rounded cursor-pointer"
                      />
                      <span>Auto Cash Out</span>
                      <input
                        type="number"
                        step="0.10"
                        min="1.05"
                        max="200"
                        disabled={!p.autoCashoutEnabled || Boolean(myBet)}
                        value={p.autoCashoutValue}
                        onChange={(e) => updatePanel(panelIndex, { autoCashoutValue: e.target.value })}
                        className="w-14 rounded border border-white/10 bg-[#0B0F17] px-1.5 py-0.5 text-right font-mono text-xs text-white disabled:opacity-40"
                      />
                    </label>
                  </div>

                  {/* Auto-Bet Loop Config Row */}
                  {p.mode === 'auto' && (
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/20 bg-sky-500/[0.05] px-3 py-2 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-400">Rounds:</span>
                        {[5, 10, 25, 50].map((r) => (
                          <button
                            key={r}
                            type="button"
                            disabled={p.autoBetActive}
                            onClick={() => updatePanel(panelIndex, { autoRoundsTotal: r })}
                            className={`rounded px-1.5 py-0.5 font-mono cursor-pointer ${
                              p.autoRoundsTotal === r
                                ? 'bg-sky-600 text-white'
                                : 'bg-[#0B0F17] text-slate-400'
                            }`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                      <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={p.autoBetActive}
                          checked={p.stopOnWinEnabled}
                          onChange={(e) => updatePanel(panelIndex, { stopOnWinEnabled: e.target.checked })}
                          className="h-3 w-3 accent-sky-500"
                        />
                        <span>Stop win &ge;</span>
                        <input
                          type="number"
                          disabled={!p.stopOnWinEnabled || p.autoBetActive}
                          value={p.stopOnWinAmount}
                          onChange={(e) => updatePanel(panelIndex, { stopOnWinAmount: e.target.value })}
                          className="w-14 rounded border border-white/10 bg-[#0B0F17] px-1 py-0.5 text-right font-mono text-[11px] text-white disabled:opacity-40"
                        />
                      </label>
                    </div>
                  )}

                  <div className="mt-3 flex items-stretch gap-3">
                    {/* Stake input & presets */}
                    <div className="flex-1 space-y-2">
                      <div className="flex items-center rounded-lg border border-white/10 bg-[#0B0F17] px-2 py-1.5 gap-1">
                        <button
                          type="button"
                          disabled={Boolean(myBet) || p.autoBetActive}
                          onClick={() => {
                            soundFx.playClick();
                            updatePanel(panelIndex, {
                              stake: String(Math.max(10, Math.floor((Number(p.stake) || 20) / 2))),
                            });
                          }}
                          className="h-7 px-1.5 rounded text-[11px] font-mono font-semibold text-slate-400 hover:bg-white/10 hover:text-white disabled:opacity-40 cursor-pointer"
                          title="Half stake"
                        >
                          1/2
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(myBet) || p.autoBetActive}
                          onClick={() => {
                            soundFx.playClick();
                            updatePanel(panelIndex, {
                              stake: String(Math.max(10, (Number(p.stake) || 0) - 50)),
                            });
                          }}
                          className="h-7 w-6 rounded text-sm font-bold text-slate-300 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                        >
                          -
                        </button>
                        <input
                          type="number"
                          min="10"
                          max="50000"
                          disabled={Boolean(myBet) || p.autoBetActive}
                          value={p.stake}
                          onChange={(e) => updatePanel(panelIndex, { stake: e.target.value })}
                          className="w-full bg-transparent text-center font-mono text-sm font-semibold text-white focus:outline-none disabled:opacity-60"
                        />
                        <button
                          type="button"
                          disabled={Boolean(myBet) || p.autoBetActive}
                          onClick={() => {
                            soundFx.playClick();
                            updatePanel(panelIndex, {
                              stake: String(Math.min(50000, (Number(p.stake) || 0) + 50)),
                            });
                          }}
                          className="h-7 w-6 rounded text-sm font-bold text-slate-300 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                        >
                          +
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(myBet) || p.autoBetActive}
                          onClick={() => {
                            soundFx.playClick();
                            updatePanel(panelIndex, {
                              stake: String(Math.min(50000, Math.max(10, (Number(p.stake) || 10) * 2))),
                            });
                          }}
                          className="h-7 px-1.5 rounded text-[11px] font-mono font-semibold text-slate-400 hover:bg-white/10 hover:text-white disabled:opacity-40 cursor-pointer"
                          title="Double stake"
                        >
                          2x
                        </button>
                      </div>
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1">
                        {[
                          { val: 50, label: '50' },
                          { val: 100, label: '100' },
                          { val: 500, label: '500' },
                          { val: 1000, label: '1K' },
                          { val: 2500, label: '2.5K' },
                          { val: 5000, label: '5K' },
                        ].map((preset) => (
                          <button
                            key={preset.val}
                            type="button"
                            disabled={Boolean(myBet) || p.autoBetActive}
                            onClick={() => {
                              soundFx.playClick();
                              updatePanel(panelIndex, { stake: String(preset.val) });
                            }}
                            className="rounded border border-white/[0.07] bg-[#161D2C] py-1 font-mono text-[11px] text-slate-300 hover:bg-[#1E273B] disabled:opacity-40 cursor-pointer"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Primary Action CTA + Optional 50% Half Cash Out */}
                    <div className="w-40 sm:w-44 shrink-0 flex flex-col gap-1.5">
                      {!user ? (
                        <button
                          type="button"
                          onClick={onRequireAuth}
                          className="flex h-full w-full flex-col items-center justify-center rounded-xl bg-rose-600 px-3 py-2 text-white hover:bg-rose-500 transition-colors cursor-pointer"
                        >
                          <span className="text-sm font-bold">Sign Up to Bet</span>
                          <span className="font-mono text-xs text-rose-100">KES {numericStake.toFixed(0)}</span>
                        </button>
                      ) : myBet && myBet.status === 'ACTIVE' && game.phase === 'FLYING' ? (
                        <>
                          <button
                            type="button"
                            disabled={p.submitting}
                            onClick={() => handleCashout(panelIndex)}
                            className="flex flex-1 w-full flex-col items-center justify-center rounded-xl bg-emerald-500 px-3 py-1.5 text-[#052E16] hover:bg-emerald-400 transition-colors cursor-pointer"
                          >
                            <span className="text-[11px] font-extrabold uppercase tracking-wide">Cash Out</span>
                            <span className="font-mono text-sm font-bold tabular-nums">
                              {formatKes(liveCashoutAmount)}
                            </span>
                          </button>
                          {canHalfCashout && (
                            <button
                              type="button"
                              disabled={p.submitting}
                              onClick={() => handleHalfCashout(panelIndex)}
                              className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 py-1 font-mono text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                            >
                              50% · {formatKes(liveCashoutAmount / 2)}
                            </button>
                          )}
                        </>
                      ) : myBet ? (
                        <button
                          type="button"
                          disabled={p.submitting}
                          onClick={() => handleCancelBet(panelIndex)}
                          className="flex h-full w-full flex-col items-center justify-center rounded-xl bg-amber-600 px-3 py-2 text-white hover:bg-amber-500 transition-colors cursor-pointer"
                        >
                          <span className="text-sm font-bold">Cancel</span>
                          <span className="text-[11px] text-amber-100">
                            {myBet.status === 'QUEUED' ? 'Queued Next Round' : 'Waiting Takeoff'}
                          </span>
                        </button>
                      ) : p.mode === 'auto' ? (
                        <button
                          type="button"
                          onClick={() => handleToggleAutoBet(panelIndex)}
                          className={`flex h-full w-full flex-col items-center justify-center rounded-xl px-3 py-2 text-white transition-colors cursor-pointer ${
                            p.autoBetActive
                              ? 'bg-amber-600 hover:bg-amber-500'
                              : 'bg-sky-600 hover:bg-sky-500'
                          }`}
                        >
                          <span className="text-sm font-bold">
                            {p.autoBetActive ? `Stop Auto (${p.autoRoundsLeft})` : 'Start Auto-Bet'}
                          </span>
                          <span className="font-mono text-xs text-white/80 tabular-nums">
                            {p.autoBetActive ? 'Running' : `${p.autoRoundsTotal} × KES ${numericStake.toFixed(0)}`}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={p.submitting}
                          onClick={() => handlePlaceBet(panelIndex)}
                          className="flex h-full w-full flex-col items-center justify-center rounded-xl bg-rose-600 px-3 py-2 text-white hover:bg-rose-500 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          <span className="text-sm font-bold">
                            {game.phase === 'WAITING' ? 'Place Bet' : 'Bet Next Round'}
                          </span>
                          <span className="font-mono text-xs text-rose-100 tabular-nums">
                            KES {numericStake.toFixed(2)}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Full Provably Fair Seed Verifier Modal */}
      {selectedRound && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-xl border border-white/10 bg-[#111622] p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-white font-display font-bold text-lg">
                <ShieldCheck className="h-5 w-5 text-emerald-400" />
                <span>Provably Fair · {selectedRound.roundCode}</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRound(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
                <span className="text-slate-400">Final Multiplier</span>
                <span className="font-mono font-bold text-white tabular-nums">
                  {selectedRound.crashPoint.toFixed(2)}x
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-400">Revealed Server Seed</span>
                <div className="mt-1 break-all rounded-lg border border-white/10 bg-[#0B0F17] p-2.5 font-mono text-xs text-slate-200">
                  {selectedRound.serverSeed || 'Unavailable'}
                </div>
              </div>
              <div>
                <span className="text-xs text-slate-400">Pre-Round SHA-256 Commitment Hash</span>
                <div className="mt-1 break-all rounded-lg border border-white/10 bg-[#0B0F17] p-2.5 font-mono text-xs text-slate-400">
                  {selectedRound.seedHash}
                </div>
              </div>

              {selectedRound.serverSeed && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => handleVerifySeed(selectedRound.serverSeed)}
                    className="w-full rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
                  >
                    Verify SHA-256 Seed Match
                  </button>
                  {verifiedHash && (
                    <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>
                        {verifiedHash === selectedRound.seedHash
                          ? 'SHA-256 Match Verified — Round result is authentic and unaltered.'
                          : 'Hash mismatch.'}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
