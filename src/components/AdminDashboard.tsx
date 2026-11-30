import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRightLeft,
  Bell,
  CheckCircle2,
  CloudRain,
  DollarSign,
  Eye,
  EyeOff,
  FileText,
  Gift,
  ImagePlus,
  LifeBuoy,
  Megaphone,
  Radar,
  RefreshCw,
  Search,
  Send,
  Sliders,
  Trash2,
  Trophy,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AdminNotificationGroup,
  AdminOverview,
  AdminPredictionsPayload,
  AdminUserRow,
  AuditLogItem,
  OfferItem,
  PlatformSettings,
  PromoCodeItem,
  PublicGameSnapshot,
  PublicUser,
  SupportTicketItem,
  TournamentItem,
  TransactionItem,
} from '../types';
import { apiRequest, formatDateTime, formatKes } from '../utils/api';

interface AdminDashboardProps {
  token: string;
  currentUser: PublicUser;
  game: PublicGameSnapshot;
  livePredictions: AdminPredictionsPayload | null;
  onAdminBalanceChange?: (newBalance: number) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type AdminSection = 'predictions' | 'offers' | 'tournaments' | 'users' | 'ledger' | 'support' | 'audit';

function formatZoneLabel(zone: string): { label: string; colorClass: string } {
  switch (zone) {
    case 'INSTANT_DROP':
      return { label: 'Instant Drop Risk', colorClass: 'text-rose-400' };
    case 'LOW_ALTITUDE':
      return { label: 'Low Altitude (1.2x–2x)', colorClass: 'text-slate-300' };
    case 'CRUISE_CLIMB':
      return { label: 'Cruise Climb (2x–5x)', colorClass: 'text-sky-400' };
    case 'HIGH_SURGE':
      return { label: 'High Surge (5x–15x)', colorClass: 'text-emerald-400' };
    case 'MOONSHOT':
      return { label: 'Moonshot Spike (15x+)', colorClass: 'text-amber-400' };
    default:
      return { label: zone, colorClass: 'text-slate-300' };
  }
}

export function AdminDashboard({
  token,
  currentUser,
  game,
  livePredictions,
  onAdminBalanceChange,
  onNotify,
}: AdminDashboardProps) {
  const [section, setSection] = useState<AdminSection>('predictions');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [predictions, setPredictions] = useState<AdminPredictionsPayload | null>(livePredictions);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [userFilter, setUserFilter] = useState<'all' | 'active' | 'suspended' | 'admin'>('all');

  // Wallet adjustment modal state
  const [adjustTarget, setAdjustTarget] = useState<AdminUserRow | null>(null);
  const [adjustDirection, setAdjustDirection] = useState<'credit' | 'debit'>('credit');
  const [adjustAmount, setAdjustAmount] = useState('1000');
  const [adjustNote, setAdjustNote] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  // Collect funds to admin account modal state
  const [collectTarget, setCollectTarget] = useState<AdminUserRow | null>(null);
  const [collectAmount, setCollectAmount] = useState('');
  const [collectNote, setCollectNote] = useState('');
  const [collecting, setCollecting] = useState(false);

  // Override round modal state
  const [overrideRoundNum, setOverrideRoundNum] = useState<number | null>(null);
  const [overrideVal, setOverrideVal] = useState('5.00');
  const [overriding, setOverriding] = useState(false);

  // Rain promo modal state
  const [rainOpen, setRainOpen] = useState(false);
  const [rainAmount, setRainAmount] = useState('100');
  const [rainSlots, setRainSlots] = useState('10');
  const [droppingRain, setDroppingRain] = useState(false);

  // Offers & promos state
  const [offers, setOffers] = useState<OfferItem[]>([]);
  const [offerTitle, setOfferTitle] = useState('');
  const [offerMessage, setOfferMessage] = useState('');
  const [offerCta, setOfferCta] = useState('Deposit Now');
  const [offerImageData, setOfferImageData] = useState<string | null>(null);
  const [offerAnnounceChat, setOfferAnnounceChat] = useState(true);
  const [publishingOffer, setPublishingOffer] = useState(false);

  // Promo codes state
  const [promos, setPromos] = useState<PromoCodeItem[]>([]);
  const [promoCode, setPromoCode] = useState('');
  const [promoBonus, setPromoBonus] = useState('250');
  const [promoMaxUses, setPromoMaxUses] = useState('50');
  const [promoMinDeposit, setPromoMinDeposit] = useState('200');
  const [promoAnnounceChat, setPromoAnnounceChat] = useState(true);
  const [creatingPromo, setCreatingPromo] = useState(false);

  // Pending withdrawal queue & platform settings state
  const [pendingWithdrawals, setPendingWithdrawals] = useState<TransactionItem[]>([]);
  const [withdrawalReceipts, setWithdrawalReceipts] = useState<Record<string, string>>({});
  const [resolvingTxId, setResolvingTxId] = useState<string | null>(null);
  const [settings, setSettings] = useState<PlatformSettings>({
    withdrawAutoLimit: 5000,
    firstDepositBonusPct: 100,
    firstDepositBonusCap: 5000,
    firstDepositMin: 100,
    referralDepositBonus: 50,
    referralBetCommissionPct: 2,
  });
  const [savingSettings, setSavingSettings] = useState(false);

  // Bulk messaging & notifications list state
  const [bulkTitle, setBulkTitle] = useState('');
  const [bulkMessage, setBulkMessage] = useState('');
  const [bulkAudience, setBulkAudience] = useState<'all' | 'depositors'>('all');
  const [bulkPostChat, setBulkPostChat] = useState(false);
  const [sendingBulk, setSendingBulk] = useState(false);
  const [adminNotifications, setAdminNotifications] = useState<AdminNotificationGroup[]>([]);

  // Tournaments manager state
  const [tournaments, setTournaments] = useState<TournamentItem[]>([]);
  const [newTournTitle, setNewTournTitle] = useState('');
  const [newTournCadence, setNewTournCadence] = useState<'Weekly' | 'Daily'>('Weekly');
  const [newTournPrize, setNewTournPrize] = useState('15000');
  const [newTournDays, setNewTournDays] = useState('7');
  const [creatingTourn, setCreatingTourn] = useState(false);

  // Support tickets state
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [ticketFilter, setTicketFilter] = useState<'ALL' | 'OPEN' | 'REPLIED' | 'RESOLVED'>('ALL');
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const [ticketReply, setTicketReply] = useState('');
  const [replyingTicket, setReplyingTicket] = useState(false);

  useEffect(() => {
    if (livePredictions) {
      setPredictions(livePredictions);
    }
  }, [livePredictions]);

  async function refreshAll() {
    try {
      const [ov, pr, us, tx, lg, ofr, prm, pwd, stg, trn, tkt, ntf] = await Promise.all([
        apiRequest<AdminOverview>('/api/admin/overview', { token }),
        apiRequest<AdminPredictionsPayload>('/api/admin/predictions', { token }),
        apiRequest<{ users: AdminUserRow[] }>('/api/admin/users', { token }),
        apiRequest<{ transactions: TransactionItem[] }>('/api/admin/transactions', { token }),
        apiRequest<{ logs: AuditLogItem[] }>('/api/admin/audit-logs', { token }),
        apiRequest<{ offers: OfferItem[] }>('/api/admin/offers', { token }),
        apiRequest<{ promos: PromoCodeItem[] }>('/api/admin/promos', { token }),
        apiRequest<{ withdrawals: TransactionItem[] }>('/api/admin/withdrawals/pending', { token }),
        apiRequest<{ settings: PlatformSettings }>('/api/admin/settings', { token }),
        apiRequest<{ tournaments: TournamentItem[] }>('/api/tournaments', { token }),
        apiRequest<{ tickets: SupportTicketItem[] }>('/api/admin/support/tickets', { token }),
        apiRequest<{ notifications: AdminNotificationGroup[] }>('/api/admin/notifications', { token }),
      ]);
      setOverview(ov);
      setPredictions(pr);
      setUsers(us.users);
      setTransactions(tx.transactions);
      setAuditLogs(lg.logs);
      setOffers(ofr.offers);
      setPromos(prm.promos);
      setPendingWithdrawals(pwd.withdrawals);
      setSettings(stg.settings);
      setTournaments(trn.tournaments);
      setTickets(tkt.tickets);
      setAdminNotifications(ntf.notifications);
      if (tkt.tickets.length > 0) {
        setActiveTicketId((prev) => prev || tkt.tickets[0].id);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load admin telemetry.', 'error');
    }
  }

  useEffect(() => {
    refreshAll();
  }, [token]);

  async function handleToggleStatus(u: AdminUserRow) {
    const nextStatus = u.status === 'active' ? 'suspended' : 'active';
    try {
      await apiRequest(`/api/admin/users/${u.id}/status`, {
        method: 'PATCH',
        token,
        body: { status: nextStatus },
      });
      onNotify(`${u.fullName} is now ${nextStatus}.`, 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Status update failed.', 'error');
    }
  }

  async function handleToggleRole(u: AdminUserRow) {
    const nextRole = u.role === 'admin' ? 'player' : 'admin';
    try {
      await apiRequest(`/api/admin/users/${u.id}/role`, {
        method: 'PATCH',
        token,
        body: { role: nextRole },
      });
      onNotify(`${u.fullName} role updated to ${nextRole}.`, 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Role update failed.', 'error');
    }
  }

  async function handleAdjustWallet(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustTarget) return;
    setAdjusting(true);
    try {
      await apiRequest(`/api/admin/users/${adjustTarget.id}/adjust-balance`, {
        method: 'POST',
        token,
        body: {
          amount: Number(adjustAmount),
          direction: adjustDirection,
          note: adjustNote || `Admin ${adjustDirection}`,
        },
      });
      onNotify(
        `Wallet ${adjustDirection} of ${formatKes(Number(adjustAmount))} applied to ${adjustTarget.fullName}.`,
        'success'
      );
      setAdjustTarget(null);
      setAdjustNote('');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Wallet adjustment failed.', 'error');
    } finally {
      setAdjusting(false);
    }
  }

  async function handleCollectToAdmin(e: React.FormEvent) {
    e.preventDefault();
    if (!collectTarget) return;
    setCollecting(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        transferredAmount: number;
        targetBalance: number;
        adminBalance: number;
      }>(`/api/admin/users/${collectTarget.id}/transfer-to-admin`, {
        method: 'POST',
        token,
        body: {
          amount: Number(collectAmount),
          note: collectNote,
        },
      });
      onAdminBalanceChange?.(res.adminBalance);
      onNotify(
        `Transferred ${formatKes(res.transferredAmount)} from ${collectTarget.fullName} to your account.`,
        'success'
      );
      setCollectTarget(null);
      setCollectNote('');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Fund transfer failed.', 'error');
    } finally {
      setCollecting(false);
    }
  }

  async function handleOverrideRound(e: React.FormEvent) {
    e.preventDefault();
    if (overrideRoundNum === null) return;
    setOverriding(true);
    try {
      const res = await apiRequest<{ predictions: AdminPredictionsPayload }>('/api/admin/predictions/override', {
        method: 'POST',
        token,
        body: { roundNumber: overrideRoundNum, crashPoint: Number(overrideVal) },
      });
      setPredictions(res.predictions);
      setOverrideRoundNum(null);
      onNotify(`Round BK-${overrideRoundNum} crash target set to ${Number(overrideVal).toFixed(2)}x.`, 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Override failed.', 'error');
    } finally {
      setOverriding(false);
    }
  }

  async function handleRegenerateQueue() {
    try {
      const res = await apiRequest<{ predictions: AdminPredictionsPayload }>(
        '/api/admin/predictions/regenerate',
        { method: 'POST', token }
      );
      setPredictions(res.predictions);
      onNotify('Flight sequence refreshed.', 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to refresh flight sequence.', 'error');
    }
  }

  async function handleDropRain(e: React.FormEvent) {
    e.preventDefault();
    setDroppingRain(true);
    try {
      await apiRequest('/api/admin/rain', {
        method: 'POST',
        token,
        body: { amountPerUser: Number(rainAmount), slots: Number(rainSlots) },
      });
      setRainOpen(false);
      onNotify(`Dropped KES ${rainAmount} Rain (${rainSlots} spots) into live chat!`, 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not drop Rain bonus.', 'error');
    } finally {
      setDroppingRain(false);
    }
  }

  function handleOfferFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      onNotify('Please choose a PNG, JPG, or WEBP image.', 'error');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      onNotify('Image size must be under 3 MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setOfferImageData(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handlePublishOffer(e: React.FormEvent) {
    e.preventDefault();
    if (!offerImageData) {
      onNotify('Upload an offer picture first.', 'error');
      return;
    }
    setPublishingOffer(true);
    try {
      await apiRequest('/api/admin/offers', {
        method: 'POST',
        token,
        body: {
          title: offerTitle,
          message: offerMessage,
          ctaLabel: offerCta,
          imageData: offerImageData,
          announceInChat: offerAnnounceChat,
        },
      });
      setOfferTitle('');
      setOfferMessage('');
      setOfferImageData(null);
      onNotify('Offer published to players!', 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not publish offer.', 'error');
    } finally {
      setPublishingOffer(false);
    }
  }

  async function handleToggleOffer(offer: OfferItem) {
    try {
      await apiRequest(`/api/admin/offers/${offer.id}`, {
        method: 'PATCH',
        token,
        body: { active: offer.active ? 0 : 1 },
      });
      onNotify(offer.active ? 'Offer hidden from players.' : 'Offer is now live.', 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update offer.', 'error');
    }
  }

  async function handleDeleteOffer(offer: OfferItem) {
    try {
      await apiRequest(`/api/admin/offers/${offer.id}`, {
        method: 'DELETE',
        token,
      });
      onNotify('Offer deleted.', 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete offer.', 'error');
    }
  }

  async function handleCreatePromo(e: React.FormEvent) {
    e.preventDefault();
    setCreatingPromo(true);
    try {
      await apiRequest('/api/admin/promos', {
        method: 'POST',
        token,
        body: {
          code: promoCode,
          bonusAmount: Number(promoBonus),
          maxUses: Number(promoMaxUses),
          minDeposit: Number(promoMinDeposit || 0),
          announceInChat: promoAnnounceChat,
        },
      });
      setPromoCode('');
      onNotify(`Promo code ${promoCode.toUpperCase()} created!`, 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create promo code.', 'error');
    } finally {
      setCreatingPromo(false);
    }
  }

  async function handleTogglePromo(p: PromoCodeItem) {
    try {
      await apiRequest(`/api/admin/promos/${p.id}`, {
        method: 'PATCH',
        token,
        body: { active: p.active ? 0 : 1 },
      });
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update promo code.', 'error');
    }
  }

  async function handleDeletePromo(p: PromoCodeItem) {
    try {
      await apiRequest(`/api/admin/promos/${p.id}`, {
        method: 'DELETE',
        token,
      });
      onNotify('Promo code deleted.', 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete promo code.', 'error');
    }
  }

  async function handleResolveWithdrawal(txId: string, action: 'approve' | 'decline') {
    const manualReceipt = (withdrawalReceipts[txId] || '').trim().toUpperCase();
    if (action === 'approve' && !overview?.b2cConfigured && !/^[A-Z0-9]{8,14}$/.test(manualReceipt)) {
      onNotify('Enter the real M-Pesa confirmation receipt (8–14 characters) before approving.', 'error');
      return;
    }
    setResolvingTxId(txId);
    try {
      const res = await apiRequest<{ ok: boolean; action: string }>(`/api/admin/withdrawals/${txId}/resolve`, {
        method: 'POST',
        token,
        body: { action, mpesaReceipt: manualReceipt || undefined },
      });
      setWithdrawalReceipts((prev) => {
        const next = { ...prev };
        delete next[txId];
        return next;
      });
      onNotify(
        action === 'approve'
          ? res.action === 'b2c_dispatched'
            ? 'Withdrawal dispatched to M-Pesa for payout.'
            : 'Withdrawal marked paid with M-Pesa receipt.'
          : 'Withdrawal declined and refunded to user.',
        'success'
      );
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not process withdrawal.', 'error');
    } finally {
      setResolvingTxId(null);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await apiRequest<{ settings: PlatformSettings }>('/api/admin/settings', {
        method: 'PATCH',
        token,
        body: settings,
      });
      setSettings(res.settings);
      onNotify('Bonus & payout rules saved.', 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save rules.', 'error');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleBulkBroadcast(e: React.FormEvent) {
    e.preventDefault();
    setSendingBulk(true);
    try {
      const res = await apiRequest<{ ok: boolean; sentCount: number }>('/api/admin/notifications/broadcast', {
        method: 'POST',
        token,
        body: {
          title: bulkTitle,
          message: bulkMessage,
          audience: bulkAudience,
          postToChat: bulkPostChat,
        },
      });
      setBulkTitle('');
      setBulkMessage('');
      onNotify(`Alert sent to ${res.sentCount} players!`, 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not send broadcast.', 'error');
    } finally {
      setSendingBulk(false);
    }
  }

  async function handleDeleteAdminNotification(item: AdminNotificationGroup) {
    try {
      await apiRequest(`/api/admin/notifications/${item.sampleId}`, {
        method: 'DELETE',
        token,
      });
      onNotify(`Deleted notification "${item.title}".`, 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete notification.', 'error');
    }
  }

  async function handleClearAllNotifications() {
    try {
      await apiRequest('/api/admin/notifications', {
        method: 'DELETE',
        token,
      });
      onNotify('All player notifications cleared.', 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not clear notifications.', 'error');
    }
  }

  async function handleCreateTournament(e: React.FormEvent) {
    e.preventDefault();
    setCreatingTourn(true);
    try {
      await apiRequest('/api/admin/tournaments', {
        method: 'POST',
        token,
        body: {
          title: newTournTitle,
          cadence: newTournCadence,
          prizePool: Number(newTournPrize),
          durationDays: Number(newTournDays),
        },
      });
      setNewTournTitle('');
      onNotify('Tournament launched!', 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create tournament.', 'error');
    } finally {
      setCreatingTourn(false);
    }
  }

  async function handleSettleTournament(id: string) {
    try {
      const res = await apiRequest<{ ok: boolean; realWinnersPaid: number }>(
        `/api/admin/tournaments/${id}/award`,
        { method: 'POST', token }
      );
      onNotify(`Tournament settled (${res.realWinnersPaid} player winner(s) credited).`, 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not settle tournament.', 'error');
    }
  }

  async function handleAdminTicketReply(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTicketId || !ticketReply.trim()) return;
    setReplyingTicket(true);
    try {
      await apiRequest(`/api/admin/support/tickets/${activeTicketId}/reply`, {
        method: 'POST',
        token,
        body: { message: ticketReply.trim() },
      });
      setTicketReply('');
      onNotify('Reply sent to player.', 'success');
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not send reply.', 'error');
    } finally {
      setReplyingTicket(false);
    }
  }

  async function handleAdminTicketStatus(id: string, nextStatus: 'OPEN' | 'RESOLVED') {
    try {
      await apiRequest(`/api/admin/support/tickets/${id}/status`, {
        method: 'PATCH',
        token,
        body: { status: nextStatus },
      });
      refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update ticket.', 'error');
    }
  }

  const openTicketCount = tickets.filter((t) => t.status === 'OPEN').length;

  const filteredUsers = users.filter((u) => {
    if (userFilter === 'active' && u.status !== 'active') return false;
    if (userFilter === 'suspended' && u.status !== 'suspended') return false;
    if (userFilter === 'admin' && u.role !== 'admin') return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      u.fullName.toLowerCase().includes(q) ||
      u.phone.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q)
    );
  });

  const activeForecast = predictions?.upcomingQueue[0] || predictions?.currentRound;
  const currentRoundPrediction = predictions?.currentRound;

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Sidebar Navigation */}
        <aside className="rounded-xl border border-white/[0.08] bg-[#111622] p-4 lg:col-span-3 h-fit">
          <div className="border-b border-white/[0.06] pb-3">
            <div className="text-xs font-medium text-amber-400">BETKENYA Operations</div>
            <h1 className="font-display text-lg font-bold text-white">Admin Console</h1>
          </div>

          <nav className="mt-3 space-y-1">
            {[
              { id: 'predictions' as const, label: 'Flight Prediction System', icon: Radar, count: 0 },
              { id: 'offers' as const, label: 'Offers, Promos & Messaging', icon: Megaphone, count: 0 },
              { id: 'tournaments' as const, label: 'Tournaments', icon: Trophy, count: 0 },
              { id: 'users' as const, label: 'User Accounts', icon: Users, count: 0 },
              {
                id: 'ledger' as const,
                label: 'M-Pesa & Payout Queue',
                icon: DollarSign,
                count: pendingWithdrawals.length,
              },
              { id: 'support' as const, label: 'Support Tickets', icon: LifeBuoy, count: openTicketCount },
              { id: 'audit' as const, label: 'Audit Trail', icon: FileText, count: 0 },
            ].map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                      : 'text-slate-400 hover:bg-white/[0.04] hover:text-white border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.count > 0 && (
                    <span className="font-mono text-[11px] font-bold text-amber-400 tabular-nums shrink-0">
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {overview && (
            <div className="mt-5 border-t border-white/[0.06] pt-4 space-y-2.5 text-xs tabular-nums">
              <div className="flex justify-between">
                <span className="text-slate-400">Registered Players</span>
                <span className="font-mono font-semibold text-white">{overview.totalUsers}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">House GGR</span>
                <span
                  className={`font-mono font-semibold ${
                    overview.ggr >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {formatKes(overview.ggr)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">M-Pesa Deposits</span>
                <span className={`font-medium ${overview.darajaConfigured ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {overview.darajaConfigured
                    ? overview.mpesaEnvMode === 'production'
                      ? 'Live Ready'
                      : 'Test Mode'
                    : 'Keys Needed'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">M-Pesa Payouts</span>
                <span className={`font-medium ${overview.b2cConfigured ? 'text-emerald-400' : 'text-slate-300'}`}>
                  {overview.b2cConfigured ? 'Auto B2C' : 'Manual Review'}
                </span>
              </div>
            </div>
          )}
        </aside>

        {/* Main Admin Content Viewport */}
        <main className="space-y-6 lg:col-span-9">
          {/* Top KPI Bar */}
          {overview && (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 tabular-nums">
              <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-4">
                <div className="text-xs text-slate-400">M-Pesa Deposits</div>
                <div className="mt-1 font-mono text-lg font-bold text-emerald-400">
                  {formatKes(overview.totalDeposits)}
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-4">
                <div className="text-xs text-slate-400">M-Pesa Payouts</div>
                <div className="mt-1 font-mono text-lg font-bold text-rose-400">
                  {formatKes(overview.totalWithdrawals)}
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-4">
                <div className="text-xs text-slate-400">Total Wagered</div>
                <div className="mt-1 font-mono text-lg font-bold text-white">
                  {formatKes(overview.totalStaked)}
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-4">
                <div className="text-xs text-slate-400">User Balances</div>
                <div className="mt-1 font-mono text-lg font-bold text-amber-400">
                  {formatKes(overview.totalUserBalances)}
                </div>
              </div>
            </div>
          )}

          {/* SECTION 1: STYLISH FLIGHT PREDICTION SYSTEM */}
          {section === 'predictions' && predictions && currentRoundPrediction && activeForecast && (
            <div className="space-y-6">
              <div className="flex flex-col justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#111622] p-6 sm:flex-row sm:items-center">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                    <Radar className="h-4 w-4" />
                    <span>Aviator Flight Prediction System</span>
                  </div>
                  <h2 className="mt-1 font-display text-2xl font-bold text-white">
                    Next-Round Trajectory Oracle
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Real-time altitude telemetry predicting exact upcoming plane departure multipliers.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setRainOpen(true)}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <CloudRain className="h-3.5 w-3.5" />
                    <span>Drop Rain Bonus</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRegenerateQueue}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#161D2C] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1E273B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Regenerate Queue</span>
                  </button>
                </div>
              </div>

              {/* Dual Oracle Cards: Current Live Round + Next Queued Round */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {/* Active Round Telemetry */}
                <div className="rounded-xl border border-rose-500/25 bg-gradient-to-br from-[#161C2B] to-[#0E131D] p-6">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-semibold text-slate-300">
                      Live Round · {currentRoundPrediction.roundCode} ({game.phase})
                    </span>
                    <span className="font-mono text-emerald-400 tabular-nums">
                      {currentRoundPrediction.confidenceScore}% Lock
                    </span>
                  </div>

                  <div className="mt-4 flex items-baseline justify-between">
                    <div>
                      <div className="text-xs text-slate-400">Predicted Crash Altitude</div>
                      <div className="mt-1 font-mono text-5xl font-bold text-white tabular-nums">
                        {currentRoundPrediction.predictedCrashPoint.toFixed(2)}x
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs text-slate-400">Safe Exit Target</div>
                      <div className="mt-1 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
                        {currentRoundPrediction.safeExitTarget.toFixed(2)}x
                      </div>
                    </div>
                  </div>

                  {/* Stylized Trajectory SVG Curve */}
                  <div className="mt-5 rounded-lg border border-white/[0.06] bg-[#090C12] p-3">
                    <svg viewBox="0 0 320 90" className="h-24 w-full overflow-visible">
                      <defs>
                        <linearGradient id="oracleFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.35" />
                          <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.0" />
                        </linearGradient>
                      </defs>
                      <line x1="0" y1="78" x2="320" y2="78" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
                      <line x1="0" y1="44" x2="320" y2="44" stroke="rgba(255,255,255,0.05)" strokeDasharray="4 4" />
                      <path
                        d={`M 8 78 Q 165 72, 285 ${Math.max(12, 74 - Math.min(62, Math.log(currentRoundPrediction.predictedCrashPoint) * 20))} L 285 78 Z`}
                        fill="url(#oracleFill)"
                      />
                      <path
                        d={`M 8 78 Q 165 72, 285 ${Math.max(12, 74 - Math.min(62, Math.log(currentRoundPrediction.predictedCrashPoint) * 20))}`}
                        fill="none"
                        stroke="#F59E0B"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                      />
                      <circle
                        cx="285"
                        cy={Math.max(12, 74 - Math.min(62, Math.log(currentRoundPrediction.predictedCrashPoint) * 20))}
                        r="4.5"
                        fill="#F43F5E"
                        stroke="#FFFFFF"
                        strokeWidth="1.5"
                      />
                    </svg>
                    <div className="mt-1 flex items-center justify-between text-[11px]">
                      <span className={formatZoneLabel(currentRoundPrediction.zone).colorClass}>
                        {formatZoneLabel(currentRoundPrediction.zone).label}
                      </span>
                      <span className="font-mono text-slate-500">
                        Live: {game.multiplier.toFixed(2)}x
                      </span>
                    </div>
                  </div>
                </div>

                {/* Next Up Forecast & Probability Bands */}
                <div className="rounded-xl border border-amber-500/25 bg-gradient-to-br from-[#161C2B] to-[#0E131D] p-6">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-semibold text-amber-300">
                      Next Flight Forecast · {activeForecast.roundCode}
                    </span>
                    <span className="font-mono text-slate-400 tabular-nums">
                      Volatility {predictions.recentVolatility}/100
                    </span>
                  </div>

                  <div className="mt-4 flex items-baseline justify-between">
                    <div>
                      <div className="text-xs text-slate-400">Next Predicted Odd</div>
                      <div className="mt-1 font-mono text-5xl font-bold text-amber-400 tabular-nums">
                        {activeForecast.predictedCrashPoint.toFixed(2)}x
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setOverrideRoundNum(activeForecast.roundNumber);
                        setOverrideVal(activeForecast.predictedCrashPoint.toFixed(2));
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                    >
                      <Sliders className="h-3.5 w-3.5" />
                      <span>Tune Odd</span>
                    </button>
                  </div>

                  {/* Probability Bands */}
                  <div className="mt-6 space-y-3 text-xs tabular-nums">
                    <div>
                      <div className="flex justify-between text-slate-300 mb-1">
                        <span>Early Zone (&lt; 2.00x)</span>
                        <span className="font-mono">{activeForecast.probabilityBands.below2x}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-rose-500"
                          style={{ width: `${activeForecast.probabilityBands.below2x}%` }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-slate-300 mb-1">
                        <span>Mid Climb (2.00x – 5.00x)</span>
                        <span className="font-mono">{activeForecast.probabilityBands.between2xAnd5x}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-sky-500"
                          style={{ width: `${activeForecast.probabilityBands.between2xAnd5x}%` }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-slate-300 mb-1">
                        <span>High Altitude (&gt; 5.00x)</span>
                        <span className="font-mono">{activeForecast.probabilityBands.above5x}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-emerald-500"
                          style={{ width: `${activeForecast.probabilityBands.above5x}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Upcoming 5-Round Flight Queue Table */}
              <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#111622]">
                <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <Activity className="h-4 w-4 text-amber-400" />
                    <span>Queued Flight Sequence</span>
                  </div>
                  <span className="text-xs text-slate-400">Next 5 upcoming flights</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/[0.06] bg-[#0B0F17] text-slate-400">
                      <tr>
                        <th className="px-4 py-3 font-medium">Round</th>
                        <th className="px-4 py-3 font-medium">Zone</th>
                        <th className="px-4 py-3 font-medium text-right">Predicted Crash</th>
                        <th className="px-4 py-3 font-medium text-right">Safe Cashout</th>
                        <th className="px-4 py-3 font-medium">Seed Hash</th>
                        <th className="px-4 py-3 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04] tabular-nums">
                      {predictions.upcomingQueue.map((q) => {
                        const zoneInfo = formatZoneLabel(q.zone);
                        return (
                          <tr key={q.roundNumber} className="hover:bg-white/[0.02]">
                            <td className="px-4 py-3 font-mono font-semibold text-white">
                              {q.roundCode}
                              {q.overridden && (
                                <span className="ml-2 text-[11px] text-amber-400">Tuned</span>
                              )}
                            </td>
                            <td className={`px-4 py-3 font-medium ${zoneInfo.colorClass}`}>
                              {zoneInfo.label}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-sm font-bold text-white">
                              {q.predictedCrashPoint.toFixed(2)}x
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-emerald-400">
                              {q.safeExitTarget.toFixed(2)}x
                            </td>
                            <td className="px-4 py-3 font-mono text-slate-500">
                              {q.seedHash.slice(0, 16)}...
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  setOverrideRoundNum(q.roundNumber);
                                  setOverrideVal(q.predictedCrashPoint.toFixed(2));
                                }}
                                className="rounded border border-white/10 px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                              >
                                Adjust
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 1B: OFFERS & PROMOTIONS UPLOAD */}
          {section === 'offers' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-6">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                  <Megaphone className="h-4 w-4" />
                  <span>Promotional Offers</span>
                </div>
                <h2 className="mt-1 font-display text-2xl font-bold text-white">
                  Publish Player Offer
                </h2>

                <form onSubmit={handlePublishOffer} className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-12">
                  {/* Image Upload Dropzone */}
                  <div className="md:col-span-5">
                    <label className="block text-xs font-medium text-slate-300 mb-2">
                      Offer Image
                    </label>
                    {offerImageData ? (
                      <div className="relative overflow-hidden rounded-xl border border-white/15 bg-[#0B0F17] aspect-[16/10]">
                        <img
                          src={offerImageData}
                          alt="Offer preview"
                          className="h-full w-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => setOfferImageData(null)}
                          className="absolute right-2 top-2 rounded-lg bg-black/75 p-1.5 text-white hover:bg-rose-600 transition-colors cursor-pointer"
                          aria-label="Remove image"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <label className="flex aspect-[16/10] cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-white/20 bg-[#0B0F17] p-4 text-center hover:border-amber-400/60 transition-colors">
                        <ImagePlus className="h-8 w-8 text-amber-400/80 mb-2" />
                        <span className="text-xs font-semibold text-white">Click to upload picture</span>
                        <span className="mt-1 text-[11px] text-slate-500">PNG, JPG or WEBP (max 3 MB)</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleOfferFileChange}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>

                  {/* Title, Message, Button Label */}
                  <div className="space-y-4 md:col-span-7">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Offer Title
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={80}
                        value={offerTitle}
                        onChange={(e) => setOfferTitle(e.target.value)}
                        placeholder="e.g., Weekend Deposit Boost!"
                        className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Message
                      </label>
                      <textarea
                        required
                        minLength={2}
                        maxLength={300}
                        rows={3}
                        value={offerMessage}
                        onChange={(e) => setOfferMessage(e.target.value)}
                        placeholder="Write what you want players to see..."
                        className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none resize-none"
                      />
                    </div>

                    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                      <div className="flex-1">
                        <label className="block text-xs font-medium text-slate-300 mb-1.5">
                          Button Label (optional)
                        </label>
                        <input
                          type="text"
                          maxLength={32}
                          value={offerCta}
                          onChange={(e) => setOfferCta(e.target.value)}
                          placeholder="Deposit Now"
                          className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={publishingOffer}
                        className="rounded-lg bg-amber-500 px-5 py-2.5 text-xs font-bold text-[#1C1400] hover:bg-amber-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {publishingOffer ? 'Publishing...' : 'Publish Offer'}
                      </button>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={offerAnnounceChat}
                        onChange={(e) => setOfferAnnounceChat(e.target.checked)}
                        className="h-3.5 w-3.5 accent-amber-500 rounded cursor-pointer"
                      />
                      <span>Announce offer in Live Chat</span>
                    </label>
                  </div>
                </form>
              </div>

              {/* Active & Saved Offers List */}
              <div className="rounded-xl border border-white/[0.08] bg-[#111622] overflow-hidden">
                <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
                  <h3 className="text-sm font-semibold text-white">Published Offers</h3>
                  <span className="text-xs text-slate-400 tabular-nums">{offers.length} total</span>
                </div>

                {offers.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">
                    No promotional offers created yet.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.05]">
                    {offers.map((ofr) => (
                      <div key={ofr.id} className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-4 min-w-0">
                          <img
                            src={ofr.imageUrl}
                            alt={ofr.title}
                            referrerPolicy="no-referrer"
                            className="h-16 w-24 rounded-lg object-cover border border-white/10 shrink-0 bg-[#0B0F17]"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-sm text-white truncate">{ofr.title}</span>
                              <span
                                className={`text-[11px] font-semibold ${
                                  ofr.active ? 'text-emerald-400' : 'text-slate-500'
                                }`}
                              >
                                {ofr.active ? 'Live' : 'Hidden'}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-slate-400 line-clamp-2">{ofr.message}</p>
                            <div className="mt-1 text-[11px] font-mono text-slate-500">
                              {formatDateTime(ofr.createdAt)}
                              {ofr.ctaLabel ? ` · CTA: ${ofr.ctaLabel}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleOffer(ofr)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
                          >
                            {ofr.active ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            <span>{ofr.active ? 'Hide' : 'Show'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteOffer(ofr)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Promo Codes Manager */}
              <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-6">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                  <Gift className="h-4 w-4" />
                  <span>Promo Codes</span>
                </div>
                <h3 className="mt-1 font-display text-xl font-bold text-white">
                  Create Promo Code
                </h3>

                <form onSubmit={handleCreatePromo} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Code</label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={20}
                      value={promoCode}
                      onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                      placeholder="KENYA250"
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs uppercase text-white focus:border-emerald-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Bonus (KES)</label>
                    <input
                      type="number"
                      required
                      min="10"
                      max="50000"
                      value={promoBonus}
                      onChange={(e) => setPromoBonus(e.target.value)}
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-emerald-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Max Uses</label>
                    <input
                      type="number"
                      required
                      min="1"
                      max="10000"
                      value={promoMaxUses}
                      onChange={(e) => setPromoMaxUses(e.target.value)}
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-emerald-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Min Deposit (KES)</label>
                    <input
                      type="number"
                      min="0"
                      max="100000"
                      value={promoMinDeposit}
                      onChange={(e) => setPromoMinDeposit(e.target.value)}
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-emerald-400 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={creatingPromo}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {creatingPromo ? 'Creating...' : 'Create Code'}
                  </button>
                </form>

                <label className="mt-3 flex items-center gap-2 text-xs text-slate-300 cursor-pointer w-fit">
                  <input
                    type="checkbox"
                    checked={promoAnnounceChat}
                    onChange={(e) => setPromoAnnounceChat(e.target.checked)}
                    className="h-3.5 w-3.5 accent-emerald-500 rounded cursor-pointer"
                  />
                  <span>Announce promo code in Live Chat</span>
                </label>

                {promos.length > 0 && (
                  <div className="mt-5 overflow-x-auto rounded-lg border border-white/[0.06]">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-white/[0.06] bg-[#0B0F17] text-slate-400">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">Code</th>
                          <th className="px-4 py-2.5 font-medium text-right">Bonus</th>
                          <th className="px-4 py-2.5 font-medium text-right">Uses</th>
                          <th className="px-4 py-2.5 font-medium text-right">Min Dep</th>
                          <th className="px-4 py-2.5 font-medium">Status</th>
                          <th className="px-4 py-2.5 font-medium text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.04] tabular-nums">
                        {promos.map((p) => (
                          <tr key={p.id} className="hover:bg-white/[0.02]">
                            <td className="px-4 py-2.5 font-mono font-bold text-white">{p.code}</td>
                            <td className="px-4 py-2.5 text-right font-mono text-emerald-400">
                              {formatKes(p.bonusAmount)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono text-slate-300">
                              {p.usesCount}/{p.maxUses}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono text-slate-400">
                              {p.minDeposit > 0 ? formatKes(p.minDeposit) : 'None'}
                            </td>
                            <td className="px-4 py-2.5">
                              <span className={p.active ? 'text-emerald-400' : 'text-slate-500'}>
                                {p.active ? 'Active' : 'Disabled'}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-right space-x-2">
                              <button
                                type="button"
                                onClick={() => handleTogglePromo(p)}
                                className="rounded border border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10 cursor-pointer"
                              >
                                {p.active ? 'Disable' : 'Enable'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeletePromo(p)}
                                className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                              >
                                Delete
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Bulk Player Messaging */}
              <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-6">
                <div className="flex items-center gap-2 text-xs font-semibold text-sky-400">
                  <Send className="h-4 w-4" />
                  <span>Bulk Player Messaging</span>
                </div>
                <h3 className="mt-1 font-display text-xl font-bold text-white">
                  Send Alert to Players
                </h3>

                <form onSubmit={handleBulkBroadcast} className="mt-4 space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">Title</label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={80}
                        value={bulkTitle}
                        onChange={(e) => setBulkTitle(e.target.value)}
                        placeholder="e.g., Weekend Rain Schedule"
                        className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">Audience</label>
                      <select
                        value={bulkAudience}
                        onChange={(e) => setBulkAudience(e.target.value as 'all' | 'depositors')}
                        className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                      >
                        <option value="all">All Active Players</option>
                        <option value="depositors">Depositors Only</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Message</label>
                    <textarea
                      required
                      minLength={2}
                      maxLength={300}
                      rows={2}
                      value={bulkMessage}
                      onChange={(e) => setBulkMessage(e.target.value)}
                      placeholder="Write an update or bonus alert..."
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2 text-xs text-white focus:border-sky-400 focus:outline-none resize-none"
                    />
                  </div>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bulkPostChat}
                        onChange={(e) => setBulkPostChat(e.target.checked)}
                        className="h-3.5 w-3.5 accent-sky-500 rounded cursor-pointer"
                      />
                      <span>Also post in Live Chat</span>
                    </label>
                    <button
                      type="submit"
                      disabled={sendingBulk}
                      className="rounded-lg bg-sky-600 px-5 py-2 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
                    >
                      {sendingBulk ? 'Sending...' : 'Send Broadcast'}
                    </button>
                  </div>
                </form>

                {/* Sent Notifications History with Delete */}
                <div className="mt-6 border-t border-white/[0.06] pt-5">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <Bell className="h-4 w-4 text-sky-400" />
                      <span>Sent Notifications ({adminNotifications.length})</span>
                    </div>
                    {adminNotifications.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearAllNotifications}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Clear All</span>
                      </button>
                    )}
                  </div>

                  {adminNotifications.length === 0 ? (
                    <div className="rounded-lg border border-white/[0.06] bg-[#0B0F17] px-4 py-6 text-center text-xs text-slate-500">
                      No active player notifications. Broadcasts and system alerts will appear here.
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.05] rounded-lg border border-white/[0.06] bg-[#0B0F17]">
                      {adminNotifications.map((ntf) => (
                        <div
                          key={ntf.sampleId}
                          className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-white truncate">{ntf.title}</div>
                            <div className="mt-0.5 text-slate-300 line-clamp-2">{ntf.message}</div>
                            <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                              To: {ntf.recipientPreview} · {ntf.readCount}/{ntf.recipientCount} read · {formatDateTime(ntf.createdAt)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteAdminNotification(ntf)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Custom Deposit Bonus & Referral Rules */}
              <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-6">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                  <Sliders className="h-4 w-4" />
                  <span>Bonus & Payout Rules</span>
                </div>
                <h3 className="mt-1 font-display text-xl font-bold text-white">
                  Deposit Match, Referrals & Withdrawal Threshold
                </h3>

                <form onSubmit={handleSaveSettings} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      1st Deposit Bonus (%)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="300"
                      value={settings.firstDepositBonusPct}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, firstDepositBonusPct: Number(e.target.value) }))
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Max 1st Deposit Bonus (KES)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="100000"
                      value={settings.firstDepositBonusCap}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, firstDepositBonusCap: Number(e.target.value) }))
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Min 1st Deposit for Bonus (KES)
                    </label>
                    <input
                      type="number"
                      min="100"
                      max="50000"
                      value={settings.firstDepositMin}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, firstDepositMin: Number(e.target.value) }))
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Referral Deposit Bonus (KES)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="5000"
                      value={settings.referralDepositBonus}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, referralDepositBonus: Number(e.target.value) }))
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Referral Bet Commission (%)
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="10"
                      value={settings.referralBetCommissionPct}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, referralBetCommissionPct: Number(e.target.value) }))
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Auto-Payout Limit (KES)
                    </label>
                    <input
                      type="number"
                      min="100"
                      max="150000"
                      value={settings.withdrawAutoLimit}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, withdrawAutoLimit: Number(e.target.value) }))
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2 lg:col-span-3 flex justify-end">
                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="rounded-lg bg-amber-500 px-5 py-2.5 text-xs font-bold text-[#1C1400] hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
                    >
                      {savingSettings ? 'Saving...' : 'Save Rules'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* SECTION 1C: TOURNAMENTS MANAGER */}
          {section === 'tournaments' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-6">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                  <Trophy className="h-4 w-4" />
                  <span>Aviator Races</span>
                </div>
                <h2 className="mt-1 font-display text-2xl font-bold text-white">
                  Launch New Tournament
                </h2>

                <form onSubmit={handleCreateTournament} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5 items-end">
                  <div className="lg:col-span-2">
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Title</label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={80}
                      value={newTournTitle}
                      onChange={(e) => setNewTournTitle(e.target.value)}
                      placeholder="e.g., Jamhuri Weekend Dash"
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Cadence</label>
                    <select
                      value={newTournCadence}
                      onChange={(e) => setNewTournCadence(e.target.value as 'Weekly' | 'Daily')}
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                    >
                      <option value="Weekly">Weekly</option>
                      <option value="Daily">Daily</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Prize Pool (KES)</label>
                    <input
                      type="number"
                      required
                      min="500"
                      max="1000000"
                      value={newTournPrize}
                      onChange={(e) => setNewTournPrize(e.target.value)}
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div className="flex gap-2 items-end">
                    <div className="w-20">
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">Days</label>
                      <input
                        type="number"
                        required
                        min="1"
                        max="30"
                        value={newTournDays}
                        onChange={(e) => setNewTournDays(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white focus:border-amber-400 focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={creatingTourn}
                      className="flex-1 rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-[#1C1400] hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
                    >
                      {creatingTourn ? '...' : 'Launch'}
                    </button>
                  </div>
                </form>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#111622] overflow-hidden">
                <div className="border-b border-white/[0.06] px-5 py-4 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">Active & Past Tournaments</h3>
                  <span className="text-xs text-slate-400 tabular-nums">{tournaments.length} total</span>
                </div>
                <div className="divide-y divide-white/[0.05]">
                  {tournaments.map((tr) => (
                    <div key={tr.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between text-xs">
                      <div>
                        <div className="font-semibold text-sm text-white">{tr.title}</div>
                        <div className="mt-0.5 text-slate-400 tabular-nums">
                          {tr.cadence} · Pool {formatKes(tr.prizePool)} · Ends {formatDateTime(tr.endsAt)}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className={tr.status === 'ACTIVE' ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
                          {tr.status === 'ACTIVE' ? 'Live' : 'Completed'}
                        </span>
                        {tr.status === 'ACTIVE' && (
                          <button
                            type="button"
                            onClick={() => handleSettleTournament(tr.id)}
                            className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
                          >
                            Settle & Pay Prizes
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* SECTION 2: USER ACCOUNTS MANAGEMENT */}
          {section === 'users' && (
            <div className="space-y-4">
              <div className="flex flex-col justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#111622] p-4 sm:flex-row sm:items-center">
                <div className="relative flex-1 max-w-sm">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search name, phone, or email..."
                    className="w-full rounded-lg border border-white/10 bg-[#0B0F17] py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-1 rounded-lg bg-[#0B0F17] p-1 border border-white/[0.06]">
                  {(['all', 'active', 'suspended', 'admin'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setUserFilter(f)}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold capitalize transition-colors cursor-pointer ${
                        userFilter === f ? 'bg-amber-500 text-[#1C1400]' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#111622]">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/[0.06] bg-[#0B0F17] text-slate-400">
                      <tr>
                        <th className="px-4 py-3 font-medium">Player</th>
                        <th className="px-4 py-3 font-medium">Phone</th>
                        <th className="px-4 py-3 font-medium text-right">Balance</th>
                        <th className="px-4 py-3 font-medium text-right">Wagered</th>
                        <th className="px-4 py-3 font-medium">Role / Status</th>
                        <th className="px-4 py-3 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04] tabular-nums">
                      {filteredUsers.map((u) => {
                        const isSelf = u.id === currentUser.id;
                        return (
                          <tr key={u.id} className="hover:bg-white/[0.02]">
                            <td className="px-4 py-3">
                              <div className="font-semibold text-white">{u.fullName}</div>
                              <div className="text-[11px] text-slate-400">{u.email}</div>
                            </td>
                            <td className="px-4 py-3 font-mono text-slate-300">{u.phone}</td>
                            <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-400">
                              {formatKes(u.balance)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-slate-300">
                              {formatKes(u.totalStaked)}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-1.5 text-xs">
                                <span className={u.role === 'admin' ? 'text-amber-400 font-semibold' : 'text-slate-300'}>
                                  {u.role === 'admin' ? 'Admin' : 'Player'}
                                </span>
                                <span className="text-slate-600">·</span>
                                <span className={u.status === 'active' ? 'text-emerald-400' : 'text-rose-400'}>
                                  {u.status === 'active' ? 'Active' : 'Suspended'}
                                </span>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAdjustTarget(u);
                                    setAdjustDirection('credit');
                                    setAdjustAmount('1000');
                                  }}
                                  className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                                >
                                  Wallet
                                </button>
                                {!isSelf && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setCollectTarget(u);
                                        setCollectAmount(u.balance > 0 ? u.balance.toFixed(2) : '');
                                        setCollectNote('');
                                      }}
                                      className="inline-flex items-center gap-1 rounded border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/20 whitespace-nowrap cursor-pointer"
                                      title="Transfer funds from this account to your admin account"
                                    >
                                      <ArrowRightLeft className="h-3 w-3" />
                                      <span>Take Funds</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleToggleStatus(u)}
                                      className="rounded border border-white/10 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/10 cursor-pointer"
                                    >
                                      {u.status === 'active' ? 'Suspend' : 'Activate'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleToggleRole(u)}
                                      className="rounded border border-white/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-white/10 cursor-pointer"
                                    >
                                      {u.role === 'admin' ? 'Demote' : 'Make Admin'}
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 3: M-PESA & PAYOUT QUEUE */}
          {section === 'ledger' && (
            <div className="space-y-6">
              {/* Pending Withdrawal Approval Queue */}
              <div className="overflow-hidden rounded-xl border border-amber-500/25 bg-[#111622]">
                <div className="flex flex-col justify-between gap-2 border-b border-white/[0.06] px-5 py-4 sm:flex-row sm:items-center">
                  <div>
                    <h2 className="text-sm font-semibold text-white">
                      Pending Withdrawal Approval Queue
                    </h2>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Withdrawals above {formatKes(settings.withdrawAutoLimit)} require admin sign-off before payout.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-amber-400 tabular-nums">
                    {pendingWithdrawals.length} awaiting review
                  </span>
                </div>

                {pendingWithdrawals.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    No withdrawals awaiting manual review.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.05]">
                    {pendingWithdrawals.map((wd) => (
                      <div
                        key={wd.id}
                        className="flex flex-col gap-3 px-5 py-3.5 lg:flex-row lg:items-center lg:justify-between text-xs tabular-nums"
                      >
                        <div>
                          <div className="font-semibold text-white">
                            {wd.userName || wd.user_id}{' '}
                            <span className="font-mono text-slate-400 font-normal">({wd.phone})</span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400">
                            Requested {formatKes(wd.amount)} · {formatDateTime(wd.created_at)}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <input
                            type="text"
                            maxLength={14}
                            value={withdrawalReceipts[wd.id] || ''}
                            onChange={(e) =>
                              setWithdrawalReceipts((prev) => ({
                                ...prev,
                                [wd.id]: e.target.value.toUpperCase(),
                              }))
                            }
                            placeholder={overview?.b2cConfigured ? 'Receipt (optional for B2C)' : 'Real M-Pesa Receipt Code'}
                            className="w-44 rounded-lg border border-white/15 bg-[#0B0F17] px-2.5 py-1.5 font-mono text-xs uppercase text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={resolvingTxId === wd.id}
                            onClick={() => handleResolveWithdrawal(wd.id, 'approve')}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>
                              {overview?.b2cConfigured && !(withdrawalReceipts[wd.id] || '').trim()
                                ? 'Send B2C'
                                : 'Confirm Paid'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={resolvingTxId === wd.id}
                            onClick={() => handleResolveWithdrawal(wd.id, 'decline')}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>Decline & Refund</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Platform M-Pesa & Wallet Ledger */}
              <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#111622]">
                <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
                  <h2 className="text-sm font-semibold text-white">Platform M-Pesa & Wallet Ledger</h2>
                  <span className="text-xs text-slate-400 tabular-nums">{transactions.length} entries</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/[0.06] bg-[#0B0F17] text-slate-400">
                      <tr>
                        <th className="px-4 py-3 font-medium">User</th>
                        <th className="px-4 py-3 font-medium">Type</th>
                        <th className="px-4 py-3 font-medium">Receipt</th>
                        <th className="px-4 py-3 font-medium text-right">Amount</th>
                        <th className="px-4 py-3 font-medium">Status</th>
                        <th className="px-4 py-3 font-medium text-right">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04] tabular-nums">
                      {transactions.map((tx) => (
                        <tr key={tx.id} className="hover:bg-white/[0.02]">
                          <td className="px-4 py-3">
                            <div className="font-medium text-white">{tx.userName || tx.user_id}</div>
                            <div className="text-[11px] text-slate-500">{tx.phone || tx.userEmail}</div>
                          </td>
                          <td className="px-4 py-3 text-slate-300">{tx.type}</td>
                          <td className="px-4 py-3 font-mono text-slate-400">
                            {tx.mpesa_receipt || tx.checkout_request_id?.slice(-8) || '—'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold text-white">
                            {formatKes(tx.amount)}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={
                                tx.status === 'COMPLETED'
                                  ? 'text-emerald-400'
                                  : tx.status === 'PENDING' || tx.status === 'PENDING_APPROVAL'
                                    ? 'text-amber-400'
                                    : 'text-rose-400'
                              }
                            >
                              {tx.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-slate-500">
                            {formatDateTime(tx.created_at)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 3B: SUPPORT TICKETS DESK */}
          {section === 'support' && (() => {
            const visibleTickets = tickets.filter((t) =>
              ticketFilter === 'ALL' ? true : t.status === ticketFilter
            );
            const selectedTicket =
              visibleTickets.find((t) => t.id === activeTicketId) || visibleTickets[0] || null;

            return (
              <div className="rounded-xl border border-white/[0.08] bg-[#111622] overflow-hidden min-h-[520px] flex flex-col">
                <div className="flex flex-col justify-between gap-3 border-b border-white/[0.06] px-5 py-4 sm:flex-row sm:items-center">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <LifeBuoy className="h-4 w-4 text-amber-400" />
                    <span>Player Support Desk</span>
                  </div>
                  <div className="flex items-center gap-1 rounded-lg bg-[#0B0F17] p-1 border border-white/[0.06]">
                    {(['ALL', 'OPEN', 'REPLIED', 'RESOLVED'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setTicketFilter(f)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                          ticketFilter === f ? 'bg-amber-500 text-[#1C1400]' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>

                {visibleTickets.length === 0 ? (
                  <div className="flex-1 flex items-center justify-center p-10 text-xs text-slate-400">
                    No support tickets in this view.
                  </div>
                ) : (
                  <div className="flex-1 grid grid-cols-1 md:grid-cols-12">
                    <div className="border-b md:border-b-0 md:border-r border-white/[0.06] md:col-span-5 divide-y divide-white/[0.04] max-h-[480px] overflow-y-auto">
                      {visibleTickets.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setActiveTicketId(t.id)}
                          className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                            selectedTicket?.id === t.id ? 'bg-white/[0.06]' : 'hover:bg-white/[0.02]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-white truncate">{t.subject}</span>
                            <span
                              className={`text-[11px] font-medium shrink-0 ${
                                t.status === 'OPEN'
                                  ? 'text-amber-400'
                                  : t.status === 'REPLIED'
                                    ? 'text-emerald-400'
                                    : 'text-slate-400'
                              }`}
                            >
                              {t.status}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400 truncate">
                            {t.userName} ({t.userPhone}) · {t.category}
                          </div>
                        </button>
                      ))}
                    </div>

                    {selectedTicket && (
                      <div className="md:col-span-7 flex flex-col">
                        <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] bg-[#0B0F17] px-4 py-3">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">{selectedTicket.subject}</div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {selectedTicket.userName} · {selectedTicket.category}
                              {selectedTicket.referenceCode ? ` · Ref: ${selectedTicket.referenceCode}` : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleAdminTicketStatus(
                                selectedTicket.id,
                                selectedTicket.status === 'RESOLVED' ? 'OPEN' : 'RESOLVED'
                              )
                            }
                            className="rounded-lg border border-white/15 px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-white/10 shrink-0 cursor-pointer"
                          >
                            {selectedTicket.status === 'RESOLVED' ? 'Reopen' : 'Mark Resolved'}
                          </button>
                        </div>

                        <div className="flex-1 overflow-y-auto p-4 space-y-3 max-h-[340px]">
                          {selectedTicket.messages.map((m) => (
                            <div
                              key={m.id}
                              className={`rounded-lg border p-3 text-xs ${
                                m.senderRole === 'admin'
                                  ? 'border-amber-500/30 bg-amber-500/10'
                                  : 'border-white/[0.06] bg-[#0B0F17]'
                              }`}
                            >
                              <div className="flex items-center justify-between text-[11px] mb-1">
                                <span
                                  className={
                                    m.senderRole === 'admin' ? 'font-semibold text-amber-300' : 'font-semibold text-white'
                                  }
                                >
                                  {m.senderName}
                                </span>
                                <span className="font-mono text-slate-500">{formatDateTime(m.createdAt)}</span>
                              </div>
                              <p className="text-slate-200 whitespace-pre-wrap">{m.message}</p>
                            </div>
                          ))}
                        </div>

                        <form onSubmit={handleAdminTicketReply} className="border-t border-white/[0.06] p-3 flex gap-2">
                          <input
                            type="text"
                            maxLength={800}
                            value={ticketReply}
                            onChange={(e) => setTicketReply(e.target.value)}
                            placeholder="Reply to player..."
                            className="flex-1 rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={replyingTicket || !ticketReply.trim()}
                            className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-[#1C1400] hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
                          >
                            Reply
                          </button>
                        </form>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* SECTION 4: AUDIT TRAIL */}
          {section === 'audit' && (
            <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#111622]">
              <div className="border-b border-white/[0.06] px-5 py-4">
                <h2 className="text-sm font-semibold text-white">Administrative Audit Trail</h2>
              </div>
              <div className="divide-y divide-white/[0.04]">
                {auditLogs.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">No audit entries recorded yet.</div>
                ) : (
                  auditLogs.map((log) => (
                    <div key={log.id} className="flex items-center justify-between gap-4 px-5 py-3 text-xs">
                      <div>
                        <span className="font-semibold text-amber-300">{log.action}</span>
                        <span className="mx-2 text-slate-600">·</span>
                        <span className="text-slate-300">{log.details}</span>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          By {log.adminName || log.admin_id}
                        </div>
                      </div>
                      <span className="font-mono text-slate-500 whitespace-nowrap shrink-0 tabular-nums">
                        {formatDateTime(log.created_at)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Adjust User Wallet Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-xl border border-white/10 bg-[#111622] p-6">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-white">
                Adjust Wallet · {adjustTarget.fullName}
              </h3>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Current balance: <span className="font-mono text-emerald-400">{formatKes(adjustTarget.balance)}</span>
            </p>

            <form onSubmit={handleAdjustWallet} className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAdjustDirection('credit')}
                  className={`rounded-lg py-2 text-xs font-semibold cursor-pointer ${
                    adjustDirection === 'credit'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-[#0B0F17] text-slate-400 border border-white/10'
                  }`}
                >
                  Credit (+)
                </button>
                <button
                  type="button"
                  onClick={() => setAdjustDirection('debit')}
                  className={`rounded-lg py-2 text-xs font-semibold cursor-pointer ${
                    adjustDirection === 'debit'
                      ? 'bg-rose-600 text-white'
                      : 'bg-[#0B0F17] text-slate-400 border border-white/10'
                  }`}
                >
                  Debit (-)
                </button>
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Amount (KES)</label>
                <input
                  type="number"
                  required
                  min="1"
                  max="1000000"
                  value={adjustAmount}
                  onChange={(e) => setAdjustAmount(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2 font-mono text-sm text-white focus:border-amber-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Audit Note</label>
                <input
                  type="text"
                  value={adjustNote}
                  onChange={(e) => setAdjustNote(e.target.value)}
                  placeholder="e.g., Welcome bonus or manual reconciliation"
                  className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAdjustTarget(null)}
                  className="rounded-lg border border-white/10 px-4 py-2 text-xs text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={adjusting}
                  className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-[#1C1400] hover:bg-amber-400 cursor-pointer"
                >
                  {adjusting ? 'Saving...' : 'Apply Adjustment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Collect Funds From User Account to Admin Account Modal */}
      {collectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-xl border border-sky-500/30 bg-[#111622] p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="h-4 w-4 text-sky-400" />
                <h3 className="font-display text-lg font-bold text-white">
                  Transfer to Your Account
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCollectTarget(null)}
                className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-slate-400">
              From <span className="font-semibold text-white">{collectTarget.fullName}</span> · Available:{' '}
              <span className="font-mono text-emerald-400">{formatKes(collectTarget.balance)}</span>
            </p>

            <form onSubmit={handleCollectToAdmin} className="mt-4 space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-slate-300">Amount to Transfer (KES)</label>
                  {collectTarget.balance > 0 && (
                    <button
                      type="button"
                      onClick={() => setCollectAmount(collectTarget.balance.toFixed(2))}
                      className="text-[11px] font-semibold text-sky-400 hover:text-sky-300 cursor-pointer"
                    >
                      Full Balance ({formatKes(collectTarget.balance)})
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  required
                  step="0.01"
                  min="1"
                  max={Math.max(1, collectTarget.balance)}
                  value={collectAmount}
                  onChange={(e) => setCollectAmount(e.target.value)}
                  placeholder="Enter amount"
                  className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2 font-mono text-sm text-white focus:border-sky-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Note (optional)</label>
                <input
                  type="text"
                  maxLength={120}
                  value={collectNote}
                  onChange={(e) => setCollectNote(e.target.value)}
                  placeholder="e.g., Account balance settlement"
                  className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCollectTarget(null)}
                  className="rounded-lg border border-white/10 px-4 py-2 text-xs text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={collecting || collectTarget.balance <= 0}
                  className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
                >
                  {collecting ? 'Transferring...' : 'Transfer to My Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Override Next Round Crash Point Modal */}
      {overrideRoundNum !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-xl border border-white/10 bg-[#111622] p-6">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-white">
                Tune Round BK-{overrideRoundNum}
              </h3>
              <button
                type="button"
                onClick={() => setOverrideRoundNum(null)}
                className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Set the target crash multiplier for queued round BK-{overrideRoundNum} (1.00x – 250.00x).
            </p>
            <form onSubmit={handleOverrideRound} className="mt-4 space-y-4">
              <input
                type="number"
                step="0.01"
                min="1.00"
                max="250.00"
                required
                value={overrideVal}
                onChange={(e) => setOverrideVal(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 font-mono text-lg font-bold text-amber-400 focus:border-amber-400 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOverrideRoundNum(null)}
                  className="rounded-lg border border-white/10 px-4 py-2 text-xs text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={overriding}
                  className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-[#1C1400] hover:bg-amber-400 cursor-pointer"
                >
                  {overriding ? 'Updating...' : 'Apply Target'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Drop Free-Bet Rain Promo Modal */}
      {rainOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-xl border border-emerald-500/30 bg-[#111622] p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-display text-lg font-bold text-white">
                <CloudRain className="h-5 w-5 text-emerald-400" />
                <span>Drop Free-Bet Rain</span>
              </div>
              <button
                type="button"
                onClick={() => setRainOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Send an instant claimable bonus drop to live players in the Aviator chat.
            </p>
            <form onSubmit={handleDropRain} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Amount Per Player (KES)</label>
                <input
                  type="number"
                  min="10"
                  max="10000"
                  required
                  value={rainAmount}
                  onChange={(e) => setRainAmount(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2 font-mono text-sm text-white focus:border-emerald-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Claimable Spots</label>
                <input
                  type="number"
                  min="1"
                  max="100"
                  required
                  value={rainSlots}
                  onChange={(e) => setRainSlots(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2 font-mono text-sm text-white focus:border-emerald-400 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRainOpen(false)}
                  className="rounded-lg border border-white/10 px-4 py-2 text-xs text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={droppingRain}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 cursor-pointer"
                >
                  {droppingRain ? 'Dropping...' : 'Drop Rain Now'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
