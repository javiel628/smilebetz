import crypto from 'node:crypto';
import type { WebSocket, WebSocketServer } from 'ws';
import { db, type DbUser, getPlatformSettings, initDatabase } from './db.ts';

export type RoundPhase = 'WAITING' | 'FLYING' | 'CRASHED';

export interface QueuedRound {
  roundNumber: number;
  roundCode: string;
  crashPoint: number;
  serverSeed: string;
  seedHash: string;
  overridden: boolean;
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

export interface RoundHistoryItem {
  id: number;
  roundCode: string;
  crashPoint: number;
  serverSeed: string;
  seedHash: string;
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

function generateRandomCrashPoint(): number {
  const bytes = crypto.randomBytes(4);
  const intVal = bytes.readUInt32BE(0);
  const u = intVal / 0x100000000;
  // ~3.5% chance of immediate 1.00x house edge, otherwise exponential heavy-tail distribution
  if (u < 0.035) {
    return 1.0;
  }
  const raw = 0.965 / (1 - u);
  const capped = Math.min(raw, 250.0);
  return Math.max(1.01, Math.floor(capped * 100) / 100);
}

function classifyZone(cp: number): PredictionInsight['zone'] {
  if (cp < 1.2) return 'INSTANT_DROP';
  if (cp < 2.0) return 'LOW_ALTITUDE';
  if (cp < 5.0) return 'CRUISE_CLIMB';
  if (cp < 15.0) return 'HIGH_SURGE';
  return 'MOONSHOT';
}

const CROWD_PLAYER_NAMES = [
  'Brian M.',
  'Faith W.',
  'Kevin O.',
  'Mercy C.',
  'Dennis K.',
  'Sharon M.',
  'Victor N.',
  'Grace A.',
  'Collins M.',
  'Amina H.',
  'Ian K.',
  'Beatrice N.',
  'Samuel K.',
  'Lydia W.',
  'Patrick O.',
  'Esther W.',
  'Daniel K.',
  'Cynthia A.',
  'Josephat M.',
  'Wanjiru K.',
  'Peter O.',
  'Nancy M.',
  'Eric K.',
  'Brenda W.',
  'Stephen N.',
  'Gladys K.',
  'David K.',
  'Joan W.',
  'Alex M.',
  'Eunice C.',
];

const CROWD_STAKES = [
  50, 100, 150, 200, 250, 300, 500, 750, 1000, 1200, 1500, 2000, 2500, 3500, 5000, 7500, 10000, 15000,
];

interface ScheduledCrowdBet {
  bet: LiveBetItem;
  joinDelayMs: number;
  targetCashout: number | null;
}

export class AviatorEngine {
  private wss: WebSocketServer | null = null;
  private adminClients = new Set<WebSocket>();
  private phase: RoundPhase = 'WAITING';
  private queue: QueuedRound[] = [];
  private currentRound: QueuedRound;
  private nextRoundCounter: number;
  private phaseStartedAt = Date.now();
  private waitingDurationMs = 5500;
  private crashedDurationMs = 3000;
  private multiplier = 1.0;
  private lastCrashPoint: number | null = null;
  private activeBets: LiveBetItem[] = [];
  private queuedNextRoundBets: LiveBetItem[] = [];
  private crowdBets: LiveBetItem[] = [];
  private scheduledCrowdBets: ScheduledCrowdBet[] = [];
  private crowdTargetCashouts = new Map<string, number | null>();
  private demoActiveBets: LiveBetItem[] = [];
  private demoQueuedBets: LiveBetItem[] = [];
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private botWithdrawalTimer: ReturnType<typeof setTimeout> | null = null;
  private botCursor = 0;

  constructor() {
    initDatabase();
    const lastRow = db.prepare('SELECT MAX(id) as maxId FROM rounds').get() as { maxId: number | null };
    this.nextRoundCounter = 1001 + (lastRow.maxId || 0);
    for (let i = 0; i < 6; i++) {
      this.queue.push(this.createQueuedRound());
    }
    this.currentRound = this.queue.shift()!;
    this.queue.push(this.createQueuedRound());
  }

  private createQueuedRound(overrideCrashPoint?: number): QueuedRound {
    const roundNumber = this.nextRoundCounter++;
    const serverSeed = crypto.randomBytes(24).toString('hex');
    const seedHash = crypto.createHash('sha256').update(serverSeed).digest('hex');
    const crashPoint =
      typeof overrideCrashPoint === 'number'
        ? Math.max(1.0, Math.min(500, Math.round(overrideCrashPoint * 100) / 100))
        : generateRandomCrashPoint();
    return {
      roundNumber,
      roundCode: `BK-${roundNumber}`,
      crashPoint,
      serverSeed,
      seedHash,
      overridden: typeof overrideCrashPoint === 'number',
    };
  }

  public attachWebSocketServer(wss: WebSocketServer): void {
    this.wss = wss;
  }

  public registerAdminSocket(ws: WebSocket): void {
    this.adminClients.add(ws);
    this.sendAdminPredictions(ws);
  }

  public unregisterSocket(ws: WebSocket): void {
    this.adminClients.delete(ws);
  }

  public start(): void {
    if (this.tickTimer) return;
    this.phase = 'WAITING';
    this.phaseStartedAt = Date.now();
    this.multiplier = 1.0;
    this.prepareCrowdBetsForRound(this.currentRound.roundNumber, 10);
    this.tickTimer = setInterval(() => this.tick(), 50);
    this.scheduleNextBotWithdrawal();
  }

  private prepareCrowdBetsForRound(roundNumber: number, immediateCount = 8): void {
    this.crowdBets = [];
    this.scheduledCrowdBets = [];
    this.crowdTargetCashouts.clear();

    const pool = [...CROWD_PLAYER_NAMES];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = crypto.randomBytes(1)[0] % (i + 1);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }

