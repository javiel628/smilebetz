import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import path from 'node:path';

const dbPath = path.resolve(process.cwd(), 'betkenya.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export interface VipTierInfo {
  tier: 'Bronze' | 'Silver' | 'Gold' | 'VIP Platinum';
  minWagered: number;
  nextTier: string | null;
  nextTierMin: number | null;
  cashbackRate: number;
  spinMultiplier: number;
}

export const VIP_TIERS: VipTierInfo[] = [
  { tier: 'Bronze', minWagered: 0, nextTier: 'Silver', nextTierMin: 5000, cashbackRate: 0.02, spinMultiplier: 1.0 },
  { tier: 'Silver', minWagered: 5000, nextTier: 'Gold', nextTierMin: 25000, cashbackRate: 0.04, spinMultiplier: 1.25 },
  { tier: 'Gold', minWagered: 25000, nextTier: 'VIP Platinum', nextTierMin: 100000, cashbackRate: 0.07, spinMultiplier: 1.5 },
  { tier: 'VIP Platinum', minWagered: 100000, nextTier: null, nextTierMin: null, cashbackRate: 0.1, spinMultiplier: 2.0 },
];

export function computeVipTier(totalWagered: number): VipTierInfo {
  let matched = VIP_TIERS[0];
  for (const t of VIP_TIERS) {
    if (totalWagered >= t.minWagered) {
      matched = t;
    }
  }
  return matched;
}

export interface PlatformSettings {
  withdrawAutoLimit: number;
  firstDepositBonusPct: number;
  firstDepositBonusCap: number;
  firstDepositMin: number;
  referralDepositBonus: number;
  referralBetCommissionPct: number;
}

