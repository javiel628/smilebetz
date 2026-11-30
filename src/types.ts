export interface PublicUser {
  id: string;
  fullName: string;
  phone: string;
  email: string;
  role: 'player' | 'admin';
  status: 'active' | 'suspended';
  balance: number;
  demoBalance: number;
  inviteCode: string;
  invitedCount: number;
  referralEarnings: number;
  unclaimedCommission: number;
  vipTier: string;
  createdAt: number;
  lastActiveAt: number;
}

export type RoundPhase = 'WAITING' | 'FLYING' | 'CRASHED';

export interface RoundHistoryItem {
  id: number;
  roundCode: string;
  crashPoint: number;
  serverSeed: string;
  seedHash: string;
  createdAt: number;
}

export interface LiveBetItem {
  id: string;
  roundId: number;
  userId: string;
  username: string;
  panelIndex: number;
  stake: number;
  autoCashout: number | null;
  cashoutMultiplier: number | null;
  payout: number;
  halfCashedOut?: boolean;
  partialPayout?: number;
  status: 'QUEUED' | 'ACTIVE' | 'CASHED_OUT' | 'LOST';
  createdAt: number;
}

export interface TopWinRecord {
  id: string;
  roundId: number;
  username: string;
  stake: number;
  cashoutMultiplier: number;
  payout: number;
  createdAt: number;
}

export interface ChatMessageItem {
  id: string;
  user_id: string;
  username: string;
  message: string;
  kind: 'chat' | 'big_win' | 'rain' | 'withdrawal' | 'offer';
  rain_amount: number;
  rain_slots: number;
  rain_remaining_slots: number;
  created_at: number;
  claimedByMe?: boolean;
}

export interface PublicGameSnapshot {
  phase: RoundPhase;
  roundNumber: number;
  roundCode: string;
  seedHash: string;
  multiplier: number;
  countdownMs: number;
  elapsedMs: number;
  lastCrashPoint: number | null;
  history: RoundHistoryItem[];
  activeBets: LiveBetItem[];
  connectedCount: number;
}

export interface FlightStatsPayload {
  sampleSize: number;
  roundsSince10x: number;
  roundsSince5x: number;
  last10xMultiplier: number | null;
  highestRecent: number;
  distribution: {
    below2xPct: number;
    mid2to10xPct: number;
    high10xPlusPct: number;
  };
  recentBiggestWins: Array<{
    id: string;
    username: string;
    stake: number;
    multiplier: number;
    payout: number;
  }>;
}

export interface TransactionItem {
  id: string;
  user_id: string;
  type: 'DEPOSIT_MPESA' | 'WITHDRAW_MPESA' | 'ADMIN_CREDIT' | 'ADMIN_DEBIT' | 'PROMO_BONUS';
  amount: number;
  phone: string | null;
  checkout_request_id: string | null;
  merchant_request_id: string | null;
  mpesa_receipt: string | null;
  mode: string;
  status: 'PENDING' | 'PENDING_APPROVAL' | 'COMPLETED' | 'FAILED';
  note: string | null;
  created_at: number;
  updated_at: number;
  userName?: string;
  userEmail?: string;
}

export interface PlayerBetRecord {
  id: string;
  roundId: number;
  panelIndex: number;
  stake: number;
  autoCashout: number | null;
  cashoutMultiplier: number | null;
  payout: number;
  status: 'QUEUED' | 'ACTIVE' | 'CASHED_OUT' | 'LOST';
  createdAt: number;
}

export interface PredictionInsight {
  roundNumber: number;
  roundCode: string;
  seedHash: string;
  predictedCrashPoint: number;
  safeExitTarget: number;
  zone: 'INSTANT_DROP' | 'LOW_ALTITUDE' | 'CRUISE_CLIMB' | 'HIGH_SURGE' | 'MOONSHOT';
  confidenceScore: number;
  volatilityIndex: number;
  overridden: boolean;
  probabilityBands: {
    below2x: number;
    between2xAnd5x: number;
    above5x: number;
  };
}

export interface AdminPredictionsPayload {
  currentRound: PredictionInsight;
  upcomingQueue: PredictionInsight[];
  recentVolatility: number;
}