    const totalCount = 16 + (crypto.randomBytes(1)[0] % 9);
    const now = Date.now();

    for (let i = 0; i < totalCount && i < pool.length; i++) {
      const stakeIdx = crypto.randomBytes(1)[0] % CROWD_STAKES.length;
      const stake = CROWD_STAKES[stakeIdx];
      const roll = crypto.randomBytes(2).readUInt16BE(0) / 65536;

      let targetCashout: number | null = null;
      if (roll < 0.34) {
        targetCashout = Math.round((1.18 + (crypto.randomBytes(1)[0] / 255) * 0.95) * 100) / 100;
      } else if (roll < 0.56) {
        targetCashout = Math.round((2.15 + (crypto.randomBytes(1)[0] / 255) * 2.8) * 100) / 100;
      } else if (roll < 0.68) {
        targetCashout = Math.round((5.0 + (crypto.randomBytes(1)[0] / 255) * 10.0) * 100) / 100;
      }

      const id = `crowd_${roundNumber}_${i}`;
      const bet: LiveBetItem = {
        id,
        roundId: roundNumber,
        userId: `crowd_user_${i}`,
        username: pool[i],
        panelIndex: 0,
        stake,
        autoCashout: null,
        cashoutMultiplier: null,
        payout: 0,
        status: 'ACTIVE',
        createdAt: now + i,
      };

      this.crowdTargetCashouts.set(id, targetCashout);
      if (i < immediateCount) {
        this.crowdBets.push(bet);
      } else {
        const joinDelayMs = 350 + Math.floor((crypto.randomBytes(2).readUInt16BE(0) / 65536) * 4300);
        this.scheduledCrowdBets.push({ bet, joinDelayMs, targetCashout });
      }
    }
  }

  private flushDueCrowdBets(elapsedWaitingMs: number, flushAll = false): void {
    if (this.scheduledCrowdBets.length === 0) return;
    const remaining: ScheduledCrowdBet[] = [];
    for (const item of this.scheduledCrowdBets) {
      if (flushAll || elapsedWaitingMs >= item.joinDelayMs) {
        this.crowdBets.push(item.bet);
      } else {
        remaining.push(item);
      }
    }
    this.scheduledCrowdBets = remaining;
  }

