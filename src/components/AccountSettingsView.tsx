import { useEffect, useState } from 'react';
import { Check, Copy, Gift, KeyRound, Link2, UserCheck, UserCog, Users } from 'lucide-react';
import type { PublicUser } from '../types';
import { apiRequest, formatDateTime, formatKes, PUBLIC_SITE_URL } from '../utils/api';

interface InvitedFriend {
  id: string;
  fullName: string;
  status: string;
  createdAt: number;
  bonusEarned: number;
  depositQualified: boolean;
}

interface AccountSettingsViewProps {
  user: PublicUser;
  token: string;
  onUserUpdate: (updatedUser: PublicUser) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function AccountSettingsView({
  user,
  token,
  onUserUpdate,
  onNotify,
}: AccountSettingsViewProps) {
  const [fullName, setFullName] = useState(user.fullName);
  const [phone, setPhone] = useState(user.phone);
  const [email, setEmail] = useState(user.email);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [redeemingPromo, setRedeemingPromo] = useState(false);

  const [invites, setInvites] = useState<InvitedFriend[]>([]);
  const [referralStats, setReferralStats] = useState({
    referralEarnings: user.referralEarnings || 0,
    unclaimedCommission: user.unclaimedCommission || 0,
    referralDepositBonus: 50,
    referralBetCommissionPct: 2,
  });
  const [claimingCommission, setClaimingCommission] = useState(false);
  const [loadingInvites, setLoadingInvites] = useState(true);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    setFullName(user.fullName);
    setPhone(user.phone);
    setEmail(user.email);
  }, [user.fullName, user.phone, user.email]);

  useEffect(() => {
    setLoadingInvites(true);
    apiRequest<{
      inviteCode: string;
      invitedCount: number;
      referralEarnings: number;
      unclaimedCommission: number;
      referralDepositBonus: number;
      referralBetCommissionPct: number;
      invites: InvitedFriend[];
    }>('/api/account/invites', { token })
      .then((res) => {
        setInvites(res.invites);
        setReferralStats({
          referralEarnings: res.referralEarnings,
          unclaimedCommission: res.unclaimedCommission,
          referralDepositBonus: res.referralDepositBonus,
          referralBetCommissionPct: res.referralBetCommissionPct,
        });
      })
      .catch(() => {})
      .finally(() => setLoadingInvites(false));
  }, [token]);

  const inviteLink = `${PUBLIC_SITE_URL}/?ref=${user.inviteCode}`;

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await apiRequest<{ user: PublicUser }>('/api/account/profile', {
        method: 'PATCH',
        token,
        body: { fullName, phone, email },
      });
      onUserUpdate(res.user);
      onNotify('Account profile updated.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      onNotify('New passwords do not match.', 'error');
      return;
    }
    setSavingPassword(true);
    try {
      await apiRequest('/api/account/password', {
        method: 'POST',
        token,
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onNotify('Password updated successfully.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not change password.', 'error');
    } finally {
      setSavingPassword(false);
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
      onUserUpdate({ ...user, balance: res.balance });
      setPromoCodeInput('');
      onNotify(`Promo ${res.code} redeemed (+${formatKes(res.bonusAmount)})!`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not redeem promo code.', 'error');
    } finally {
      setRedeemingPromo(false);
    }
  }

  function handleCopyCode() {
    navigator.clipboard?.writeText(user.inviteCode).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
    onNotify(`Invitation code ${user.inviteCode} copied.`, 'success');
  }

  function handleCopyLink() {
    navigator.clipboard?.writeText(inviteLink).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
    onNotify('Invitation link copied.', 'success');
  }

  async function handleClaimCommission() {
    setClaimingCommission(true);
    try {
      const res = await apiRequest<{ claimedAmount: number; balance: number }>(
        '/api/account/invites/claim',
        { method: 'POST', token }
      );
      onUserUpdate({ ...user, balance: res.balance, unclaimedCommission: 0 });
      setReferralStats((prev) => ({ ...prev, unclaimedCommission: 0 }));
      onNotify(`Claimed ${formatKes(res.claimedAmount)} referral commission!`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not claim commission.', 'error');
    } finally {
      setClaimingCommission(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 sm:px-6 space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/[0.08] pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Account Settings</h1>
          <div className="mt-1 text-xs text-slate-400">
            Member since {formatDateTime(user.createdAt)}
          </div>
        </div>
        <div className="flex items-center gap-6 text-xs tabular-nums">
          <div>
            <div className="text-slate-400">Wallet Balance</div>
            <div className="font-mono text-lg font-bold text-emerald-400">{formatKes(user.balance)}</div>
          </div>
          <div>
            <div className="text-slate-400">Friends Invited</div>
            <div className="font-mono text-lg font-bold text-white">{user.invitedCount}</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Profile & Password */}
        <div className="space-y-6 lg:col-span-6">
          <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-6">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <UserCog className="h-4 w-4 text-rose-400" />
              <span>Profile Details</span>
            </div>

            <form onSubmit={handleSaveProfile} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Full Name</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={60}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white focus:border-rose-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">M-Pesa Phone Number</label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 font-mono text-sm text-white focus:border-rose-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Email Address</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white focus:border-rose-500 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="w-full rounded-lg bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50 transition-colors cursor-pointer"
              >
                {savingProfile ? 'Saving...' : 'Save Profile'}
              </button>
            </form>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-6">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <KeyRound className="h-4 w-4 text-amber-400" />
              <span>Change Password</span>
            </div>

            <form onSubmit={handleChangePassword} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Current Password</label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white focus:border-amber-400 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">New Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Confirm Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingPassword}
                className="w-full rounded-lg border border-white/15 bg-[#161D2C] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1E273B] disabled:opacity-50 transition-colors cursor-pointer"
              >
                {savingPassword ? 'Updating...' : 'Update Password'}
              </button>
            </form>
          </div>
        </div>

        {/* Right Column: Invite Friends, Promo Code & Invited List */}
        <div className="space-y-6 lg:col-span-6">
          <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Users className="h-4 w-4 text-emerald-400" />
                <span>Invite Friends</span>
              </div>
              <span className="font-mono text-xs text-emerald-400 tabular-nums">
                {user.invitedCount} joined
              </span>
            </div>

            <div className="rounded-lg border border-white/[0.08] bg-[#0B0F17] p-4 space-y-3">
              <div>
                <div className="text-[11px] font-medium text-slate-400">Your Invitation Code</div>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="font-mono text-xl font-bold tracking-wider text-white">
                    {user.inviteCode}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors cursor-pointer"
                  >
                    {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedCode ? 'Copied' : 'Copy Code'}</span>
                  </button>
                </div>
              </div>

              <div className="border-t border-white/[0.06] pt-3">
                <div className="text-[11px] font-medium text-slate-400">Invitation Link</div>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={inviteLink}
                    className="flex-1 truncate rounded-lg border border-white/10 bg-[#111622] px-3 py-2 font-mono text-xs text-slate-300 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#161D2C] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1E273B] shrink-0 cursor-pointer"
                  >
                    {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Link2 className="h-3.5 w-3.5" />}
                    <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 border-t border-white/[0.06] pt-3 text-xs tabular-nums">
                <div>
                  <div className="text-[11px] text-slate-400">Total Referral Earned</div>
                  <div className="mt-0.5 font-mono font-bold text-white">
                    {formatKes(referralStats.referralEarnings)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-slate-400">Unclaimed Commission</div>
                  <div className="mt-0.5 font-mono font-bold text-emerald-400">
                    {formatKes(referralStats.unclaimedCommission)}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-t border-white/[0.06] pt-3">
                <div className="text-[11px] text-slate-400">
                  Earn {formatKes(referralStats.referralDepositBonus)} per KES 200+ deposit +{' '}
                  {referralStats.referralBetCommissionPct}% bet commission
                </div>
                <button
                  type="button"
                  disabled={claimingCommission || referralStats.unclaimedCommission < 20}
                  onClick={handleClaimCommission}
                  className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:bg-white/10 disabled:text-slate-400 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {claimingCommission ? 'Claiming...' : 'Claim to Wallet'}
                </button>
              </div>
            </div>

            <form onSubmit={handleRedeemPromo} className="space-y-2 border-t border-white/[0.06] pt-4">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Gift className="h-3.5 w-3.5 text-amber-400" />
                <span>Redeem Promo Code</span>
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={20}
                  value={promoCodeInput}
                  onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                  placeholder="Enter promo code"
                  className="flex-1 rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2 font-mono text-xs uppercase text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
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
          </div>

          {/* Invited Friends List */}
          <div className="rounded-xl border border-white/[0.08] bg-[#111622] overflow-hidden">
            <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <UserCheck className="h-4 w-4 text-emerald-400" />
                <span>Invited Players</span>
              </div>
              <span className="text-xs text-slate-400 tabular-nums">{invites.length} total</span>
            </div>

            {loadingInvites ? (
              <div className="p-8 text-center text-xs text-slate-400">Loading...</div>
            ) : invites.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No invited players yet. Share your code above to invite friends.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.04]">
                {invites.map((friend) => (
                  <div key={friend.id} className="flex items-center justify-between px-5 py-3 text-xs tabular-nums">
                    <div>
                      <div className="font-semibold text-white">{friend.fullName}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {formatDateTime(friend.createdAt)} ·{' '}
                        {friend.depositQualified ? 'Qualified Deposit' : 'Pending KES 200+ Deposit'}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-semibold text-emerald-400">
                        {friend.bonusEarned > 0 ? `+${formatKes(friend.bonusEarned)}` : '—'}
                      </div>
                      <div
                        className={
                          friend.status === 'active'
                            ? 'text-[11px] text-slate-400'
                            : 'text-[11px] text-rose-400'
                        }
                      >
                        {friend.status === 'active' ? 'Active' : 'Suspended'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
