import { useEffect, useState } from 'react';
import type { PlayerBetRecord } from '../types';
import { apiRequest, formatDateTime, formatKes } from '../utils/api';

interface MyBetsViewProps {
  token: string;
}

export function MyBetsView({ token }: MyBetsViewProps) {
  const [bets, setBets] = useState<PlayerBetRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'won' | 'lost'>('all');

  useEffect(() => {
    setLoading(true);
    apiRequest<{ bets: PlayerBetRecord[] }>('/api/game/my-bets', { token })
      .then((res) => setBets(res.bets))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [token]);

  const filtered = bets.filter((b) => {
    if (filter === 'won') return b.status === 'CASHED_OUT';
    if (filter === 'lost') return b.status === 'LOST';
    return true;
  });

  const totalStaked = bets.reduce((s, b) => s + b.stake, 0);
  const totalWon = bets.reduce((s, b) => s + b.payout, 0);

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 sm:px-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/[0.08] pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">My Bet History</h1>
        </div>
        <div className="flex items-center gap-6 text-xs tabular-nums">
          <div>
            <div className="text-slate-400">Total Staked</div>
            <div className="font-mono text-base font-semibold text-white">{formatKes(totalStaked)}</div>
          </div>
          <div>
            <div className="text-slate-400">Total Returned</div>
            <div className="font-mono text-base font-semibold text-emerald-400">{formatKes(totalWon)}</div>
          </div>
        </div>
      </div>

      <div className="mt-5 flex items-center gap-1 rounded-lg bg-[#111622] p-1 border border-white/[0.08] w-fit">
        {(['all', 'won', 'lost'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilter(tab)}
            className={`rounded-md px-4 py-1.5 text-xs font-semibold capitalize transition-colors cursor-pointer ${
              filter === tab ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            {tab === 'all' ? 'All Bets' : tab === 'won' ? 'Cashed Out' : 'Flew Away'}
          </button>
        ))}
      </div>

      <div className="mt-4 overflow-hidden rounded-xl border border-white/[0.08] bg-[#111622]">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-400">Loading your bets...</div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-medium text-slate-300">No bets match this filter yet</p>
            <p className="mt-1 text-xs text-slate-500">Head to the Aviator arena to place your first flight stake.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.06] bg-[#0B0F17] text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Round</th>
                  <th className="px-4 py-3 font-medium text-right">Stake</th>
                  <th className="px-4 py-3 font-medium text-right">Cash Out Odds</th>
                  <th className="px-4 py-3 font-medium text-right">Payout</th>
                  <th className="px-4 py-3 font-medium">Outcome</th>
                  <th className="px-4 py-3 font-medium text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04] tabular-nums">
                {filtered.map((b) => (
                  <tr key={b.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-mono text-slate-300">BK-{b.roundId}</td>
                    <td className="px-4 py-3 text-right font-mono text-white">{formatKes(b.stake)}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-300">
                      {b.cashoutMultiplier ? `${b.cashoutMultiplier.toFixed(2)}x` : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-400">
                      {b.payout > 0 ? formatKes(b.payout) : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          b.status === 'CASHED_OUT'
                            ? 'text-emerald-400 font-medium'
                            : b.status === 'LOST'
                              ? 'text-rose-400 font-medium'
                              : 'text-amber-400 font-medium'
                        }
                      >
                        {b.status === 'CASHED_OUT'
                          ? 'Won'
                          : b.status === 'LOST'
                            ? 'Flew Away'
                            : b.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-500">
                      {formatDateTime(b.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