export function getPlatformSettings(): PlatformSettings {
  const rows = db.prepare(`SELECT key, value FROM platform_settings`).all() as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const num = (key: string, fallback: number) => {
    const v = Number(map.get(key));
    return Number.isFinite(v) ? v : fallback;
  };
  return {
    withdrawAutoLimit: num('withdraw_auto_limit', 5000),
    firstDepositBonusPct: num('first_deposit_bonus_pct', 100),
    firstDepositBonusCap: num('first_deposit_bonus_cap', 5000),
    firstDepositMin: Math.max(100, num('first_deposit_min', 100)),
    referralDepositBonus: num('referral_deposit_bonus', 50),
    referralBetCommissionPct: num('referral_bet_commission_pct', 2),
  };
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      phone TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'player',
      status TEXT NOT NULL DEFAULT 'active',
      balance REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      last_active_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rounds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      round_code TEXT UNIQUE NOT NULL,
      crash_point REAL NOT NULL,
      server_seed TEXT NOT NULL,
      seed_hash TEXT NOT NULL,
      total_staked REAL NOT NULL DEFAULT 0,
      total_payout REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bets (
      id TEXT PRIMARY KEY,
      round_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      panel_index INTEGER NOT NULL,
      stake REAL NOT NULL,
      auto_cashout REAL,
      cashout_multiplier REAL,
      payout REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      amount REAL NOT NULL,
      phone TEXT,
      checkout_request_id TEXT,
      merchant_request_id TEXT,
      mpesa_receipt TEXT,
      mode TEXT NOT NULL DEFAULT 'MPESA_STK_PRODUCTION',
      status TEXT NOT NULL DEFAULT 'PENDING',
      note TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target_user_id TEXT,
      details TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      message TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'chat',
      rain_amount REAL NOT NULL DEFAULT 0,
      rain_slots INTEGER NOT NULL DEFAULT 0,
      rain_remaining_slots INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rain_claims (
      rain_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      amount REAL NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (rain_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS offers (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      image_url TEXT NOT NULL,
      cta_label TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS promo_codes (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      bonus_amount REAL NOT NULL,
      max_uses INTEGER NOT NULL DEFAULT 100,
      uses_count INTEGER NOT NULL DEFAULT 0,
      min_deposit REAL NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS promo_redemptions (
      promo_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      amount REAL NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (promo_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS showcase_wins (
      id TEXT PRIMARY KEY,
      round_id INTEGER NOT NULL,
      username TEXT NOT NULL,
      stake REAL NOT NULL,
      cashout_multiplier REAL NOT NULL,
      payout REAL NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS referral_rewards (
      id TEXT PRIMARY KEY,
      inviter_id TEXT NOT NULL,
      referred_user_id TEXT NOT NULL,
      reward_type TEXT NOT NULL,
      amount REAL NOT NULL,
      note TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_spins (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      base_prize REAL NOT NULL,
      vip_multiplier REAL NOT NULL,
      final_prize REAL NOT NULL,
      segment_index INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cashback_claims (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      tier TEXT NOT NULL,
      loss_amount REAL NOT NULL,
      rate REAL NOT NULL,
      amount REAL NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tournaments (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      cadence TEXT NOT NULL,
      prize_pool REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      starts_at INTEGER NOT NULL,
      ends_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tournament_entries (
      tournament_id TEXT NOT NULL,
      participant_id TEXT NOT NULL,
      username TEXT NOT NULL,
      points INTEGER NOT NULL DEFAULT 0,
      best_multiplier REAL NOT NULL DEFAULT 0,
      is_bot INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (tournament_id, participant_id)
    );

    CREATE TABLE IF NOT EXISTS player_notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'info',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      subject TEXT NOT NULL,
      category TEXT NOT NULL,
      reference_code TEXT,
      status TEXT NOT NULL DEFAULT 'OPEN',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS ticket_messages (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (ticket_id) REFERENCES support_tickets(id)
    );
  `);

  const betCols = db.prepare(`PRAGMA table_info(bets)`).all() as Array<{ name: string }>;
  const colNames = new Set(betCols.map((c) => c.name));
  if (!colNames.has('half_cashed_out')) {
    db.exec(`ALTER TABLE bets ADD COLUMN half_cashed_out INTEGER NOT NULL DEFAULT 0`);
  }
  if (!colNames.has('partial_payout')) {
    db.exec(`ALTER TABLE bets ADD COLUMN partial_payout REAL NOT NULL DEFAULT 0`);
  }

  const userCols = db.prepare(`PRAGMA table_info(users)`).all() as Array<{ name: string }>;
  const userColNames = new Set(userCols.map((c) => c.name));
  if (!userColNames.has('invite_code')) {
    db.exec(`ALTER TABLE users ADD COLUMN invite_code TEXT`);
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_invite_code ON users(invite_code)`);
  }
  if (!userColNames.has('referred_by')) {
    db.exec(`ALTER TABLE users ADD COLUMN referred_by TEXT`);
  }
  if (!userColNames.has('referral_earnings')) {
    db.exec(`ALTER TABLE users ADD COLUMN referral_earnings REAL NOT NULL DEFAULT 0`);
  }
  if (!userColNames.has('unclaimed_commission')) {
    db.exec(`ALTER TABLE users ADD COLUMN unclaimed_commission REAL NOT NULL DEFAULT 0`);
  }
  if (!userColNames.has('last_cashback_at')) {
    db.exec(`ALTER TABLE users ADD COLUMN last_cashback_at INTEGER NOT NULL DEFAULT 0`);
  }
  if (!userColNames.has('demo_balance')) {
    db.exec(`ALTER TABLE users ADD COLUMN demo_balance REAL NOT NULL DEFAULT 100000`);
  }

  // Backfill invite codes for any existing users without one
  const usersWithoutCode = db.prepare(`SELECT id FROM users WHERE invite_code IS NULL OR invite_code = ''`).all() as Array<{ id: string }>;
  const setInviteStmt = db.prepare(`UPDATE users SET invite_code = ? WHERE id = ?`);
  for (const u of usersWithoutCode) {
    setInviteStmt.run(generateUniqueInviteCode(), u.id);
  }

  // Seed default platform settings if missing
  const defaultSettings: Array<[string, string]> = [
    ['withdraw_auto_limit', '5000'],
    ['first_deposit_bonus_pct', '100'],
    ['first_deposit_bonus_cap', '5000'],
    ['first_deposit_min', '100'],
    ['referral_deposit_bonus', '50'],
    ['referral_bet_commission_pct', '2'],
  ];
  const insertSetting = db.prepare(
    `INSERT OR IGNORE INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?)`
  );
  const nowTs = Date.now();
  for (const [k, v] of defaultSettings) {
    insertSetting.run(k, v, nowTs);
  }

  const countRow = db.prepare('SELECT COUNT(*) as count FROM rounds').get() as { count: number };
  if (countRow.count === 0) {
    const seedCrashPoints = [1.84, 3.42, 1.12, 8.75, 2.19, 1.05, 14.62, 1.56, 2.88, 4.15, 1.31, 6.24, 1.92, 2.47];
    const insertRound = db.prepare(`
      INSERT INTO rounds (round_code, crash_point, server_seed, seed_hash, total_staked, total_payout, created_at)
      VALUES (?, ?, ?, ?, 0, 0, ?)
    `);
    const baseTime = Date.now() - seedCrashPoints.length * 25000;
    const insertMany = db.transaction(() => {
      seedCrashPoints.forEach((cp, idx) => {
        const seed = crypto.randomBytes(24).toString('hex');
        const hash = crypto.createHash('sha256').update(seed).digest('hex');
        const code = `BK-${1001 + idx}`;
        insertRound.run(code, cp, seed, hash, baseTime + idx * 25000);
      });
    });
    insertMany();
  }

  // Ensure designated owner admin account has admin role if already registered
  db.prepare(`UPDATE users SET role = 'admin' WHERE email = ? AND phone = ?`).run(
    DESIGNATED_ADMIN_EMAIL,
    DESIGNATED_ADMIN_PHONE
  );

  // Seed consistent realistic Top Wins leaderboard (deterministic, not shuffled)
  const winsCountRow = db.prepare('SELECT COUNT(*) as count FROM showcase_wins').get() as { count: number };
  if (winsCountRow.count === 0) {
    const now = Date.now();
    const hour = 1000 * 60 * 60;
    const day = hour * 24;
    const realisticWins = [
      { id: 'sw_01', roundId: 1014, username: 'Brian Mwangi', stake: 2500, mult: 24.80, ageMs: hour * 2 },
      { id: 'sw_02', roundId: 1011, username: 'Faith Wanjiku', stake: 5000, mult: 11.45, ageMs: hour * 4 },
      { id: 'sw_03', roundId: 1008, username: 'Kevin Ochieng', stake: 1500, mult: 36.20, ageMs: hour * 6 },
      { id: 'sw_04', roundId: 1012, username: 'Mercy Chebet', stake: 4000, mult: 12.10, ageMs: hour * 9 },
      { id: 'sw_05', roundId: 1005, username: 'Dennis Kiprop', stake: 1200, mult: 34.50, ageMs: hour * 14 },
      { id: 'sw_06', roundId: 1009, username: 'Sharon Muthoni', stake: 3000, mult: 9.85, ageMs: day * 2 },
      { id: 'sw_07', roundId: 1004, username: 'Victor Njoroge', stake: 800, mult: 48.10, ageMs: day * 2 + hour * 5 },
      { id: 'sw_08', roundId: 1010, username: 'Grace Akinyi', stake: 2000, mult: 14.30, ageMs: day * 3 },
      { id: 'sw_09', roundId: 1003, username: 'Collins Mutua', stake: 1000, mult: 22.60, ageMs: day * 4 },
      { id: 'sw_10', roundId: 1007, username: 'Amina Hassan', stake: 3500, mult: 7.40, ageMs: day * 4 + hour * 8 },
      { id: 'sw_11', roundId: 1002, username: 'Ian Kamau', stake: 500, mult: 41.25, ageMs: day * 5 },
      { id: 'sw_12', roundId: 1006, username: 'Beatrice Nyambura', stake: 1800, mult: 10.75, ageMs: day * 9 },
      { id: 'sw_13', roundId: 1001, username: 'Samuel Kiptoo', stake: 2200, mult: 8.90, ageMs: day * 11 },
      { id: 'sw_14', roundId: 1013, username: 'Lydia Wambui', stake: 600, mult: 29.40, ageMs: day * 14 },
      { id: 'sw_15', roundId: 1015, username: 'Patrick Otieno', stake: 1400, mult: 11.20, ageMs: day * 16 },
    ];
    const insertWin = db.prepare(`
      INSERT INTO showcase_wins (id, round_id, username, stake, cashout_multiplier, payout, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const insertWinsTx = db.transaction(() => {
      for (const w of realisticWins) {
        insertWin.run(
          w.id,
          w.roundId,
          w.username,
          w.stake,
          w.mult,
          Number((w.stake * w.mult).toFixed(2)),
          now - w.ageMs
        );
      }
    });
    insertWinsTx();
  }

  // Seed initial realistic withdrawal notices in live chat if none exist yet
  const wdCountRow = db
    .prepare(`SELECT COUNT(*) as count FROM chat_messages WHERE kind = 'withdrawal'`)
    .get() as { count: number };
  if (wdCountRow.count === 0) {
    const now = Date.now();
    const initialNotices = [
      { id: 'wd_seed_1', name: 'Mercy Chebet', amount: 3400, ageMs: 180000 },
      { id: 'wd_seed_2', name: 'Kevin Ochieng', amount: 12500, ageMs: 120000 },
      { id: 'wd_seed_3', name: 'Faith Wanjiku', amount: 1850, ageMs: 65000 },
      { id: 'wd_seed_4', name: 'Brian Mwangi', amount: 7200, ageMs: 25000 },
    ];
    const insertChat = db.prepare(`
      INSERT INTO chat_messages (id, user_id, username, message, kind, rain_amount, rain_slots, rain_remaining_slots, created_at)
      VALUES (?, 'system', ?, ?, 'withdrawal', ?, 0, 0, ?)
    `);
    for (const item of initialNotices) {
      insertChat.run(
        item.id,
        item.name,
        `Withdrew KES ${item.amount.toLocaleString('en-KE')} via M-Pesa`,
        item.amount,
        now - item.ageMs
      );
    }
  }

  // Seed active Tournaments if none exist
  const tournCount = db.prepare(`SELECT COUNT(*) as count FROM tournaments`).get() as { count: number };
  if (tournCount.count === 0) {
    const now = Date.now();
    const day = 1000 * 60 * 60 * 24;
    const insertTourn = db.prepare(`
      INSERT INTO tournaments (id, title, cadence, prize_pool, status, starts_at, ends_at, created_at)
      VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, ?)
    `);
    const insertEntry = db.prepare(`
      INSERT INTO tournament_entries (tournament_id, participant_id, username, points, best_multiplier, is_bot, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?)
    `);

    const seedTx = db.transaction(() => {
      insertTourn.run('trn_weekly_main', 'Aviator High-Flyer Weekly Race', 'Weekly', 25000, now - day * 2, now + day * 5, now);
      insertTourn.run('trn_daily_sprint', 'Daily Multiplier Sprint', 'Daily', 5000, now - 1000 * 60 * 60 * 6, now + 1000 * 60 * 60 * 18, now);

      const weeklyBots = [
        { id: 'bot_1', name: 'Brian Mwangi', pts: 1840, mult: 24.8 },
        { id: 'bot_2', name: 'Faith Wanjiku', pts: 1590, mult: 14.3 },
        { id: 'bot_3', name: 'Kevin Ochieng', pts: 1320, mult: 36.2 },
        { id: 'bot_4', name: 'Mercy Chebet', pts: 1110, mult: 12.1 },
        { id: 'bot_5', name: 'Dennis Kiprop', pts: 940, mult: 34.5 },
        { id: 'bot_6', name: 'Sharon Muthoni', pts: 780, mult: 9.85 },
        { id: 'bot_7', name: 'Victor Njoroge', pts: 620, mult: 48.1 },
      ];
      for (const b of weeklyBots) {
        insertEntry.run('trn_weekly_main', b.id, b.name, b.pts, b.mult, now);
      }

      const dailyBots = [
        { id: 'bot_d1', name: 'Grace Akinyi', pts: 490, mult: 18.4 },
        { id: 'bot_d2', name: 'Collins Mutua', pts: 410, mult: 22.6 },
        { id: 'bot_d3', name: 'Amina Hassan', pts: 340, mult: 11.2 },
        { id: 'bot_d4', name: 'Ian Kamau', pts: 265, mult: 15.8 },
        { id: 'bot_d5', name: 'Lydia Wambui', pts: 190, mult: 8.9 },
      ];
      for (const b of dailyBots) {
        insertEntry.run('trn_daily_sprint', b.id, b.name, b.pts, b.mult, now);
      }
    });
    seedTx();
  }
}

export function generateUniqueInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 20; attempt++) {
    const bytes = crypto.randomBytes(6);
    let code = 'BK';
    for (let i = 0; i < 6; i++) {
      code += chars[bytes[i] % chars.length];
    }
    const exists = db.prepare('SELECT 1 FROM users WHERE invite_code = ?').get(code);
    if (!exists) return code;
  }
  return `BK${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export const DESIGNATED_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'jk1754828@gmail.com').trim().toLowerCase();
export const DESIGNATED_ADMIN_PHONE = (process.env.ADMIN_PHONE || '254797856232').trim();

export interface DbUser {
  id: string;
  full_name: string;
  phone: string;
  email: string;
  password_hash: string;
  role: 'player' | 'admin';
  status: 'active' | 'suspended';
  balance: number;
  demo_balance?: number;
  invite_code?: string | null;
  referred_by?: string | null;
  referral_earnings?: number;
  unclaimed_commission?: number;
  last_cashback_at?: number;
  created_at: number;
  last_active_at: number;
}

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

export function toPublicUser(u: DbUser): PublicUser {
  const invitedRow = db
    .prepare('SELECT COUNT(*) as count FROM users WHERE referred_by = ?')
    .get(u.id) as { count: number };
  const wagerRow = db
    .prepare(`SELECT COALESCE(SUM(stake), 0) as total FROM bets WHERE user_id = ?`)
    .get(u.id) as { total: number };
  const vip = computeVipTier(wagerRow?.total ?? 0);

  let inviteCode = u.invite_code || '';
  if (!inviteCode) {
    inviteCode = generateUniqueInviteCode();
    db.prepare('UPDATE users SET invite_code = ? WHERE id = ?').run(inviteCode, u.id);
  }
  return {
    id: u.id,
    fullName: u.full_name,
    phone: u.phone,
    email: u.email,
    role: u.role,
    status: u.status,
    balance: Number(u.balance.toFixed(2)),
    demoBalance: Number((u.demo_balance ?? 100000).toFixed(2)),
    inviteCode,
    invitedCount: invitedRow?.count ?? 0,
    referralEarnings: Number((u.referral_earnings ?? 0).toFixed(2)),
    unclaimedCommission: Number((u.unclaimed_commission ?? 0).toFixed(2)),
    vipTier: vip.tier,
    createdAt: u.created_at,
    lastActiveAt: u.last_active_at,
  };
}
