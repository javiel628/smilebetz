import { useCallback, useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Check, Copy, Gift, RefreshCw, Smartphone, Users, X } from 'lucide-react';
import type { BootstrapStatus, PublicUser, TransactionItem } from '../types';
import { apiRequest, formatDateTime, formatKes, PUBLIC_SITE_URL } from '../utils/api';

interface WalletViewProps {
  user: PublicUser;
  token: string;
  bootstrapStatus: BootstrapStatus;
  onBalanceChange: (newBalance: number) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

interface ActiveStkPrompt {
  checkoutRequestId: string;
  merchantRequestId: string;
  phone: string;
  amount: number;
  customerMessage: string;
}

export function WalletView({
  user,
  token,
  onBalanceChange,
  onNotify,
}: WalletViewProps) {
  const [actionTab, setActionTab] = useState<'deposit' | 'withdraw'>('deposit');
  const [phone, setPhone] = useState(user.phone);
  const [amount, setAmount] = useState('500');
  const [loading, setLoading] = useState(false);
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [loadingTx, setLoadingTx] = useState(true);

  const [stkPrompt, setStkPrompt] = useState<ActiveStkPrompt | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);

  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [redeemingPromo, setRedeemingPromo] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const loadTransactions = useCallback(async () => {
    setLoadingTx(true);
    try {
      const res = await apiRequest<{ transactions: TransactionItem[] }>('/api/wallet/transactions', {
        token,
      });
      setTransactions(res.transactions);
    } catch {
      // Ignore silent load errors
    } finally {
      setLoadingTx(false);
    }
  }, [token]);

  useEffect(() => {
    loadTransactions();
  }, [loadTransactions]);

  const pollDepositStatus = useCallback(
    async (checkoutId: string, silent = true) => {
      if (!silent) setCheckingStatus(true);
      try {
        const res = await apiRequest<{
          status: 'PENDING' | 'COMPLETED' | 'FAILED';
          mpesaReceipt?: string | null;
          note?: string | null;
          firstDepositBonus?: number;
          balance: number;
        }>(`/api/wallet/deposit/status/${encodeURIComponent(checkoutId)}`, { token });

        if (res.status === 'COMPLETED') {
          onBalanceChange(res.balance);
          setStkPrompt(null);
          await loadTransactions();
          onNotify(
            `M-Pesa deposit confirmed${res.mpesaReceipt ? ` (${res.mpesaReceipt})` : ''}.${
              res.firstDepositBonus && res.firstDepositBonus > 0
                ? ` +${formatKes(res.firstDepositBonus)} First Deposit Bonus credited!`
                : ' Wallet credited!'
            }`,
            'success'
          );
        } else if (res.status === 'FAILED') {
          setStkPrompt(null);
          await loadTransactions();
          onNotify(res.note || 'M-Pesa payment was cancelled or declined.', 'error');
        } else if (!silent) {
          onNotify('Waiting for M-Pesa PIN confirmation on your phone.', 'success');
        }
      } catch {
        if (!silent) {
          onNotify('Could not check M-Pesa status right now.', 'error');
        }
      } finally {
        if (!silent) setCheckingStatus(false);
      }
    },
    [token, onBalanceChange, loadTransactions, onNotify]
  );

  useEffect(() => {
    if (!stkPrompt) return;
    const interval = setInterval(() => {
      pollDepositStatus(stkPrompt.checkoutRequestId, true);
    }, 3000);
    return () => clearInterval(interval);
  }, [stkPrompt, pollDepositStatus]);

  async function handleDepositSubmit(e: React.FormEvent) {
    e.preventDefault();
    const numericAmount = Math.round(Number(amount));
    if (!Number.isFinite(numericAmount) || numericAmount < 100 || numericAmount > 150000) {
      onNotify('Minimum M-Pesa deposit is KES 100 (max KES 150,000).', 'error');
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{
        transaction: TransactionItem;
        stkPush: {
          checkoutRequestId: string;
          merchantRequestId: string;
          customerMessage: string;
        };
      }>('/api/wallet/deposit/stkpush', {
        method: 'POST',
        token,
        body: { phone, amount: numericAmount },
      });

      setStkPrompt({
        checkoutRequestId: res.stkPush.checkoutRequestId,
        merchantRequestId: res.stkPush.merchantRequestId,
        phone,
        amount: numericAmount,
        customerMessage: res.stkPush.customerMessage,
      });
      loadTransactions();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to initiate M-Pesa deposit.', 'error');
    } finally {
      setLoading(false);
    }
  }

