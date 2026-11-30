import { useCallback, useEffect, useState } from 'react';
import { Award, Check, Clock, Copy, Crown, Flame, Link2, RotateCw, ShieldCheck, Trophy, Users } from 'lucide-react';
import type { PublicUser, RewardsStatusPayload, TournamentItem } from '../types';
import { apiRequest, formatKes, PUBLIC_SITE_URL } from '../utils/api';
import { soundFx } from '../utils/sound';

interface RewardsViewProps {
  user: PublicUser | null;
  token: string | null;
  onBalanceChange: (newBalance: number) => void;
  onOpenWallet: () => void;
  onRequireAuth: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const WHEEL_COLORS = [
  '#1E293B',
  '#BE123C',
  '#0F766E',
  '#334155',
  '#D97706',
  '#1D4ED8',
  '#047857',
  '#E11D48',
];

function formatCountdown(targetMs: number, nowMs: number): string {
  const diff = Math.max(0, targetMs - nowMs);
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hrs = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const mins = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  const secs = Math.floor((diff % (1000 * 60)) / 1000);
  if (days > 0) return `${days}d ${hrs}h ${mins}m`;
  return `${String(hrs).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

export function RewardsView({
  user,
  token,
  onBalanceChange,
  onOpenWallet,
  onRequireAuth,
  onNotify,
}: RewardsViewProps) {
  const [status, setStatus] = useState<RewardsStatusPayload | null>(null);
  const [tournaments, setTournaments] = useState<TournamentItem[]>([]);
  const [selectedTournId, setSelectedTournId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [spinning, setSpinning] = useState(false);
  const [wheelDeg, setWheelDeg] = useState(0);
  const [claimingCashback, setClaimingCashback] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const tournRes = await apiRequest<{ tournaments: TournamentItem[] }>('/api/tournaments', { token });
      setTournaments(tournRes.tournaments);
      if (tournRes.tournaments.length > 0) {
        setSelectedTournId((prev) => prev || tournRes.tournaments[0].id);
      }
      if (token) {
        const rewardRes = await apiRequest<RewardsStatusPayload>('/api/rewards/status', { token });
        setStatus(rewardRes);
      } else {
        setStatus(null);
      }
    } catch {
      // Ignore silent failure
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  async function handleSpinWheel() {
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    if (spinning) return;
    setSpinning(true);
    try {
      const res = await apiRequest<{
        segmentIndex: number;
        basePrize: number;
        vipMultiplier: number;
        finalPrize: number;
        balance: number;
        nextSpinAt: number;
      }>('/api/rewards/spin', { method: 'POST', token });

      const segments = status?.spin.segments.length || 8;
      const sliceDeg = 360 / segments;
      // Rotate so selected segment center aligns under top pointer (0 deg)
      const targetCenterAngle = res.segmentIndex * sliceDeg + sliceDeg / 2;
      const desiredMod = (360 - targetCenterAngle + 360) % 360;
      const currentMod = ((wheelDeg % 360) + 360) % 360;
      const delta = (desiredMod - currentMod + 360) % 360;
      const nextDeg = wheelDeg + 360 * 5 + delta;
      setWheelDeg(nextDeg);

      setTimeout(() => {
        setSpinning(false);
        onBalanceChange(res.balance);
        soundFx.playCashout();
        onNotify(
          `Daily Spin Won ${formatKes(res.finalPrize)}${
            res.vipMultiplier > 1 ? ` (${res.vipMultiplier}x VIP Boost)` : ''
          }!`,
          'success'
        );
        loadData();
      }, 3600);
    } catch (err) {
      setSpinning(false);
      onNotify(err instanceof Error ? err.message : 'Unable to spin right now.', 'error');
    }
  }

  async function handleClaimCashback() {
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    setClaimingCashback(true);
    try {
      const res = await apiRequest<{ claimedAmount: number; balance: number }>(
        '/api/rewards/cashback/claim',
        { method: 'POST', token }
      );
      onBalanceChange(res.balance);
      soundFx.playCashout();
      onNotify(`Claimed ${formatKes(res.claimedAmount)} VIP Cashback!`, 'success');
      loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not claim cashback.', 'error');
    } finally {
      setClaimingCashback(false);
    }
  }

  const segments = status?.spin.segments || [10, 25, 50, 15, 100, 30, 250, 500];
  const selectedTourn =
    tournaments.find((t) => t.id === selectedTournId) || tournaments[0] || null;

  const vip = status?.vip;
  const vipProgressPct =
    vip && vip.nextTierMin
      ? Math.min(100, Math.round(((vip.totalWagered - vip.minWagered) / (vip.nextTierMin - vip.minWagered)) * 100))
      : 100;

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 space-y-6">
      {/* Page Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-white/[0.08] pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Rewards & Tournaments</h1>
          <div className="mt-1 text-xs text-slate-400">
            Daily Bonus Wheel · VIP Loss Cashback · Live Aviator Races
          </div>
        </div>
        {user && vip && (
          <div className="flex items-center gap-6 text-xs tabular-nums">
            <div>
              <div className="text-slate-400">VIP Status</div>
              <div className="font-display text-base font-bold text-amber-400">{vip.tier}</div>
            </div>
            <div>
              <div className="text-slate-400">Total Wagered</div>
              <div className="font-mono text-base font-bold text-white">{formatKes(vip.totalWagered)}</div>
            </div>
          </div>
        )}
      </div>

      {/* Top Row: Daily Spin Wheel + VIP Cashback */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
        {/* Daily Spin Wheel Card */}
        <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-6 lg:col-span-6 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <RotateCw className="h-4 w-4 text-rose-400" />
              <span>Daily Bonus Wheel</span>
            </div>
            {status?.vip && (
              <span className="font-mono text-xs text-amber-400 tabular-nums">
                {status.vip.spinMultiplier}x Spin Boost
              </span>
            )}
          </div>

          <div className="my-5 flex flex-col items-center justify-center">
            {/* Pointer Triangle */}
            <div className="z-10 -mb-2 h-0 w-0 border-x-[10px] border-t-[16px] border-x-transparent border-t-amber-400 drop-shadow" />
            <div className="relative h-64 w-64 sm:h-72 sm:w-72 rounded-full border-4 border-amber-500/40 bg-[#090C12] shadow-2xl overflow-hidden">
              <svg
                viewBox="0 0 200 200"
                className="h-full w-full"
                style={{
                  transform: `rotate(${wheelDeg}deg)`,
                  transition: spinning ? 'transform 3.5s cubic-bezier(0.12, 0.85, 0.16, 1)' : 'none',
                }}
              >
                {segments.map((val, idx) => {
                  const slice = 360 / segments.length;
                  const startAngle = (idx * slice - 90) * (Math.PI / 180);
                  const endAngle = ((idx + 1) * slice - 90) * (Math.PI / 180);
                  const x1 = 100 + 98 * Math.cos(startAngle);
                  const y1 = 100 + 98 * Math.sin(startAngle);
                  const x2 = 100 + 98 * Math.cos(endAngle);
                  const y2 = 100 + 98 * Math.sin(endAngle);
                  const midAngleDeg = idx * slice + slice / 2;

                  return (
                    <g key={idx}>
                      <path
                        d={`M 100 100 L ${x1} ${y1} A 98 98 0 0 1 ${x2} ${y2} Z`}
                        fill={WHEEL_COLORS[idx % WHEEL_COLORS.length]}
                        stroke="rgba(255,255,255,0.16)"
                        strokeWidth="1"
                      />
                      <text
                        x="100"
                        y="32"
                        fill="#FFFFFF"
                        fontSize="10.5"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                        textAnchor="middle"
                        transform={`rotate(${midAngleDeg}, 100, 100)`}
                      >
                        {val}
                      </text>
                    </g>
                  );
                })}
                <circle cx="100" cy="100" r="18" fill="#090C12" stroke="#F59E0B" strokeWidth="2.5" />
                <text
                  x="100"
                  y="103"
                  fill="#F8FAFC"
                  fontSize="8"
                  fontWeight="800"
                  textAnchor="middle"
                >
                  KES
                </text>
              </svg>
            </div>
          </div>

          {!user ? (
            <button
              type="button"
              onClick={onRequireAuth}
              className="w-full rounded-lg bg-rose-600 py-3 text-xs font-bold text-white hover:bg-rose-500 transition-colors cursor-pointer"
            >
              Sign In to Spin Daily Wheel
            </button>
          ) : loading && !status ? (
            <div className="py-2 text-center text-xs text-slate-400">Checking spin availability...</div>
          ) : status && !status.spin.eligible ? (
            <div className="space-y-3 text-center">
              <p className="text-xs text-slate-300">
                Deposit KES {status.spin.minDeposit}+ via M-Pesa to unlock Daily Spin rewards.
              </p>
              <button
                type="button"
                onClick={onOpenWallet}
                className="w-full rounded-lg bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors cursor-pointer"
              >
                Deposit to Unlock
              </button>
            </div>
          ) : status && !status.spin.canSpinToday && status.spin.nextSpinAt > nowTick ? (
            <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0B0F17] px-4 py-3 text-xs">
              <span className="inline-flex items-center gap-1.5 text-slate-400">
                <Clock className="h-3.5 w-3.5 text-amber-400" />
                <span>Next Spin In</span>
              </span>
              <span className="font-mono font-bold text-white tabular-nums">
                {formatCountdown(status.spin.nextSpinAt, nowTick)}
              </span>
            </div>
          ) : (
            <button
              type="button"
              disabled={spinning}
              onClick={handleSpinWheel}
              className="w-full rounded-lg bg-rose-600 py-3 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {spinning ? 'Spinning Wheel...' : 'Spin Now (Free)'}
            </button>
          )}
        </div>

        {/* Right Column: VIP Tier Progression & Loss Cashback */}
        <div className="lg:col-span-6 flex flex-col gap-6">
          {/* VIP Tier Card */}
          <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Crown className="h-4 w-4 text-amber-400" />
                <span>VIP Loyalty Tier</span>
              </div>
              <span className="font-display text-sm font-bold text-amber-400">
                {vip ? vip.tier : 'Bronze'}
              </span>
            </div>

            {user && vip ? (
              <>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs tabular-nums">
                    <span className="text-slate-400">
                      {vip.nextTier ? `Progress to ${vip.nextTier}` : 'Highest VIP Rank Unlocked'}
                    </span>
                    <span className="font-mono text-white">
                      {vip.nextTierMin
                        ? `${formatKes(vip.totalWagered)} / ${formatKes(vip.nextTierMin)}`
                        : formatKes(vip.totalWagered)}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-amber-400 transition-all"
                      style={{ width: `${vipProgressPct}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2">
                  {vip.tiers.map((t) => {
                    const active = t.tier === vip.tier;
                    return (
                      <div
                        key={t.tier}
                        className={`rounded-lg border p-3 text-xs tabular-nums ${
                          active
                            ? 'border-amber-500/40 bg-amber-500/10'
                            : 'border-white/[0.06] bg-[#0B0F17]'
                        }`}
                      >
                        <div className={`font-semibold ${active ? 'text-amber-300' : 'text-white'}`}>
                          {t.tier}
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-emerald-400">
                          {Math.round(t.cashbackRate * 100)}% Cashback
                        </div>
                        <div className="font-mono text-[11px] text-slate-400">
                          {t.spinMultiplier}x Spin
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-400">
                Sign in and wager on Aviator flights to climb from Bronze to VIP Platinum for up to 10% cashback and 2x wheel prizes.
              </p>
            )}
          </div>

          {/* Loss Cashback Claim Card */}
          <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-6 flex-1 flex flex-col justify-between space-y-4">
            <div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <ShieldCheck className="h-4 w-4 text-emerald-400" />
                  <span>Loss Cashback</span>
                </div>
                {status?.cashback && (
                  <span className="font-mono text-xs text-emerald-400 tabular-nums">
                    {Math.round(status.cashback.rate * 100)}% Rate
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-xs text-slate-400">
                Receive cashback on net settled round losses based on your VIP tier.
              </p>
            </div>

            {user && status ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4 rounded-lg border border-white/[0.06] bg-[#0B0F17] p-4 tabular-nums">
                  <div>
                    <div className="text-[11px] text-slate-400">Net Loss Window</div>
                    <div className="mt-0.5 font-mono text-base font-semibold text-white">
                      {formatKes(status.cashback.netLoss)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-slate-400">Claimable Cashback</div>
                    <div className="mt-0.5 font-mono text-base font-bold text-emerald-400">
                      {formatKes(status.cashback.claimableAmount)}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={claimingCashback || status.cashback.claimableAmount < status.cashback.minClaim}
                  onClick={handleClaimCashback}
                  className="w-full rounded-lg bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:bg-white/10 disabled:text-slate-400 transition-colors cursor-pointer"
                >
                  {claimingCashback
                    ? 'Claiming...'
                    : status.cashback.claimableAmount >= status.cashback.minClaim
                      ? `Claim ${formatKes(status.cashback.claimableAmount)}`
                      : `Minimum KES ${status.cashback.minClaim} Required`}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onRequireAuth}
                className="w-full rounded-lg border border-white/15 bg-[#161D2C] py-2.5 text-xs font-semibold text-white hover:bg-[#1E273B] cursor-pointer"
              >
                Sign In to View Cashback
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Live Tournaments & Races Section */}
      <div className="rounded-xl border border-white/[0.08] bg-[#111622] overflow-hidden">
        <div className="flex flex-col justify-between gap-3 border-b border-white/[0.06] px-6 py-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" />
            <h2 className="font-display text-lg font-bold text-white">Live Aviator Tournaments</h2>
          </div>
          {tournaments.length > 0 && (
            <div className="flex items-center gap-1 rounded-lg bg-[#0B0F17] p-1 border border-white/[0.06]">
              {tournaments.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedTournId(t.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    selectedTourn?.id === t.id ? 'bg-amber-500 text-[#1C1400]' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t.cadence} · {formatKes(t.prizePool)}
                </button>
              ))}
            </div>
          )}
        </div>

        {!selectedTourn ? (
          <div className="p-8 text-center text-xs text-slate-400">No active tournaments right now.</div>
        ) : (
          <div className="p-6 space-y-5">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div>
                <h3 className="font-display text-xl font-bold text-white">{selectedTourn.title}</h3>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
                  <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                    <Flame className="h-3.5 w-3.5" />
                    {selectedTourn.status === 'ACTIVE' ? 'Live Race' : 'Completed'}
                  </span>
                  <span>·</span>
                  <span>Prize Pool {formatKes(selectedTourn.prizePool)}</span>
                  {selectedTourn.status === 'ACTIVE' && (
                    <>
                      <span>·</span>
                      <span>Ends in {formatCountdown(selectedTourn.endsAt, nowTick)}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-4 text-xs tabular-nums">
                <div>
                  <div className="text-slate-400">#1 Prize</div>
                  <div className="font-mono font-bold text-amber-400">{formatKes(selectedTourn.prizePool * 0.5)}</div>
                </div>
                <div>
                  <div className="text-slate-400">#2 Prize</div>
                  <div className="font-mono font-bold text-slate-200">{formatKes(selectedTourn.prizePool * 0.3)}</div>
                </div>
                <div>
                  <div className="text-slate-400">#3 Prize</div>
                  <div className="font-mono font-bold text-slate-300">{formatKes(selectedTourn.prizePool * 0.2)}</div>
                </div>
              </div>
            </div>

            {selectedTourn.myEntry && (
              <div className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs tabular-nums">
                <div className="flex items-center gap-2 font-semibold text-amber-200">
                  <Award className="h-4 w-4 text-amber-400" />
                  <span>Your Position: #{selectedTourn.myEntry.rank}</span>
                </div>
                <div className="font-mono text-white">
                  {selectedTourn.myEntry.points} pts · Best {selectedTourn.myEntry.bestMultiplier.toFixed(2)}x
                </div>
              </div>
            )}

            <div className="overflow-x-auto rounded-lg border border-white/[0.06]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.06] bg-[#0B0F17] text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">Rank</th>
                    <th className="px-4 py-3 font-medium">Player</th>
                    <th className="px-4 py-3 font-medium text-right">Best Odds</th>
                    <th className="px-4 py-3 font-medium text-right">Race Points</th>
                    <th className="px-4 py-3 font-medium text-right">Prize</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04] tabular-nums">
                  {selectedTourn.entries.map((entry) => {
                    const prizeShare =
                      entry.rank === 1 ? 0.5 : entry.rank === 2 ? 0.3 : entry.rank === 3 ? 0.2 : 0;
                    const prize = selectedTourn.prizePool * prizeShare;
                    return (
                      <tr
                        key={entry.participantId}
                        className={entry.isMe ? 'bg-amber-500/[0.08]' : 'hover:bg-white/[0.02]'}
                      >
                        <td className="px-4 py-3 font-mono font-bold text-amber-400">#{entry.rank}</td>
                        <td className="px-4 py-3 font-semibold text-white">
                          {entry.username}
                          {entry.isMe ? ' (You)' : ''}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-sky-400">
                          {entry.bestMultiplier.toFixed(2)}x
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-white">
                          {entry.points.toLocaleString('en-KE')}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-400">
                          {prize > 0 ? formatKes(prize) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Referral Program Card */}
      <div className="mt-8 rounded-xl border border-white/[0.08] bg-[#111622] p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Users className="h-4 w-4 text-emerald-400" />
              <span>Refer Friends &amp; Earn Commission</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Share your {PUBLIC_SITE_URL.replace(/^https?:\/\//, '')} link. Earn referral deposit bonuses on KES 200+ deposits plus commission on every real-money bet.
            </p>
          </div>
          {user && (
            <div className="flex items-center gap-4 text-xs tabular-nums shrink-0">
              <div>
                <div className="text-slate-400">Invited</div>
                <div className="font-mono font-bold text-white">{user.invitedCount}</div>
              </div>
              <div>
                <div className="text-slate-400">Total Earned</div>
                <div className="font-mono font-bold text-emerald-400">{formatKes(user.referralEarnings)}</div>
              </div>
            </div>
          )}
        </div>

        {user ? (
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex-1 truncate rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 font-mono text-xs text-slate-300">
              {`${PUBLIC_SITE_URL}/?ref=${user.inviteCode}`}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(user.inviteCode).catch(() => {});
                  onNotify(`Invite code ${user.inviteCode} copied.`, 'success');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#161D2C] px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-[#1E273B] cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Code: {user.inviteCode}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(`${PUBLIC_SITE_URL}/?ref=${user.inviteCode}`).catch(() => {});
                  setCopiedRef(true);
                  setTimeout(() => setCopiedRef(false), 1800);
                  onNotify('Referral link copied.', 'success');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
              >
                {copiedRef ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
                <span>{copiedRef ? 'Copied Link' : 'Copy Referral Link'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4">
            <button
              type="button"
              onClick={onRequireAuth}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
            >
              Sign Up to Get Your Referral Link
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
