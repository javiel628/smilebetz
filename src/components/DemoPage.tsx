import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, CheckCircle2, RotateCcw, ShieldCheck, Trophy, X } from 'lucide-react';
import type {
  LiveBetItem,
  PlayerBetRecord,
  PublicGameSnapshot,
  PublicUser,
  RoundHistoryItem,
} from '../types';
import { apiRequest, formatDateTime, formatKes } from '../utils/api';
import { soundFx } from '../utils/sound';
import { FlightCanvas } from './FlightCanvas';

interface DemoPageProps {
  game: PublicGameSnapshot;
  user: PublicUser | null;
  token: string | null;
  demoBalance: number;
  serverDemoBets: LiveBetItem[];
  onServerDemoBetsChange: (bets: LiveBetItem[]) => void;
  onDemoBalanceChange: (newDemoBalance: number) => void;
  onResetDemoBalance: () => void;
  onOpenLive: () => void;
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

type DemoFeedTab = 'bets' | 'history' | 'stats';

function getMultiplierColor(val: number): string {
  if (val >= 10) return 'text-amber-400 border-amber-500/30 bg-amber-500/10';
  if (val >= 2) return 'text-sky-400 border-sky-500/30 bg-sky-500/10';
  return 'text-slate-300 border-white/10 bg-[#151B26]';
}

export function DemoPage({
  game,
  user,
  token,
  demoBalance,
  serverDemoBets,
  onServerDemoBetsChange,
  onDemoBalanceChange,
  onResetDemoBalance,
  onOpenLive,
  onNotify,
}: DemoPageProps) {
  const [feedTab, setFeedTab] = useState<DemoFeedTab>('bets');
  const [guestDemoBets, setGuestDemoBets] = useState<LiveBetItem[]>([]);
  const [demoHistory, setDemoHistory] = useState<PlayerBetRecord[]>([]);
  const [selectedRound, setSelectedRound] = useState<RoundHistoryItem | null>(null);
  const [verifiedHash, setVerifiedHash] = useState<string | null>(null);

  const demoBalanceRef = useRef(demoBalance);
  demoBalanceRef.current = demoBalance;
  const lastGuestRoundRef = useRef(game.roundNumber);

  const [panels, setPanels] = useState<[PanelState, PanelState]>([
    {
      mode: 'bet',
      stake: '500',
      autoCashoutEnabled: false,
      autoCashoutValue: '2.00',
      autoBetActive: false,
      autoRoundsLeft: 0,
      autoRoundsTotal: 10,
      stopOnWinEnabled: false,
      stopOnWinAmount: '10000',
      lastAutoRoundPlaced: null,
      submitting: false,
    },
    {
      mode: 'bet',
      stake: '1000',
      autoCashoutEnabled: false,
      autoCashoutValue: '3.00',
      autoBetActive: false,
      autoRoundsLeft: 0,
      autoRoundsTotal: 10,
      stopOnWinEnabled: false,
      stopOnWinAmount: '25000',
      lastAutoRoundPlaced: null,
      submitting: false,
    },
  ]);

  function updatePanel(idx: 0 | 1, patch: Partial<PanelState>) {
    setPanels((prev) => {
      const next: [PanelState, PanelState] = [{ ...prev[0] }, { ...prev[1] }];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }

  // Record finished authenticated demo bets into session history
  useEffect(() => {
    if (!user || serverDemoBets.length === 0) return;
    const finished = serverDemoBets.filter(
      (b) => b.status === 'CASHED_OUT' || b.status === 'LOST'
    );
    if (finished.length === 0) return;
    setDemoHistory((prev) => {
      const nextMap = new Map(prev.map((item) => [item.id, item]));
      let changed = false;
      for (const b of finished) {
        const existing = nextMap.get(b.id);
        if (!existing || existing.status !== b.status || existing.payout !== b.payout) {
          nextMap.set(b.id, {
            id: b.id,
            roundId: b.roundId,
            panelIndex: b.panelIndex,
            stake: b.stake,
            autoCashout: b.autoCashout,
            cashoutMultiplier: b.cashoutMultiplier,
            payout: b.payout,
            status: b.status,
            createdAt: b.createdAt,
          });
          changed = true;
        }
      }
      if (!changed) return prev;
      return Array.from(nextMap.values())
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 50);
    });
  }, [user, serverDemoBets]);

  // Guest Demo flight sync: round promotion, auto-cashout & crash settlement
  useEffect(() => {
    if (user) return;

    if (game.phase === 'WAITING' && game.roundNumber !== lastGuestRoundRef.current) {
      lastGuestRoundRef.current = game.roundNumber;
      setGuestDemoBets((prev) =>
        prev
          .filter((b) => b.status === 'QUEUED')
          .map((b) => ({
            ...b,
            roundId: game.roundNumber,
            status: 'ACTIVE',
          }))
      );
      return;
    }

    if (game.phase === 'FLYING') {
      const due = guestDemoBets.filter(
        (b) => b.status === 'ACTIVE' && b.autoCashout !== null && game.multiplier >= b.autoCashout
      );
      if (due.length === 0) return;

      let totalCredit = 0;
      const settledMap = new Map<string, { mult: number; payout: number; totalPayout: number }>();

      for (const bet of due) {
        const mult = bet.autoCashout!;
        const payout = Math.round(bet.stake * mult * 100) / 100;
        const totalPayout = Number((bet.payout + payout).toFixed(2));
        totalCredit += payout;
        settledMap.set(bet.id, { mult, payout, totalPayout });
      }

      if (totalCredit > 0) {
        const updatedBal = Number((demoBalanceRef.current + totalCredit).toFixed(2));
        demoBalanceRef.current = updatedBal;
        onDemoBalanceChange(updatedBal);
        soundFx.playCashout();
      }

      setGuestDemoBets((prev) =>
        prev.map((b) => {
          const hit = settledMap.get(b.id);
          if (!hit) return b;
          return {
            ...b,
            status: 'CASHED_OUT',
            cashoutMultiplier: hit.mult,
            payout: hit.totalPayout,
          };
        })
      );

      for (const bet of due) {
        const hit = settledMap.get(bet.id)!;
        onNotify(
          `Demo Auto Cash Out ${hit.mult.toFixed(2)}x · +${formatKes(hit.payout)} (Demo)`,
          'success'
        );
        setDemoHistory((prev) => [
          {
            id: bet.id,
            roundId: bet.roundId,
            panelIndex: bet.panelIndex,
            stake: bet.stake,
            autoCashout: bet.autoCashout,
            cashoutMultiplier: hit.mult,
            payout: hit.totalPayout,
            status: 'CASHED_OUT' as const,
            createdAt: bet.createdAt,
          },
          ...prev.filter((item) => item.id !== bet.id),
        ].slice(0, 50));

        const p = panels[bet.panelIndex as 0 | 1];
        if (p?.autoBetActive && p.stopOnWinEnabled && hit.totalPayout >= Number(p.stopOnWinAmount)) {
          updatePanel(bet.panelIndex as 0 | 1, { autoBetActive: false, autoRoundsLeft: 0 });
          onNotify(`Demo Auto-Bet stopped: win target reached (${formatKes(hit.totalPayout)}).`, 'success');
        }
      }
      return;
    }

    if (game.phase === 'CRASHED') {
      const lostBets = guestDemoBets.filter((b) => b.status === 'ACTIVE');
      if (lostBets.length === 0) return;

      setGuestDemoBets((prev) =>
        prev.map((b) => (b.status === 'ACTIVE' ? { ...b, status: 'LOST' } : b))
      );
      setDemoHistory((prev) => {
        const nextMap = new Map(prev.map((item) => [item.id, item]));
        for (const b of lostBets) {
          nextMap.set(b.id, {
            id: b.id,
            roundId: b.roundId,
            panelIndex: b.panelIndex,
            stake: b.stake,
            autoCashout: b.autoCashout,
            cashoutMultiplier: null,
            payout: b.payout,
            status: 'LOST',
            createdAt: b.createdAt,
          });
        }
        return Array.from(nextMap.values())
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 50);
      });
    }
  }, [user, game.phase, game.roundNumber, game.multiplier, guestDemoBets, panels, onDemoBalanceChange, onNotify]);

  // Demo Auto-Bet Engine
  useEffect(() => {
    if (game.phase !== 'WAITING') return;
    const currentBetsList = user ? serverDemoBets : guestDemoBets;

    ([0, 1] as const).forEach((idx) => {
      const p = panels[idx];
      if (!p.autoBetActive || p.autoRoundsLeft <= 0) return;
      if (p.lastAutoRoundPlaced === game.roundNumber) return;

      const alreadyPlaced = currentBetsList.some(
        (b) =>
          (user ? b.userId === user.id : true) &&
          b.panelIndex === idx &&
          (b.status === 'ACTIVE' || b.status === 'QUEUED')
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

      if (user && token) {
        apiRequest<{ demoBalance: number; demoBets: LiveBetItem[] }>('/api/demo/bet', {
          method: 'POST',
          token,
          body: { panelIndex: idx, stake, autoCashout },
        })
          .then((res) => {
            onDemoBalanceChange(res.demoBalance);
            onServerDemoBetsChange(res.demoBets);
            soundFx.playBetPlaced();
          })
          .catch((err) => {
            setPanels((prev) => {
              const next: [PanelState, PanelState] = [{ ...prev[0] }, { ...prev[1] }];
              next[idx].autoBetActive = false;
              next[idx].autoRoundsLeft = 0;
              return next;
            });
            onNotify(err instanceof Error ? err.message : 'Demo auto-bet stopped.', 'error');
          });
      } else {
        const roundedStake = Math.round(stake * 100) / 100;
        if (
          !Number.isFinite(roundedStake) ||
          roundedStake < 10 ||
          roundedStake > 50000 ||
          demoBalanceRef.current < roundedStake
        ) {
          setPanels((prev) => {
            const next: [PanelState, PanelState] = [{ ...prev[0] }, { ...prev[1] }];
            next[idx].autoBetActive = false;
            next[idx].autoRoundsLeft = 0;
            return next;
          });
          onNotify(
            demoBalanceRef.current < roundedStake
              ? 'Insufficient demo balance. Click Reset 100K.'
              : 'Demo auto-bet stopped.',
            'error'
          );
          return;
        }
        const newBal = Number((demoBalanceRef.current - roundedStake).toFixed(2));
        demoBalanceRef.current = newBal;
        onDemoBalanceChange(newBal);
        const guestBet: LiveBetItem = {
          id: `gdbet_${Date.now()}_${idx}`,
          roundId: game.roundNumber,
          userId: 'guest-demo',
          username: 'Guest (Demo)',
          panelIndex: idx,
          stake: roundedStake,
          autoCashout,
          cashoutMultiplier: null,
          payout: 0,
          status: 'ACTIVE',
          createdAt: Date.now(),
        };
        setGuestDemoBets((prev) => [...prev, guestBet]);
        soundFx.playBetPlaced();
      }
    });
  }, [
    game.phase,
    game.roundNumber,
    serverDemoBets,
    guestDemoBets,
    user,
    token,
    panels,
    onDemoBalanceChange,
    onServerDemoBetsChange,
    onNotify,
  ]);

  const activeDemoBets = useMemo(
    () => (user ? serverDemoBets : guestDemoBets),
    [user, serverDemoBets, guestDemoBets]
  );

  const sessionStats = useMemo(() => {
    const totalStaked = demoHistory.reduce((sum, b) => sum + b.stake, 0);
    const totalWon = demoHistory.reduce((sum, b) => sum + b.payout, 0);
    const bestMult = demoHistory.reduce(
      (max, b) => Math.max(max, b.cashoutMultiplier || 0),
      0
    );
    return {
      roundsCount: demoHistory.length,
      totalStaked,
      totalWon,
      netPl: totalWon - totalStaked,
      bestMult,
    };
  }, [demoHistory]);

  function getMyPanelBet(panelIndex: 0 | 1): LiveBetItem | undefined {
    return activeDemoBets.find(
      (b) => b.panelIndex === panelIndex && (b.status === 'ACTIVE' || b.status === 'QUEUED')
    );
  }

  async function handlePlaceDemoBet(panelIndex: 0 | 1) {
    const p = panels[panelIndex];
    const stake = Number(p.stake);
    const autoCashout = p.autoCashoutEnabled ? Number(p.autoCashoutValue) : null;

    if (user && token) {
      updatePanel(panelIndex, { submitting: true });
      try {
        const res = await apiRequest<{ demoBalance: number; demoBets: LiveBetItem[] }>('/api/demo/bet', {
          method: 'POST',
          token,
          body: { panelIndex, stake, autoCashout },
        });
        onDemoBalanceChange(res.demoBalance);
        onServerDemoBetsChange(res.demoBets);
        soundFx.playBetPlaced();
      } catch (err) {
        soundFx.playError();
        onNotify(err instanceof Error ? err.message : 'Unable to place demo bet.', 'error');
      } finally {
        updatePanel(panelIndex, { submitting: false });
      }
      return;
    }

    if (!Number.isFinite(stake) || stake < 10 || stake > 50000) {
      soundFx.playError();
      onNotify('Demo stake must be between KES 10 and KES 50,000.', 'error');
      return;
    }
    if (autoCashout !== null && (!Number.isFinite(autoCashout) || autoCashout < 1.05 || autoCashout > 200)) {
      soundFx.playError();
      onNotify('Auto cash out must be between 1.05x and 200.00x.', 'error');
      return;
    }
    const roundedStake = Math.round(stake * 100) / 100;
    if (demoBalanceRef.current < roundedStake) {
      soundFx.playError();
      onNotify('Insufficient demo balance. Click Reset 100K to top up demo funds.', 'error');
      return;
    }
    const isForWaiting = game.phase === 'WAITING';
    if (
      guestDemoBets.some(
        (b) => b.panelIndex === panelIndex && (b.status === 'ACTIVE' || b.status === 'QUEUED')
      )
    ) {
      soundFx.playError();
      onNotify('You already have a demo bet placed on this panel.', 'error');
      return;
    }
    const nextBal = Number((demoBalanceRef.current - roundedStake).toFixed(2));
    demoBalanceRef.current = nextBal;
    onDemoBalanceChange(nextBal);
    const guestBet: LiveBetItem = {
      id: `gdbet_${Date.now()}_${panelIndex}`,
      roundId: isForWaiting ? game.roundNumber : game.roundNumber + 1,
      userId: 'guest-demo',
      username: 'Guest (Demo)',
      panelIndex,
      stake: roundedStake,
      autoCashout,
      cashoutMultiplier: null,
      payout: 0,
      status: isForWaiting ? 'ACTIVE' : 'QUEUED',
      createdAt: Date.now(),
    };
    setGuestDemoBets((prev) => [...prev, guestBet]);
    soundFx.playBetPlaced();
  }

  async function handleCancelDemoBet(panelIndex: 0 | 1) {
    if (user && token) {
      updatePanel(panelIndex, { submitting: true });
      try {
        const res = await apiRequest<{ demoBalance: number; demoBets: LiveBetItem[] }>('/api/demo/cancel', {
          method: 'POST',
          token,
          body: { panelIndex },
        });
        onDemoBalanceChange(res.demoBalance);
        onServerDemoBetsChange(res.demoBets);
        soundFx.playBetCancelled();
        onNotify('Demo bet cancelled and refunded to demo balance.', 'success');
      } catch (err) {
        soundFx.playError();
        onNotify(err instanceof Error ? err.message : 'Unable to cancel demo bet.', 'error');
      } finally {
        updatePanel(panelIndex, { submitting: false });
      }
      return;
    }

    const target = guestDemoBets.find(
      (b) =>
        b.panelIndex === panelIndex &&
        ((game.phase === 'WAITING' && b.status === 'ACTIVE') || b.status === 'QUEUED')
    );
    if (!target) {
      soundFx.playError();
      onNotify('No cancellable demo bet found on this panel.', 'error');
      return;
    }
    const nextBal = Number((demoBalanceRef.current + target.stake).toFixed(2));
    demoBalanceRef.current = nextBal;
    onDemoBalanceChange(nextBal);
    setGuestDemoBets((prev) => prev.filter((b) => b.id !== target.id));
    soundFx.playBetCancelled();
    onNotify('Demo bet cancelled and refunded.', 'success');
  }

  async function handleCashoutDemo(panelIndex: 0 | 1) {
    if (user && token) {
      updatePanel(panelIndex, { submitting: true });
      try {
        const res = await apiRequest<{
          payout: number;
          multiplier: number;
          demoBalance: number;
          demoBets: LiveBetItem[];
        }>('/api/demo/cashout', {
          method: 'POST',
          token,
          body: { panelIndex },
        });
        onDemoBalanceChange(res.demoBalance);
        onServerDemoBetsChange(res.demoBets);
        soundFx.playCashout();
        onNotify(`Demo Cashed Out ${res.multiplier.toFixed(2)}x · Won ${formatKes(res.payout)} (Demo)`, 'success');

        const p = panels[panelIndex];
        if (p.autoBetActive && p.stopOnWinEnabled && res.payout >= Number(p.stopOnWinAmount)) {
          updatePanel(panelIndex, { autoBetActive: false, autoRoundsLeft: 0 });
          onNotify(`Demo Auto-Bet stopped: win target reached (${formatKes(res.payout)}).`, 'success');
        }
      } catch (err) {
        soundFx.playError();
        onNotify(err instanceof Error ? err.message : 'Demo cash out missed.', 'error');
      } finally {
        updatePanel(panelIndex, { submitting: false });
      }
      return;
    }

    if (game.phase !== 'FLYING') {
      soundFx.playError();
      onNotify('Cash out is only available while the plane is flying.', 'error');
      return;
    }
    const bet = guestDemoBets.find((b) => b.panelIndex === panelIndex && b.status === 'ACTIVE');
    if (!bet) {
      soundFx.playError();
      onNotify('No active demo bet to cash out.', 'error');
      return;
    }
    const mult = game.multiplier;
    const payout = Math.round(bet.stake * mult * 100) / 100;
    const totalPayout = Number((bet.payout + payout).toFixed(2));
    const nextBal = Number((demoBalanceRef.current + payout).toFixed(2));
    demoBalanceRef.current = nextBal;
    onDemoBalanceChange(nextBal);

    setGuestDemoBets((prev) =>
      prev.map((b) =>
        b.id === bet.id
          ? { ...b, status: 'CASHED_OUT', cashoutMultiplier: mult, payout: totalPayout }
          : b
      )
    );
    setDemoHistory((prev) => [
      {
        id: bet.id,
        roundId: bet.roundId,
        panelIndex: bet.panelIndex,
        stake: bet.stake,
        autoCashout: bet.autoCashout,
        cashoutMultiplier: mult,
        payout: totalPayout,
        status: 'CASHED_OUT' as const,
        createdAt: bet.createdAt,
      },
      ...prev.filter((item) => item.id !== bet.id),
    ].slice(0, 50));

    soundFx.playCashout();
    onNotify(`Demo Cashed Out ${mult.toFixed(2)}x · Won ${formatKes(payout)} (Demo)`, 'success');

    const p = panels[panelIndex];
    if (p.autoBetActive && p.stopOnWinEnabled && payout >= Number(p.stopOnWinAmount)) {
      updatePanel(panelIndex, { autoBetActive: false, autoRoundsLeft: 0 });
      onNotify(`Demo Auto-Bet stopped: win target reached (${formatKes(payout)}).`, 'success');
    }
  }

  async function handleHalfCashoutDemo(panelIndex: 0 | 1) {
    if (user && token) {
      updatePanel(panelIndex, { submitting: true });
      try {
        const res = await apiRequest<{
          payout: number;
          multiplier: number;
          demoBalance: number;
          remainingStake: number;
          demoBets: LiveBetItem[];
        }>('/api/demo/cashout-half', {
          method: 'POST',
          token,
          body: { panelIndex },
        });
        onDemoBalanceChange(res.demoBalance);
        onServerDemoBetsChange(res.demoBets);
        soundFx.playCashout();
        onNotify(
          `Demo 50% Cashed Out at ${res.multiplier.toFixed(2)}x (+${formatKes(res.payout)}) · KES ${res.remainingStake.toFixed(0)} still flying!`,
          'success'
        );
      } catch (err) {
        soundFx.playError();
        onNotify(err instanceof Error ? err.message : '50% Cash out unavailable.', 'error');
      } finally {
        updatePanel(panelIndex, { submitting: false });
      }
      return;
    }

    if (game.phase !== 'FLYING') {
      soundFx.playError();
      onNotify('50% Cash Out is only available while the plane is flying.', 'error');
      return;
    }
    const bet = guestDemoBets.find((b) => b.panelIndex === panelIndex && b.status === 'ACTIVE');
    if (!bet || bet.halfCashedOut || bet.stake < 20) {
      soundFx.playError();
      onNotify('50% Cash Out unavailable on this demo bet.', 'error');
      return;
    }
    const mult = game.multiplier;
    const halfStake = Math.round((bet.stake / 2) * 100) / 100;
    const remainingStake = Math.round((bet.stake - halfStake) * 100) / 100;
    const halfPayout = Math.round(halfStake * mult * 100) / 100;
    const nextBal = Number((demoBalanceRef.current + halfPayout).toFixed(2));
    demoBalanceRef.current = nextBal;
    onDemoBalanceChange(nextBal);

    setGuestDemoBets((prev) =>
      prev.map((b) =>
        b.id === bet.id
          ? {
              ...b,
              stake: remainingStake,
              halfCashedOut: true,
              partialPayout: halfPayout,
              payout: Number((b.payout + halfPayout).toFixed(2)),
            }
          : b
      )
    );
    soundFx.playCashout();
    onNotify(
      `Demo 50% Cashed Out at ${mult.toFixed(2)}x (+${formatKes(halfPayout)}) · KES ${remainingStake.toFixed(0)} still flying!`,
      'success'
    );
  }

  function handleToggleAutoBet(panelIndex: 0 | 1) {
    const p = panels[panelIndex];
    if (p.autoBetActive) {
      updatePanel(panelIndex, { autoBetActive: false, autoRoundsLeft: 0 });
      onNotify(`Panel ${panelIndex + 1} Demo Auto-Bet stopped.`, 'success');
    } else {
      updatePanel(panelIndex, {
        autoBetActive: true,
        autoRoundsLeft: p.autoRoundsTotal,
        lastAutoRoundPlaced: null,
      });
      onNotify(`Panel ${panelIndex + 1} Demo Auto-Bet started (${p.autoRoundsTotal} rounds).`, 'success');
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

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-4 sm:px-6 space-y-4">
      {/* Dedicated Demo Page Header Banner */}
      <div className="flex flex-col gap-3 rounded-xl border border-amber-500/35 bg-gradient-to-r from-amber-500/15 via-[#141824] to-[#111622] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="rounded-md bg-amber-500 px-3 py-1 text-xs font-extrabold tracking-wider text-[#1C1400]">
            DEMO
          </span>
          <div>
            <h1 className="font-display text-sm sm:text-base font-bold text-white flex flex-wrap items-center gap-2">
              <span>BETKENYA Practice Arena</span>
              <span className="font-mono text-amber-300 tabular-nums">{formatKes(demoBalance)}</span>
            </h1>
            <p className="text-xs text-amber-200/80">
              Virtual 100K practice balance — demo winnings cannot be withdrawn.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onResetDemoBalance}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 transition-colors cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset 100K</span>
          </button>
          <button
            type="button"
            onClick={onOpenLive}
            className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-500 transition-colors cursor-pointer"
          >
            Go to Live Game
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Practice Feed (4 cols on desktop) */}
        <aside className="order-2 flex flex-col rounded-xl border border-amber-500/20 bg-[#111622] lg:order-1 lg:col-span-4 h-[540px] lg:h-[640px]">
          <div className="border-b border-white/[0.06] p-2.5">
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#0B0F17] p-1 border border-white/[0.06]">
              {[
                { id: 'bets' as const, label: 'Demo Bets' },
                { id: 'history' as const, label: 'My Demo Bets' },
                { id: 'stats' as const, label: 'Session Stats' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFeedTab(t.id)}
                  className={`rounded-md py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    feedTab === t.id ? 'bg-amber-500 text-[#1C1400]' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {feedTab === 'bets' && (() => {
            const crowdBets = game.activeBets.filter((b) => b.userId.startsWith('crowd_'));
            const combinedFeed = [...activeDemoBets, ...crowdBets];
            const combinedPool = combinedFeed.reduce((sum, b) => sum + b.stake, 0);
            return (
            <>
              <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-2.5 text-xs">
                <span className="text-slate-400 tabular-nums">
                  {combinedFeed.length} Bets · Pool {formatKes(combinedPool)}
                </span>
                <span className="font-mono text-amber-300">{game.roundCode} · DEMO</span>
              </div>
              <div className="grid grid-cols-4 border-b border-white/[0.06] px-4 py-2 text-[11px] font-medium text-slate-500">
                <span>Player</span>
                <span className="text-right">Stake</span>
                <span className="text-right">Odds</span>
                <span className="text-right">Payout</span>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-white/[0.04]">
                {combinedFeed.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                    <p className="text-sm font-medium text-slate-300">No demo bets in {game.roundCode} yet</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Place a practice stake on Panel 1 or Panel 2 to test your strategy.
                    </p>
                  </div>
                ) : (
                  combinedFeed.map((b) => {
                    const isMine = !b.userId.startsWith('crowd_');
                    return (
                    <div
                      key={b.id}
                      className={`grid grid-cols-4 items-center px-4 py-2.5 text-xs tabular-nums ${
                        b.status === 'CASHED_OUT'
                          ? 'bg-emerald-500/[0.07]'
                          : isMine
                            ? 'bg-amber-500/[0.06]'
                            : ''
                      }`}
                    >
                      <span className="truncate font-medium text-slate-200 pr-2">{b.username}</span>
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
            );
          })()}

          {feedTab === 'history' && (
            <div className="flex-1 overflow-y-auto">
              {demoHistory.length === 0 ? (
                <div className="px-6 py-16 text-center text-xs text-slate-400">
                  No completed demo bets recorded in this session yet.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.04]">
                  {demoHistory.map((b) => (
                    <div key={b.id} className="flex items-center justify-between px-4 py-2.5 text-xs tabular-nums">
                      <div>
                        <div className="font-mono text-slate-200 flex items-center gap-1.5">
                          <span>BK-{b.roundId} · {formatKes(b.stake)}</span>
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                            DEMO
                          </span>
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

          {feedTab === 'stats' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
              <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-3.5 space-y-1">
                <div className="flex items-center gap-2 font-semibold text-amber-300">
                  <BarChart3 className="h-4 w-4" />
                  <span>Demo Practice Summary</span>
                </div>
                <p className="text-slate-300 leading-relaxed">
                  Practice freely with KES 100,000 virtual funds. Demo wins stay in your Demo Balance and cannot be withdrawn.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5 tabular-nums">
                <div className="rounded-lg border border-white/[0.06] bg-[#0B0F17] p-3">
                  <div className="text-[11px] text-slate-400">Demo Bets Settled</div>
                  <div className="mt-0.5 font-mono text-base font-bold text-white">
                    {sessionStats.roundsCount}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0B0F17] p-3">
                  <div className="text-[11px] text-slate-400">Best Multiplier</div>
                  <div className="mt-0.5 font-mono text-base font-bold text-amber-400">
                    {sessionStats.bestMult > 0 ? `${sessionStats.bestMult.toFixed(2)}x` : '—'}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0B0F17] p-3">
                  <div className="text-[11px] text-slate-400">Total Demo Staked</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-slate-200">
                    {formatKes(sessionStats.totalStaked)}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0B0F17] p-3">
                  <div className="text-[11px] text-slate-400">Practice Net P/L</div>
                  <div
                    className={`mt-0.5 font-mono text-sm font-bold ${
                      sessionStats.netPl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {sessionStats.netPl >= 0 ? '+' : ''}
                    {formatKes(sessionStats.netPl)}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.06] bg-[#0B0F17] p-3.5 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-white">
                  <Trophy className="h-4 w-4 text-amber-400" />
                  <span>Ready for Real Money?</span>
                </div>
                <p className="text-slate-400 leading-relaxed">
                  Switch to the Live page anytime to bet with real M-Pesa funds and claim real winnings.
                </p>
                <button
                  type="button"
                  onClick={onOpenLive}
                  className="w-full rounded-lg bg-rose-600 py-2 text-xs font-bold text-white hover:bg-rose-500 transition-colors cursor-pointer"
                >
                  Open Live Aviator Page
                </button>
              </div>
            </div>
          )}
        </aside>

        {/* Right Demo Flight Stage + Dual Practice Bet Panels */}
        <section className="order-1 flex flex-col gap-4 lg:order-2 lg:col-span-8">
          <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#111622] px-3 py-2.5">
            <span className="text-xs font-medium text-amber-300 whitespace-nowrap shrink-0 pr-1">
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
          </div>

          <FlightCanvas game={game} mode="demo" />

          {/* Dual Demo Bet Panels */}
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
                  className="flex flex-col justify-between rounded-xl border border-amber-500/20 bg-[#111622] p-4"
                >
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
                        >
                          2x
                        </button>
                      </div>
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1">
                        {[
                          { val: 100, label: '100' },
                          { val: 500, label: '500' },
                          { val: 1000, label: '1K' },
                          { val: 2500, label: '2.5K' },
                          { val: 5000, label: '5K' },
                          { val: 10000, label: '10K' },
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

                    <div className="w-40 sm:w-44 shrink-0 flex flex-col gap-1.5">
                      {myBet && myBet.status === 'ACTIVE' && game.phase === 'FLYING' ? (
                        <>
                          <button
                            type="button"
                            disabled={p.submitting}
                            onClick={() => handleCashoutDemo(panelIndex)}
                            className="flex flex-1 w-full flex-col items-center justify-center rounded-xl bg-emerald-500 px-3 py-1.5 text-[#052E16] hover:bg-emerald-400 transition-colors cursor-pointer"
                          >
                            <span className="text-[11px] font-extrabold uppercase tracking-wide">
                              Cash Out Demo
                            </span>
                            <span className="font-mono text-sm font-bold tabular-nums">
                              {formatKes(liveCashoutAmount)}
                            </span>
                          </button>
                          {canHalfCashout && (
                            <button
                              type="button"
                              disabled={p.submitting}
                              onClick={() => handleHalfCashoutDemo(panelIndex)}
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
                          onClick={() => handleCancelDemoBet(panelIndex)}
                          className="flex h-full w-full flex-col items-center justify-center rounded-xl bg-amber-600 px-3 py-2 text-white hover:bg-amber-500 transition-colors cursor-pointer"
                        >
                          <span className="text-sm font-bold">Cancel Demo</span>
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
                            {p.autoBetActive ? `Stop Auto (${p.autoRoundsLeft})` : 'Start Demo Auto'}
                          </span>
                          <span className="font-mono text-xs text-white/80 tabular-nums">
                            {p.autoBetActive ? 'Running' : `${p.autoRoundsTotal} × DEMO KES ${numericStake.toFixed(0)}`}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={p.submitting}
                          onClick={() => handlePlaceDemoBet(panelIndex)}
                          className="flex h-full w-full flex-col items-center justify-center rounded-xl bg-amber-500 px-3 py-2 text-[#1C1400] hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          <span className="text-sm font-bold">
                            {game.phase === 'WAITING' ? 'Place Demo Bet' : 'Bet Next Demo'}
                          </span>
                          <span className="font-mono text-xs font-semibold text-[#1C1400]/80 tabular-nums">
                            DEMO · KES {numericStake.toFixed(2)}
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

      {/* Provably Fair Modal */}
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