  async function handleWithdrawSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiRequest<{ status: string; mpesaReceipt: string | null; balance: number }>(
        '/api/wallet/withdraw',
        {
          method: 'POST',
          token,
          body: { phone, amount: Number(amount) },
        }
      );
      onBalanceChange(res.balance);
      await loadTransactions();
      if (res.status === 'PENDING_APPROVAL') {
        onNotify('Withdrawal submitted for payout review. You will be notified once sent.', 'success');
      } else if (res.status === 'PENDING') {
        onNotify(`M-Pesa payout initiated to ${phone}. Confirmation will arrive shortly.`, 'success');
      } else {
        onNotify(`Withdrawal sent to ${phone}${res.mpesaReceipt ? ` · Receipt ${res.mpesaReceipt}` : ''}`, 'success');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Withdrawal failed.', 'error');
    } finally {
      setLoading(false);
    }
  }

  async function handleRedeemPromo(e: React.FormEvent) {
    e.preventDefault();
    const code = promoCodeInput.trim().toUpperCase();
    if (!code) return;
    setRedeemingPromo(true);
    try {
      const res = await apiRequest<{ code: string; bonusAmount: number; balance: number }>(
        '/api/wallet/promo/redeem',
        {
          method: 'POST',
          token,
          body: { code },
        }
      );
      onBalanceChange(res.balance);
      setPromoCodeInput('');
      await loadTransactions();
      onNotify(`Promo ${res.code} redeemed (+${formatKes(res.bonusAmount)})!`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not redeem promo code.', 'error');
    } finally {
      setRedeemingPromo(false);
    }
  }

  const referralLink = user.inviteCode ? `${PUBLIC_SITE_URL}/?ref=${user.inviteCode}` : '';

  function handleCopyInvite() {
    if (!user.inviteCode) return;
    navigator.clipboard?.writeText(user.inviteCode).catch(() => {});
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 1800);
    onNotify(`Invitation code ${user.inviteCode} copied.`, 'success');
  }

  function handleCopyReferralLink() {
    if (!referralLink) return;
    navigator.clipboard?.writeText(referralLink).catch(() => {});
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 1800);
    onNotify('Referral link copied.', 'success');
  }

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 sm:px-6">
      {/* Header Summary */}
      <div className="flex flex-col justify-between gap-4 border-b border-white/[0.08] pb-6 sm:flex-row sm:items-end">
        <div>
          <div className="inline-flex items-center gap-2">
            <span className="rounded bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-emerald-300 border border-emerald-500/35">
              REAL
            </span>
            <span className="text-xs text-slate-400">Real M-Pesa Balance</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold text-white">M-Pesa Wallet</h1>
        </div>
        <div className="text-left sm:text-right">
          <div className="text-xs font-medium text-slate-400">Real Withdrawable Balance</div>
          <div className="font-mono text-3xl font-bold text-emerald-400 tabular-nums">
            {formatKes(user.balance)}
          </div>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Action Card */}
        <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-6 lg:col-span-5">
          <div className="flex items-center gap-1 rounded-lg bg-[#0B0F17] p-1 border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setActionTab('deposit')}
              className={`flex-1 rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer ${
                actionTab === 'deposit' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Deposit
            </button>
            <button
              type="button"
              onClick={() => setActionTab('withdraw')}
              className={`flex-1 rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer ${
                actionTab === 'withdraw' ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Withdraw
            </button>
          </div>

          <form
            onSubmit={actionTab === 'deposit' ? handleDepositSubmit : handleWithdrawSubmit}
            className="mt-5 space-y-4"
          >
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                M-Pesa Phone Number
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="254712345678"
                className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 font-mono text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Amount (KES)
                </label>
                {actionTab === 'deposit' && (
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    Min KES 100 · Max KES 150,000
                  </span>
                )}
              </div>
              <input
                type="number"
                required
                min={actionTab === 'deposit' ? 100 : 1}
                max={150000}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 font-mono text-base font-semibold text-white focus:border-emerald-500 focus:outline-none"
              />
              <div className="mt-2 grid grid-cols-4 gap-2">
                {[100, 500, 1000, 5000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAmount(String(preset))}
                    className="rounded border border-white/[0.08] bg-[#161D2C] py-1.5 font-mono text-xs text-slate-300 hover:bg-[#1E273B] cursor-pointer"
                  >
                    +{preset}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className={`w-full rounded-lg px-4 py-3 text-sm font-semibold text-white transition-colors disabled:opacity-50 cursor-pointer ${
                actionTab === 'deposit'
                  ? 'bg-emerald-600 hover:bg-emerald-500'
                  : 'bg-rose-600 hover:bg-rose-500'
              }`}
            >
              {loading
                ? 'Processing...'
                : actionTab === 'deposit'
                  ? 'Deposit Now'
                  : 'Withdraw Real Balance'}
            </button>
            {actionTab === 'withdraw' && (
              <p className="text-[11px] text-slate-400 text-center">
                Real money withdrawals only. Demo balance cannot be withdrawn.
              </p>
            )}
          </form>

          {/* Promo Code & Personal Invitation Code */}
          <div className="mt-6 space-y-4 border-t border-white/[0.08] pt-5">
            <form onSubmit={handleRedeemPromo} className="space-y-2">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Gift className="h-3.5 w-3.5 text-amber-400" />
                <span>Promo Code</span>
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={20}
                  value={promoCodeInput}
                  onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                  placeholder="Enter promo code"
                  className="flex-1 rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs uppercase text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={redeemingPromo || !promoCodeInput.trim()}
                  className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-[#1C1400] hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {redeemingPromo ? '...' : 'Apply'}
                </button>
              </div>
            </form>

            <div className="rounded-lg border border-white/[0.08] bg-[#0B0F17] p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-300">
                  <Users className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Your Invitation Code</span>
                </span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {user.invitedCount} invited
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="font-mono text-base font-bold tracking-wider text-white">
                  {user.inviteCode}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleCopyInvite}
                    className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#161D2C] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1E273B] cursor-pointer"
                  >
                    {copiedInvite ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedInvite ? 'Copied' : 'Code'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyReferralLink}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-600/20 border border-emerald-500/35 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-600/30 cursor-pointer"
                  >
                    Copy Link
                  </button>
                </div>
              </div>
              {referralLink && (
                <div className="mt-2 truncate rounded border border-white/[0.06] bg-[#111622] px-2.5 py-1.5 font-mono text-[11px] text-slate-400">
                  {referralLink}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Transaction Ledger */}
        <div className="rounded-xl border border-white/[0.08] bg-[#111622] lg:col-span-7 overflow-hidden">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
            <h2 className="text-sm font-semibold text-white">Transaction History</h2>
            <span className="text-xs text-slate-400 tabular-nums">{transactions.length} records</span>
          </div>

          <div className="overflow-x-auto">
            {loadingTx ? (
              <div className="p-8 text-center text-sm text-slate-400">Loading wallet ledger...</div>
            ) : transactions.length === 0 ? (
              <div className="p-10 text-center">
                <p className="text-sm font-medium text-slate-300">No transactions yet</p>
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.06] bg-[#0B0F17] text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">Type</th>
                    <th className="px-4 py-3 font-medium">Receipt</th>
                    <th className="px-4 py-3 font-medium text-right">Amount</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04] tabular-nums">
                  {transactions.map((tx) => {
                    const isCredit =
                      tx.type === 'DEPOSIT_MPESA' ||
                      tx.type === 'ADMIN_CREDIT' ||
                      tx.type === 'PROMO_BONUS';
                    return (
                      <tr key={tx.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3 font-medium text-slate-200">
                          <span className="inline-flex items-center gap-1.5">
                            {isCredit ? (
                              <ArrowDownLeft className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <ArrowUpRight className="h-3.5 w-3.5 text-rose-400" />
                            )}
                            {tx.type === 'DEPOSIT_MPESA'
                              ? 'M-Pesa Deposit'
                              : tx.type === 'WITHDRAW_MPESA'
                                ? 'M-Pesa Withdraw'
                                : tx.type === 'PROMO_BONUS'
                                  ? 'Promo Bonus'
                                  : tx.type === 'ADMIN_CREDIT'
                                    ? 'Bonus Credit'
                                    : 'Account Debit'}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-400">
                          {tx.mpesa_receipt || tx.checkout_request_id?.slice(-8) || '—'}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono font-semibold ${
                            isCredit ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {isCredit ? '+' : '-'}
                          {formatKes(tx.amount)}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={
                              tx.status === 'COMPLETED'
                                ? 'text-emerald-400 font-medium'
                                : tx.status === 'PENDING' || tx.status === 'PENDING_APPROVAL'
                                  ? 'text-amber-400 font-medium'
                                  : 'text-rose-400 font-medium'
                            }
                          >
                            {tx.status === 'COMPLETED'
                              ? 'Completed'
                              : tx.status === 'PENDING_APPROVAL'
                                ? 'Under Review'
                                : tx.status === 'PENDING'
                                  ? 'Pending M-Pesa'
                                  : 'Failed'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-500">
                          {formatDateTime(tx.created_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* Live M-Pesa Phone Prompt Waiting Modal */}
      {stkPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm overflow-hidden rounded-2xl border border-emerald-500/30 bg-[#0F1722] shadow-2xl">
            <div className="flex items-center justify-between bg-emerald-700 px-5 py-3.5 text-white">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <Smartphone className="h-4 w-4" />
                <span>Lipa Na M-Pesa</span>
              </div>
              <button
                type="button"
                onClick={() => setStkPrompt(null)}
                className="rounded p-1 hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-lg border border-white/10 bg-[#090C12] p-4 text-sm space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-400">Account</span>
                  <span className="font-semibold text-white">BETKENYA</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-slate-400">Phone</span>
                  <span className="font-mono text-slate-200">{stkPrompt.phone}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-slate-400">Amount</span>
                  <span className="font-mono font-bold text-emerald-400">{formatKes(stkPrompt.amount)}</span>
                </div>
              </div>

              <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-3.5 text-xs leading-relaxed text-emerald-100">
                Check your phone (<span className="font-mono font-semibold">{stkPrompt.phone}</span>) and enter your
                M-Pesa PIN to complete the payment. Your balance updates automatically once M-Pesa confirms.
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setStkPrompt(null)}
                  className="rounded-lg border border-white/15 py-2.5 text-xs font-semibold text-slate-300 hover:bg-white/5 cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={checkingStatus}
                  onClick={() => pollDepositStatus(stkPrompt.checkoutRequestId, false)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checkingStatus ? 'animate-spin' : ''}`} />
                  <span>{checkingStatus ? 'Checking...' : 'Check Status'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