  public stop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.botWithdrawalTimer) {
      clearTimeout(this.botWithdrawalTimer);
      this.botWithdrawalTimer = null;
    }
  }

  private scheduleNextBotWithdrawal(): void {
    if (this.botWithdrawalTimer) clearTimeout(this.botWithdrawalTimer);
    const delayMs = 16000 + Math.floor(Math.random() * 14000);
    this.botWithdrawalTimer = setTimeout(() => {
      this.emitBotWithdrawal();
      this.scheduleNextBotWithdrawal();
    }, delayMs);
  }

  private emitBotWithdrawal(): void {
    const botNames = [
      'Brian Mwangi',
      'Faith Wanjiku',
      'Kevin Ochieng',
      'Mercy Chebet',
      'Dennis Kiprop',
      'Sharon Muthoni',
      'Victor Njoroge',
      'Grace Akinyi',
      'Collins Mutua',
      'Amina Hassan',
      'Ian Kamau',
      'Beatrice Nyambura',
      'Samuel Kiptoo',
      'Lydia Wambui',
      'Patrick Otieno',
      'Esther Wangari',
      'Daniel Korir',
      'Cynthia Adhiambo',
    ];
    const amounts = [650, 800, 1150, 1500, 2200, 2850, 3600, 4500, 5800, 7400, 9500, 12000, 16500, 21000];
    this.botCursor = (this.botCursor + 1 + (crypto.randomBytes(1)[0] % 3)) % botNames.length;
    const name = botNames[this.botCursor];
    const amount = amounts[crypto.randomBytes(1)[0] % amounts.length];
    this.broadcastWithdrawalNotice(name, amount);
  }

  public broadcastWithdrawalNotice(username: string, amount: number): void {
    const id = `wd_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const formatted = Math.round(amount).toLocaleString('en-KE');
    const text = `Withdrew KES ${formatted} via M-Pesa`;

    db.prepare(
      `INSERT INTO chat_messages (id, user_id, username, message, kind, rain_amount, rain_slots, rain_remaining_slots, created_at)
       VALUES (?, 'system', ?, ?, 'withdrawal', ?, 0, 0, ?)`
    ).run(id, username, text, amount, now);

    // Keep chat table lean
    db.prepare(
      `DELETE FROM chat_messages WHERE id NOT IN (SELECT id FROM chat_messages ORDER BY created_at DESC LIMIT 120)`
    ).run();

    this.broadcastChatEvent({
      id,
      user_id: 'system',
      username,
      message: text,
      kind: 'withdrawal',
      rain_amount: amount,
      rain_slots: 0,
      rain_remaining_slots: 0,
      created_at: now,
    });
  }

  private tick(): void {
    const now = Date.now();

    if (this.phase === 'WAITING') {
      const elapsed = now - this.phaseStartedAt;
      this.flushDueCrowdBets(elapsed, false);
      if (elapsed >= this.waitingDurationMs) {
        this.startFlying(now);
      } else {
        this.broadcastPublicState();
      }
      return;
    }

    if (this.phase === 'FLYING') {
      const elapsedSec = Math.max(0, (now - this.phaseStartedAt) / 1000);
      // Realistic exponential multiplier ramp
      const computed = Math.max(1.0, Math.floor(Math.exp(0.068 * elapsedSec) * 100) / 100);

      if (computed >= this.currentRound.crashPoint) {
        this.multiplier = this.currentRound.crashPoint;
        this.processAutoCashouts(this.multiplier);
        this.finishCrash(now);
      } else {
        this.multiplier = computed;
        this.processAutoCashouts(this.multiplier);
        this.broadcastPublicState();
      }
      return;
    }

    if (this.phase === 'CRASHED') {
      const elapsed = now - this.phaseStartedAt;
      if (elapsed >= this.crashedDurationMs) {
        this.advanceToNextRound(now);
      } else {
        this.broadcastPublicState();
      }
    }
  }

  private startFlying(now: number): void {
    this.flushDueCrowdBets(this.waitingDurationMs, true);
    this.phase = 'FLYING';
    this.phaseStartedAt = now;
    this.multiplier = 1.0;

    if (this.currentRound.crashPoint <= 1.0) {
      this.finishCrash(now);
      return;
    }

    this.broadcastPublicState();
    this.broadcastAdminPredictions();
  }

  private processAutoCashouts(currentMult: number): void {
    for (const bet of this.activeBets) {
      if (bet.status === 'ACTIVE' && bet.autoCashout !== null && currentMult >= bet.autoCashout) {
        this.executeCashout(bet.userId, bet.panelIndex, bet.autoCashout);
      }
    }
    for (const bet of this.demoActiveBets) {
      if (bet.status === 'ACTIVE' && bet.autoCashout !== null && currentMult >= bet.autoCashout) {
        this.executeDemoCashout(bet.userId, bet.panelIndex, bet.autoCashout);
      }
    }
    for (const bet of this.crowdBets) {
      if (bet.status !== 'ACTIVE') continue;
      const target = this.crowdTargetCashouts.get(bet.id);
      if (typeof target === 'number' && currentMult >= target) {
        bet.status = 'CASHED_OUT';
        bet.cashoutMultiplier = target;
        bet.payout = Math.round(bet.stake * target * 100) / 100;
      }
    }
  }

  private finishCrash(now: number): void {
    this.phase = 'CRASHED';
    this.phaseStartedAt = now;
    this.lastCrashPoint = this.currentRound.crashPoint;

    let totalStaked = 0;
    let totalPayout = 0;

    const markLostStmt = db.prepare(`UPDATE bets SET status = 'LOST' WHERE id = ? AND status = 'ACTIVE'`);
    const insertRoundStmt = db.prepare(`
      INSERT OR IGNORE INTO rounds (round_code, crash_point, server_seed, seed_hash, total_staked, total_payout, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const tx = db.transaction(() => {
      for (const bet of this.activeBets) {
        totalStaked += bet.stake;
        if (bet.status === 'ACTIVE') {
          bet.status = 'LOST';
          markLostStmt.run(bet.id);
        } else if (bet.status === 'CASHED_OUT') {
          totalPayout += bet.payout;
        }
      }
      insertRoundStmt.run(
        this.currentRound.roundCode,
        this.currentRound.crashPoint,
        this.currentRound.serverSeed,
        this.currentRound.seedHash,
        Number(totalStaked.toFixed(2)),
        Number(totalPayout.toFixed(2)),
        now
      );
    });
    tx();

    const demoAffectedUsers = new Set<string>();
    for (const dBet of this.demoActiveBets) {
      demoAffectedUsers.add(dBet.userId);
      if (dBet.status === 'ACTIVE') {
        dBet.status = 'LOST';
      }
    }
    for (const uid of demoAffectedUsers) {
      this.sendDemoBetsToUser(uid);
    }

    for (const bet of this.crowdBets) {
      if (bet.status === 'ACTIVE') {
        bet.status = 'LOST';
      }
    }

    this.broadcastPublicState();
    this.broadcastAdminPredictions();
  }

  private advanceToNextRound(now: number): void {
    this.currentRound = this.queue.shift()!;
    this.queue.push(this.createQueuedRound());

    this.phase = 'WAITING';
    this.phaseStartedAt = now;
    this.multiplier = 1.0;

    // Move queued bets into active bets for the newly opened waiting round
    const promoted = this.queuedNextRoundBets.map((b) => ({
      ...b,
      roundId: this.currentRound.roundNumber,
      status: 'ACTIVE' as const,
    }));
    const updateQueuedStmt = db.prepare(`UPDATE bets SET round_id = ?, status = 'ACTIVE' WHERE id = ?`);
    const tx = db.transaction(() => {
      for (const b of promoted) {
        updateQueuedStmt.run(this.currentRound.roundNumber, b.id);
      }
    });
    tx();

    this.activeBets = promoted;
    this.queuedNextRoundBets = [];
    this.prepareCrowdBetsForRound(this.currentRound.roundNumber, 8);

    const demoPromoted = this.demoQueuedBets.map((b) => ({
      ...b,
      roundId: this.currentRound.roundNumber,
      status: 'ACTIVE' as const,
    }));
    this.demoActiveBets = demoPromoted;
    this.demoQueuedBets = [];

    const demoUsers = new Set<string>(demoPromoted.map((b) => b.userId));
    for (const uid of demoUsers) {
      this.sendDemoBetsToUser(uid);
    }

    this.broadcastPublicState();
    this.broadcastAdminPredictions();
  }

  public getHistory(limit = 24): RoundHistoryItem[] {
    const rows = db
      .prepare(
        `SELECT id, round_code as roundCode, crash_point as crashPoint, server_seed as serverSeed, seed_hash as seedHash, created_at as createdAt
         FROM rounds ORDER BY id DESC LIMIT ?`
      )
      .all(limit) as RoundHistoryItem[];
    return rows;
  }

  public getFlightStats(): {
    sampleSize: number;
    roundsSince10x: number;
    roundsSince5x: number;
    last10xMultiplier: number | null;
    highestRecent: number;
    distribution: { below2xPct: number; mid2to10xPct: number; high10xPlusPct: number };
    recentBiggestWins: Array<{ id: string; username: string; stake: number; multiplier: number; payout: number }>;
  } {
    const recent = this.getHistory(50);
    const total = recent.length || 1;
    let below2 = 0;
    let mid = 0;
    let high = 0;
    let highest = 1.0;

    let roundsSince10x = recent.length;
    let found10 = false;
    let last10xMultiplier: number | null = null;
    let roundsSince5x = recent.length;
    let found5 = false;

    recent.forEach((r, idx) => {
      if (r.crashPoint < 2.0) below2++;
      else if (r.crashPoint < 10.0) mid++;
      else high++;

      if (r.crashPoint > highest) highest = r.crashPoint;
      if (!found10 && r.crashPoint >= 10.0) {
        found10 = true;
        roundsSince10x = idx;
        last10xMultiplier = r.crashPoint;
      }
      if (!found5 && r.crashPoint >= 5.0) {
        found5 = true;
        roundsSince5x = idx;
      }
    });

    const recentBiggestWins = db
      .prepare(
        `SELECT id, username, stake, cashoutMultiplier as multiplier, payout
         FROM (
           SELECT id, username, stake, cashout_multiplier as cashoutMultiplier, payout, created_at as createdAt
           FROM bets WHERE status = 'CASHED_OUT' AND payout > 0
           UNION ALL
           SELECT id, username, stake, cashout_multiplier as cashoutMultiplier, payout, created_at as createdAt
           FROM showcase_wins
         )
         ORDER BY createdAt DESC, payout DESC
         LIMIT 4`
      )
      .all() as Array<{ id: string; username: string; stake: number; multiplier: number; payout: number }>;

    return {
      sampleSize: recent.length,
      roundsSince10x,
      roundsSince5x,
      last10xMultiplier,
      highestRecent: Number(highest.toFixed(2)),
      distribution: {
        below2xPct: Math.round((below2 / total) * 100),
        mid2to10xPct: Math.round((mid / total) * 100),
        high10xPlusPct: Math.max(0, 100 - Math.round((below2 / total) * 100) - Math.round((mid / total) * 100)),
      },
      recentBiggestWins,
    };
  }

  public getPublicSnapshot(): PublicGameSnapshot {
    const now = Date.now();
    const countdownMs =
      this.phase === 'WAITING' ? Math.max(0, this.waitingDurationMs - (now - this.phaseStartedAt)) : 0;
    const elapsedMs = this.phase === 'FLYING' ? Math.max(0, now - this.phaseStartedAt) : 0;

    return {
      phase: this.phase,
      roundNumber: this.currentRound.roundNumber,
      roundCode: this.currentRound.roundCode,
      seedHash: this.currentRound.seedHash,
      multiplier: this.multiplier,
      countdownMs,
      elapsedMs,
      lastCrashPoint: this.lastCrashPoint,
      history: this.getHistory(24),
      activeBets: [...this.activeBets, ...this.queuedNextRoundBets, ...this.crowdBets],
      connectedCount: Math.max(this.wss ? this.wss.clients.size : 1, this.crowdBets.length + 12),
    };
  }

  public getAdminPredictions(): {
    currentRound: PredictionInsight;
    upcomingQueue: PredictionInsight[];
    recentVolatility: number;
  } {
    const history = this.getHistory(20);
    const avgCrash =
      history.length > 0
        ? history.reduce((acc, r) => acc + Math.min(r.crashPoint, 20), 0) / history.length
        : 2.5;
    const variance =
      history.length > 0
        ? history.reduce((acc, r) => acc + Math.pow(Math.min(r.crashPoint, 20) - avgCrash, 2), 0) / history.length
        : 3.2;
    const volatilityIndex = Math.min(99, Math.max(12, Math.round(Math.sqrt(variance) * 18)));

    const toInsight = (q: QueuedRound, idx: number): PredictionInsight => {
      const cp = q.crashPoint;
      const safeExitTarget =
        cp <= 1.05 ? 1.0 : Math.max(1.05, Math.floor((1 + (cp - 1) * 0.72) * 100) / 100);
      const confidenceScore = idx === 0 ? 99 : Math.max(84, 98 - idx * 3);
      return {
        roundNumber: q.roundNumber,
        roundCode: q.roundCode,
        seedHash: q.seedHash,
        predictedCrashPoint: cp,
        safeExitTarget: Math.min(safeExitTarget, Number((cp * 0.88).toFixed(2)) || 1.0),
        zone: classifyZone(cp),
        confidenceScore,
        volatilityIndex,
        overridden: q.overridden,
        probabilityBands: {
          below2x: cp < 2.0 ? 88 : 28,
          between2xAnd5x: cp >= 2.0 && cp < 5.0 ? 84 : 24,
          above5x: cp >= 5.0 ? 91 : 11,
        },
      };
    };

    return {
      currentRound: toInsight(this.currentRound, 0),
      upcomingQueue: this.queue.map((q, i) => toInsight(q, i + 1)),
      recentVolatility: volatilityIndex,
    };
  }

  public overrideNextRoundCrash(targetRoundNumber: number, newCrashPoint: number): boolean {
    const clamped = Math.max(1.0, Math.min(250.0, Math.round(newCrashPoint * 100) / 100));
    const idx = this.queue.findIndex((q) => q.roundNumber === targetRoundNumber);
    if (idx === -1) return false;
    this.queue[idx].crashPoint = clamped;
    this.queue[idx].overridden = true;
    this.broadcastAdminPredictions();
    return true;
  }

  public regenerateQueue(): void {
    this.queue = this.queue.map((q) => {
      const serverSeed = crypto.randomBytes(24).toString('hex');
      const seedHash = crypto.createHash('sha256').update(serverSeed).digest('hex');
      return {
        ...q,
        crashPoint: generateRandomCrashPoint(),
        serverSeed,
        seedHash,
        overridden: false,
      };
    });
    this.broadcastAdminPredictions();
  }

  public placeBet(
    user: DbUser,
    panelIndex: number,
    stake: number,
    autoCashout: number | null
  ): { ok: true; bet: LiveBetItem; balance: number } | { ok: false; error: string } {
    if (!Number.isFinite(stake) || stake < 10 || stake > 50000) {
      return { ok: false, error: 'Stake must be between KES 10 and KES 50,000.' };
    }
    if (panelIndex !== 0 && panelIndex !== 1) {
      return { ok: false, error: 'Invalid bet panel.' };
    }
    if (autoCashout !== null && (!Number.isFinite(autoCashout) || autoCashout < 1.05 || autoCashout > 200)) {
      return { ok: false, error: 'Auto cash out must be between 1.05x and 200.00x.' };
    }

    const roundedStake = Math.round(stake * 100) / 100;
    const isForCurrentWaiting = this.phase === 'WAITING';
    const targetList = isForCurrentWaiting ? this.activeBets : this.queuedNextRoundBets;

    if (targetList.some((b) => b.userId === user.id && b.panelIndex === panelIndex)) {
      return { ok: false, error: 'You already have a bet placed on this panel for that round.' };
    }

    const now = Date.now();
    const betId = `bet_${crypto.randomBytes(8).toString('hex')}`;
    const roundId = isForCurrentWaiting ? this.currentRound.roundNumber : this.queue[0].roundNumber;
    const status = isForCurrentWaiting ? 'ACTIVE' : 'QUEUED';

    let newBalance = user.balance;
    try {
      const tx = db.transaction(() => {
        const res = db
          .prepare('UPDATE users SET balance = balance - ? WHERE id = ? AND balance >= ?')
          .run(roundedStake, user.id, roundedStake);
        if (res.changes === 0) {
          throw new Error('INSUFFICIENT_BALANCE');
        }
        const updated = db.prepare('SELECT balance FROM users WHERE id = ?').get(user.id) as { balance: number };
        newBalance = Number(updated.balance.toFixed(2));

        db.prepare(
          `INSERT INTO bets (id, round_id, user_id, username, panel_index, stake, auto_cashout, cashout_multiplier, payout, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?)`
        ).run(betId, roundId, user.id, user.full_name, panelIndex, roundedStake, autoCashout, status, now);

        // Award referral bet commission to inviter if applicable
        if (user.referred_by) {
          const settings = getPlatformSettings();
          const commPct = Math.max(0, Math.min(10, settings.referralBetCommissionPct));
          const commAmt = Math.round(roundedStake * (commPct / 100) * 100) / 100;
          if (commAmt > 0) {
            db.prepare(
              `UPDATE users
               SET referral_earnings = referral_earnings + ?, unclaimed_commission = unclaimed_commission + ?
               WHERE id = ?`
            ).run(commAmt, commAmt, user.referred_by);
          }
        }
      });
      tx();
    } catch (err) {
      if (err instanceof Error && err.message === 'INSUFFICIENT_BALANCE') {
        return { ok: false, error: 'Insufficient wallet balance. Deposit via M-Pesa to continue.' };
      }
      return { ok: false, error: 'Could not place bet.' };
    }

    const betItem: LiveBetItem = {
      id: betId,
      roundId,
      userId: user.id,
      username: user.full_name,
      panelIndex,
      stake: roundedStake,
      autoCashout,
      cashoutMultiplier: null,
      payout: 0,
      status,
      createdAt: now,
    };

    if (isForCurrentWaiting) {
      this.activeBets.push(betItem);
    } else {
      this.queuedNextRoundBets.push(betItem);
    }

    this.broadcastPublicState();
    return { ok: true, bet: betItem, balance: newBalance };
  }

  public cancelBet(
    userId: string,
    panelIndex: number
  ): { ok: true; balance: number } | { ok: false; error: string } {
    let target: LiveBetItem | undefined;
    let fromActive = false;

    if (this.phase === 'WAITING') {
      const idx = this.activeBets.findIndex((b) => b.userId === userId && b.panelIndex === panelIndex && b.status === 'ACTIVE');
      if (idx !== -1) {
        target = this.activeBets[idx];
        fromActive = true;
      }
    }
    if (!target) {
      const qIdx = this.queuedNextRoundBets.findIndex((b) => b.userId === userId && b.panelIndex === panelIndex);
      if (qIdx !== -1) {
        target = this.queuedNextRoundBets[qIdx];
      }
    }

    if (!target) {
      return { ok: false, error: 'No cancellable bet found on this panel.' };
    }

    let newBalance = 0;
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM bets WHERE id = ?').run(target!.id);
      db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(target!.stake, userId);
      const row = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId) as { balance: number };
      newBalance = Number(row.balance.toFixed(2));
    });
    tx();

    if (fromActive) {
      this.activeBets = this.activeBets.filter((b) => b.id !== target!.id);
    } else {
      this.queuedNextRoundBets = this.queuedNextRoundBets.filter((b) => b.id !== target!.id);
    }

    this.broadcastPublicState();
    return { ok: true, balance: newBalance };
  }

  public executeHalfCashout(
    userId: string,
    panelIndex: number
  ): { ok: true; payout: number; multiplier: number; balance: number; remainingStake: number } | { ok: false; error: string } {
    if (this.phase !== 'FLYING') {
      return { ok: false, error: '50% Cash Out is only available while the plane is flying.' };
    }
    const bet = this.activeBets.find(
      (b) => b.userId === userId && b.panelIndex === panelIndex && b.status === 'ACTIVE'
    );
    if (!bet) {
      return { ok: false, error: 'No active bet on this panel.' };
    }
    if (bet.halfCashedOut) {
      return { ok: false, error: '50% Cash Out already used on this bet.' };
    }
    if (bet.stake < 20) {
      return { ok: false, error: 'Minimum stake of KES 20 required for 50% Cash Out.' };
    }
    const mult = this.multiplier;
    if (mult >= this.currentRound.crashPoint) {
      return { ok: false, error: 'Plane already flew away!' };
    }

    const halfStake = Math.round((bet.stake / 2) * 100) / 100;
    const remainingStake = Math.round((bet.stake - halfStake) * 100) / 100;
    const halfPayout = Math.round(halfStake * mult * 100) / 100;

    bet.stake = remainingStake;
    bet.halfCashedOut = true;
    bet.partialPayout = halfPayout;
    bet.payout = Number((bet.payout + halfPayout).toFixed(2));

    let newBalance = 0;
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE bets SET stake = ?, payout = payout + ?, partial_payout = ?, half_cashed_out = 1 WHERE id = ? AND status = 'ACTIVE'`
      ).run(remainingStake, halfPayout, halfPayout, bet.id);
      db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(halfPayout, userId);
      const row = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId) as { balance: number };
      newBalance = Number(row.balance.toFixed(2));
    });
    tx();

    this.broadcastPublicState();
    this.sendBalanceUpdateToUser(userId, newBalance);
    return { ok: true, payout: halfPayout, multiplier: mult, balance: newBalance, remainingStake };
  }

  public executeCashout(
    userId: string,
    panelIndex: number,
    explicitMultiplier?: number
  ): { ok: true; payout: number; multiplier: number; balance: number } | { ok: false; error: string } {
    if (this.phase !== 'FLYING') {
      return { ok: false, error: 'Cash out is only available while the plane is flying.' };
    }
    const bet = this.activeBets.find(
      (b) => b.userId === userId && b.panelIndex === panelIndex && b.status === 'ACTIVE'
    );
    if (!bet) {
      return { ok: false, error: 'No active bet to cash out on this panel.' };
    }

    const mult = explicitMultiplier ?? this.multiplier;
    if (mult >= this.currentRound.crashPoint && !explicitMultiplier) {
      return { ok: false, error: 'Plane already flew away!' };
    }

    const payout = Math.round(bet.stake * mult * 100) / 100;
    bet.status = 'CASHED_OUT';
    bet.cashoutMultiplier = mult;
    bet.payout = Number((bet.payout + payout).toFixed(2));

    let newBalance = 0;
    const tx = db.transaction(() => {
      db.prepare(`UPDATE bets SET status = 'CASHED_OUT', cashout_multiplier = ?, payout = payout + ? WHERE id = ?`).run(
        mult,
        payout,
        bet.id
      );
      db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(payout, userId);
      const row = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId) as { balance: number };
      newBalance = Number(row.balance.toFixed(2));

      // Award live tournament points on cashout
      const earnedPts = Math.max(1, Math.round(mult * Math.max(1, bet.stake / 50)));
      const activeTourns = db
        .prepare(`SELECT id FROM tournaments WHERE status = 'ACTIVE' AND starts_at <= ? AND ends_at >= ?`)
        .all(Date.now(), Date.now()) as Array<{ id: string }>;
      const upsertEntry = db.prepare(`
        INSERT INTO tournament_entries (tournament_id, participant_id, username, points, best_multiplier, is_bot, updated_at)
        VALUES (?, ?, ?, ?, ?, 0, ?)
        ON CONFLICT(tournament_id, participant_id) DO UPDATE SET
          username = excluded.username,
          points = tournament_entries.points + excluded.points,
          best_multiplier = MAX(tournament_entries.best_multiplier, excluded.best_multiplier),
          updated_at = excluded.updated_at
      `);
      for (const tr of activeTourns) {
        upsertEntry.run(tr.id, userId, bet.username, earnedPts, mult, Date.now());
      }
    });
    tx();

    if (mult >= 10) {
      const msgId = `msg_${crypto.randomBytes(6).toString('hex')}`;
      const now = Date.now();
      const text = `Cashed out ${mult.toFixed(2)}x and won KES ${payout.toLocaleString('en-KE', { minimumFractionDigits: 2 })}`;
      db.prepare(
        `INSERT INTO chat_messages (id, user_id, username, message, kind, rain_amount, rain_slots, rain_remaining_slots, created_at)
         VALUES (?, ?, ?, ?, 'big_win', 0, 0, 0, ?)`
      ).run(msgId, userId, bet.username, text, now);
      this.broadcastChatEvent({
        id: msgId,
        user_id: userId,
        username: bet.username,
        message: text,
        kind: 'big_win',
        rain_amount: 0,
        rain_slots: 0,
        rain_remaining_slots: 0,
        created_at: now,
      });
    }

    this.broadcastPublicState();
    this.sendBalanceUpdateToUser(userId, newBalance, { betId: bet.id, payout, multiplier: mult });

    return { ok: true, payout, multiplier: mult, balance: newBalance };
  }

  // ================= ISOLATED DEMO PLAY METHODS (100K PRACTICE WALLET, NON-WITHDRAWABLE) =================

  public getUserDemoBets(userId: string): LiveBetItem[] {
    return [...this.demoActiveBets, ...this.demoQueuedBets].filter((b) => b.userId === userId);
  }

  public resetDemoBalance(userId: string): number {
    const fixed = 100000;
    db.prepare('UPDATE users SET demo_balance = ? WHERE id = ?').run(fixed, userId);
    this.sendDemoBalanceUpdateToUser(userId, fixed);
    return fixed;
  }

  public placeDemoBet(
    user: DbUser,
    panelIndex: number,
    stake: number,
    autoCashout: number | null
  ): { ok: true; bet: LiveBetItem; demoBalance: number; demoBets: LiveBetItem[] } | { ok: false; error: string } {
    if (!Number.isFinite(stake) || stake < 10 || stake > 50000) {
      return { ok: false, error: 'Demo stake must be between KES 10 and KES 50,000.' };
    }
    if (panelIndex !== 0 && panelIndex !== 1) {
      return { ok: false, error: 'Invalid bet panel.' };
    }
    if (autoCashout !== null && (!Number.isFinite(autoCashout) || autoCashout < 1.05 || autoCashout > 200)) {
      return { ok: false, error: 'Auto cash out must be between 1.05x and 200.00x.' };
    }

    const roundedStake = Math.round(stake * 100) / 100;
    const isForCurrentWaiting = this.phase === 'WAITING';
    const targetList = isForCurrentWaiting ? this.demoActiveBets : this.demoQueuedBets;

    if (targetList.some((b) => b.userId === user.id && b.panelIndex === panelIndex)) {
      return { ok: false, error: 'You already have a demo bet placed on this panel for that round.' };
    }

    const now = Date.now();
    const betId = `dbet_${crypto.randomBytes(8).toString('hex')}`;
    const roundId = isForCurrentWaiting ? this.currentRound.roundNumber : this.queue[0].roundNumber;
    const status = isForCurrentWaiting ? 'ACTIVE' : 'QUEUED';

    let newDemoBalance = Number((user.demo_balance ?? 100000).toFixed(2));
    try {
      const tx = db.transaction(() => {
        const res = db
          .prepare('UPDATE users SET demo_balance = demo_balance - ? WHERE id = ? AND demo_balance >= ?')
          .run(roundedStake, user.id, roundedStake);
        if (res.changes === 0) {
          throw new Error('INSUFFICIENT_DEMO_BALANCE');
        }
        const updated = db.prepare('SELECT demo_balance FROM users WHERE id = ?').get(user.id) as {
          demo_balance: number;
        };
        newDemoBalance = Number(updated.demo_balance.toFixed(2));
      });
      tx();
    } catch (err) {
      if (err instanceof Error && err.message === 'INSUFFICIENT_DEMO_BALANCE') {
        return { ok: false, error: 'Insufficient demo balance. Click Reset 100K to top up demo funds.' };
      }
      return { ok: false, error: 'Could not place demo bet.' };
    }

    const betItem: LiveBetItem = {
      id: betId,
      roundId,
      userId: user.id,
      username: `${user.full_name} (Demo)`,
      panelIndex,
      stake: roundedStake,
      autoCashout,
      cashoutMultiplier: null,
      payout: 0,
      status,
      createdAt: now,
    };

    if (isForCurrentWaiting) {
      this.demoActiveBets.push(betItem);
    } else {
      this.demoQueuedBets.push(betItem);
    }

    this.sendDemoBetsToUser(user.id);
    return { ok: true, bet: betItem, demoBalance: newDemoBalance, demoBets: this.getUserDemoBets(user.id) };
  }

  public cancelDemoBet(
    userId: string,
    panelIndex: number
  ): { ok: true; demoBalance: number; demoBets: LiveBetItem[] } | { ok: false; error: string } {
    let target: LiveBetItem | undefined;
    let fromActive = false;

    if (this.phase === 'WAITING') {
      const idx = this.demoActiveBets.findIndex(
        (b) => b.userId === userId && b.panelIndex === panelIndex && b.status === 'ACTIVE'
      );
      if (idx !== -1) {
        target = this.demoActiveBets[idx];
        fromActive = true;
      }
    }
    if (!target) {
      const qIdx = this.demoQueuedBets.findIndex((b) => b.userId === userId && b.panelIndex === panelIndex);
      if (qIdx !== -1) {
        target = this.demoQueuedBets[qIdx];
      }
    }

    if (!target) {
      return { ok: false, error: 'No cancellable demo bet found on this panel.' };
    }

    let newDemoBalance = 0;
    db.transaction(() => {
      db.prepare('UPDATE users SET demo_balance = demo_balance + ? WHERE id = ?').run(target!.stake, userId);
      const row = db.prepare('SELECT demo_balance FROM users WHERE id = ?').get(userId) as { demo_balance: number };
      newDemoBalance = Number(row.demo_balance.toFixed(2));
    })();

    if (fromActive) {
      this.demoActiveBets = this.demoActiveBets.filter((b) => b.id !== target!.id);
    } else {
      this.demoQueuedBets = this.demoQueuedBets.filter((b) => b.id !== target!.id);
    }

    this.sendDemoBetsToUser(userId);
    return { ok: true, demoBalance: newDemoBalance, demoBets: this.getUserDemoBets(userId) };
  }

  public executeDemoHalfCashout(
    userId: string,
    panelIndex: number
  ):
    | { ok: true; payout: number; multiplier: number; demoBalance: number; remainingStake: number; demoBets: LiveBetItem[] }
    | { ok: false; error: string } {
    if (this.phase !== 'FLYING') {
      return { ok: false, error: '50% Cash Out is only available while the plane is flying.' };
    }
    const bet = this.demoActiveBets.find(
      (b) => b.userId === userId && b.panelIndex === panelIndex && b.status === 'ACTIVE'
    );
    if (!bet) {
      return { ok: false, error: 'No active demo bet on this panel.' };
    }
    if (bet.halfCashedOut) {
      return { ok: false, error: '50% Cash Out already used on this bet.' };
    }
    if (bet.stake < 20) {
      return { ok: false, error: 'Minimum stake of KES 20 required for 50% Cash Out.' };
    }
    const mult = this.multiplier;
    if (mult >= this.currentRound.crashPoint) {
      return { ok: false, error: 'Plane already flew away!' };
    }

    const halfStake = Math.round((bet.stake / 2) * 100) / 100;
    const remainingStake = Math.round((bet.stake - halfStake) * 100) / 100;
    const halfPayout = Math.round(halfStake * mult * 100) / 100;

    bet.stake = remainingStake;
    bet.halfCashedOut = true;
    bet.partialPayout = halfPayout;
    bet.payout = Number((bet.payout + halfPayout).toFixed(2));

    let newDemoBalance = 0;
    db.transaction(() => {
      db.prepare('UPDATE users SET demo_balance = demo_balance + ? WHERE id = ?').run(halfPayout, userId);
      const row = db.prepare('SELECT demo_balance FROM users WHERE id = ?').get(userId) as { demo_balance: number };
      newDemoBalance = Number(row.demo_balance.toFixed(2));
    })();

    this.sendDemoBetsToUser(userId);
    this.sendDemoBalanceUpdateToUser(userId, newDemoBalance);
    return {
      ok: true,
      payout: halfPayout,
      multiplier: mult,
      demoBalance: newDemoBalance,
      remainingStake,
      demoBets: this.getUserDemoBets(userId),
    };
  }

  public executeDemoCashout(
    userId: string,
    panelIndex: number,
    explicitMultiplier?: number
  ):
    | { ok: true; payout: number; multiplier: number; demoBalance: number; demoBets: LiveBetItem[] }
    | { ok: false; error: string } {
    if (this.phase !== 'FLYING') {
      return { ok: false, error: 'Cash out is only available while the plane is flying.' };
    }
    const bet = this.demoActiveBets.find(
      (b) => b.userId === userId && b.panelIndex === panelIndex && b.status === 'ACTIVE'
    );
    if (!bet) {
      return { ok: false, error: 'No active demo bet to cash out on this panel.' };
    }

    const mult = explicitMultiplier ?? this.multiplier;
    if (mult >= this.currentRound.crashPoint && !explicitMultiplier) {
      return { ok: false, error: 'Plane already flew away!' };
    }

    const payout = Math.round(bet.stake * mult * 100) / 100;
    bet.status = 'CASHED_OUT';
    bet.cashoutMultiplier = mult;
    bet.payout = Number((bet.payout + payout).toFixed(2));

    let newDemoBalance = 0;
    db.transaction(() => {
      db.prepare('UPDATE users SET demo_balance = demo_balance + ? WHERE id = ?').run(payout, userId);
      const row = db.prepare('SELECT demo_balance FROM users WHERE id = ?').get(userId) as { demo_balance: number };
      newDemoBalance = Number(row.demo_balance.toFixed(2));
    })();

    this.sendDemoBetsToUser(userId);
    this.sendDemoBalanceUpdateToUser(
      userId,
      newDemoBalance,
      explicitMultiplier ? { betId: bet.id, payout, multiplier: mult } : undefined
    );

    return { ok: true, payout, multiplier: mult, demoBalance: newDemoBalance, demoBets: this.getUserDemoBets(userId) };
  }

  public broadcastChatEvent(chatMsg: Record<string, unknown>): void {
    if (!this.wss) return;
    const payload = JSON.stringify({ type: 'chat:message', data: chatMsg });
    for (const client of this.wss.clients) {
      if (client.readyState === 1) {
        client.send(payload);
      }
    }
  }

  public broadcastOffersUpdate(): void {
    if (!this.wss) return;
    const payload = JSON.stringify({ type: 'offers:update' });
    for (const client of this.wss.clients) {
      if (client.readyState === 1) {
        client.send(payload);
      }
    }
  }

  public broadcastNotificationsUpdate(): void {
    if (!this.wss) return;
    const payload = JSON.stringify({ type: 'notifications:update' });
    for (const client of this.wss.clients) {
      if (client.readyState === 1) {
        client.send(payload);
      }
    }
  }

  public notifyWalletBalance(userId: string, balance: number): void {
    this.sendBalanceUpdateToUser(userId, balance);
  }

  private sendBalanceUpdateToUser(
    userId: string,
    balance: number,
    cashoutInfo?: { betId: string; payout: number; multiplier: number }
  ): void {
    if (!this.wss) return;
    const msg = JSON.stringify({
      type: 'wallet:update',
      userId,
      balance,
      cashoutInfo,
    });
    for (const client of this.wss.clients) {
      const tagged = client as WebSocket & { userId?: string };
      if (client.readyState === 1 && tagged.userId === userId) {
        client.send(msg);
      }
    }
  }

  private sendDemoBalanceUpdateToUser(
    userId: string,
    demoBalance: number,
    cashoutInfo?: { betId: string; payout: number; multiplier: number }
  ): void {
    if (!this.wss) return;
    const msg = JSON.stringify({
      type: 'demo:wallet:update',
      userId,
      demoBalance,
      cashoutInfo,
    });
    for (const client of this.wss.clients) {
      const tagged = client as WebSocket & { userId?: string };
      if (client.readyState === 1 && tagged.userId === userId) {
        client.send(msg);
      }
    }
  }

  private sendDemoBetsToUser(userId: string): void {
    if (!this.wss) return;
    const msg = JSON.stringify({
      type: 'demo:bets:update',
      userId,
      demoBets: this.getUserDemoBets(userId),
    });
    for (const client of this.wss.clients) {
      const tagged = client as WebSocket & { userId?: string };
      if (client.readyState === 1 && tagged.userId === userId) {
        client.send(msg);
      }
    }
  }

  private broadcastPublicState(): void {
    if (!this.wss) return;
    const payload = JSON.stringify({
      type: 'game:state',
      data: this.getPublicSnapshot(),
    });
    for (const client of this.wss.clients) {
      if (client.readyState === 1) {
        client.send(payload);
      }
    }
  }

  private sendAdminPredictions(ws: WebSocket): void {
    if (ws.readyState === 1) {
      ws.send(
        JSON.stringify({
          type: 'admin:predictions',
          data: this.getAdminPredictions(),
        })
      );
    }
  }

  private broadcastAdminPredictions(): void {
    const payload = JSON.stringify({
      type: 'admin:predictions',
      data: this.getAdminPredictions(),
    });
    for (const ws of this.adminClients) {
      if (ws.readyState === 1) {
        ws.send(payload);
      } else {
        this.adminClients.delete(ws);
      }
    }
  }
}

export const aviatorEngine = new AviatorEngine();