export interface AdminUserRow {
  id: string;
  fullName: string;
  phone: string;
  email: string;
  role: 'player' | 'admin';
  status: 'active' | 'suspended';
  balance: number;
  createdAt: number;
  lastActiveAt: number;
  betCount: number;
  totalStaked: number;
}

export interface AdminOverview {
  totalUsers: number;
  activeUsers: number;
  totalUserBalances: number;
  totalDeposits: number;
  totalWithdrawals: number;
  totalBets: number;
  totalStaked: number;
  totalPayout: number;
  ggr: number;
  darajaConfigured: boolean;
  b2cConfigured?: boolean;
  mpesaEnvMode?: 'production' | 'sandbox';
}

export interface AuditLogItem {
  id: string;
  admin_id: string;
  adminName?: string;
  action: string;
  target_user_id: string | null;
  details: string | null;
  created_at: number;
}

export interface BootstrapStatus {
  hasAdmin: boolean;
  envPasscodeConfigured: boolean;
  darajaConfigured: boolean;
  b2cConfigured?: boolean;
  mpesaEnvMode?: 'production' | 'sandbox';
}

export interface OfferItem {
  id: string;
  title: string;
  message: string;
  imageUrl: string;
  ctaLabel: string | null;
  active: number;
  createdAt: number;
}

export interface PromoCodeItem {
  id: string;
  code: string;
  bonusAmount: number;
  maxUses: number;
  usesCount: number;
  minDeposit: number;
  active: number;
  createdAt: number;
}

export interface VipTierInfo {
  tier: 'Bronze' | 'Silver' | 'Gold' | 'VIP Platinum';
  minWagered: number;
  nextTier: string | null;
  nextTierMin: number | null;
  cashbackRate: number;
  spinMultiplier: number;
}

export interface RewardsStatusPayload {
  vip: VipTierInfo & {
    totalWagered: number;
    tiers: VipTierInfo[];
  };
  spin: {
    eligible: boolean;
    minDeposit: number;
    totalDeposited: number;
    canSpinToday: boolean;
    nextSpinAt: number;
    segments: number[];
    lastSpin: {
      basePrize: number;
      vipMultiplier: number;
      finalPrize: number;
      createdAt: number;
    } | null;
  };
  cashback: {
    netLoss: number;
    rate: number;
    claimableAmount: number;
    minClaim: number;
    lastClaimAt: number;
  };
}

export interface TournamentEntryItem {
  rank: number;
  participantId: string;
  username: string;
  points: number;
  bestMultiplier: number;
  isMe: boolean;
}

export interface TournamentItem {
  id: string;
  title: string;
  cadence: string;
  prizePool: number;
  status: string;
  startsAt: number;
  endsAt: number;
  entries: TournamentEntryItem[];
  myEntry: {
    rank: number;
    points: number;
    bestMultiplier: number;
  } | null;
}

export interface PlatformSettings {
  withdrawAutoLimit: number;
  firstDepositBonusPct: number;
  firstDepositBonusCap: number;
  firstDepositMin: number;
  referralDepositBonus: number;
  referralBetCommissionPct: number;
}

export interface PlayerNotificationItem {
  id: string;
  title: string;
  message: string;
  kind: string;
  isRead: number;
  createdAt: number;
}

export interface TicketMessageItem {
  id: string;
  ticketId: string;
  senderId: string;
  senderRole: 'player' | 'admin';
  senderName: string;
  message: string;
  createdAt: number;
}

export interface SupportTicketItem {
  id: string;
  userId: string;
  userName?: string;
  userPhone?: string;
  userEmail?: string;
  subject: string;
  category: string;
  referenceCode: string | null;
  status: 'OPEN' | 'REPLIED' | 'RESOLVED';
  createdAt: number;
  updatedAt: number;
  messages: TicketMessageItem[];
}

export interface AdminNotificationGroup {
  sampleId: string;
  title: string;
  message: string;
  kind: string;
  recipientCount: number;
  readCount: number;
  recipientPreview: string;
  createdAt: number;
}

