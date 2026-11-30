import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer, type WebSocket } from 'ws';
import { aviatorEngine } from './server/aviatorEngine.ts';
import {
  type AuthenticatedRequest,
  hashPassword,
  normalizeKenyanPhone,
  requireAdmin,
  requireAuth,
  signToken,
  verifyPassword,
  verifyToken,
} from './server/auth.ts';
import {
  getMpesaEnvMode,
  initiateB2CPayout,
  initiateStkPush,
  isB2cConfigured,
  isDarajaConfigured,
  queryStkPushStatus,
} from './server/daraja.ts';
import {
  computeVipTier,
  db,
  type DbUser,
  DESIGNATED_ADMIN_EMAIL,
  DESIGNATED_ADMIN_PHONE,
  generateUniqueInviteCode,
  getPlatformSettings,
  initDatabase,
  toPublicUser,
  VIP_TIERS,
} from './server/db.ts';

initDatabase();

function applyCompletedDepositPerks(
  userId: string,
  depositAmount: number,
  now: number
): { firstDepositBonus: number } {
  const settings = getPlatformSettings();
  let firstDepositBonus = 0;

  const user = db
    .prepare('SELECT id, full_name, phone, referred_by FROM users WHERE id = ?')
    .get(userId) as { id: string; full_name: string; phone: string; referred_by: string | null } | undefined;
  if (!user) return { firstDepositBonus: 0 };

  const depAgg = db
    .prepare(
      `SELECT COUNT(*) as cnt, COALESCE(SUM(amount), 0) as total
       FROM transactions
       WHERE user_id = ? AND type = 'DEPOSIT_MPESA' AND status = 'COMPLETED'`
    )
    .get(userId) as { cnt: number; total: number };

  // 1. Custom First Deposit Bonus Rule
  if (
    depAgg.cnt === 1 &&
    settings.firstDepositBonusPct > 0 &&
    depositAmount >= settings.firstDepositMin
  ) {
    const rawBonus = Math.round(depositAmount * (settings.firstDepositBonusPct / 100) * 100) / 100;
    firstDepositBonus = Math.min(settings.firstDepositBonusCap, rawBonus);
    if (firstDepositBonus > 0) {
      db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(firstDepositBonus, userId);
      db.prepare(
        `INSERT INTO transactions (id, user_id, type, amount, phone, checkout_request_id, merchant_request_id, mpesa_receipt, mode, status, note, created_at, updated_at)
         VALUES (?, ?, 'PROMO_BONUS', ?, ?, NULL, NULL, ?, 'BONUS', 'COMPLETED', ?, ?, ?)`
      ).run(
        `tx_${crypto.randomBytes(8).toString('hex')}`,
        userId,
        firstDepositBonus,
        user.phone,
        `WELCOME${Math.round(settings.firstDepositBonusPct)}`,
        `First Deposit Bonus (${settings.firstDepositBonusPct}%)`,
        now,
        now
      );
      db.prepare(
        `INSERT INTO player_notifications (id, user_id, title, message, kind, is_read, created_at)
         VALUES (?, ?, ?, ?, 'bonus', 0, ?)`
      ).run(
        `ntf_${crypto.randomBytes(6).toString('hex')}`,
        userId,
        'First Deposit Bonus Credited',
        `You received a KES ${firstDepositBonus.toLocaleString('en-KE')} welcome match bonus on your first M-Pesa deposit!`,
        now
      );
    }
  }

  // 2. Referral Qualifying Deposit Bonus for inviter (triggers once when referred user has KES 200+ deposits)
  if (user.referred_by && depAgg.total >= 200 && settings.referralDepositBonus > 0) {
    const alreadyRewarded = db
      .prepare(
        `SELECT 1 FROM referral_rewards WHERE referred_user_id = ? AND reward_type = 'FIRST_DEPOSIT' LIMIT 1`
      )
      .get(userId);
    if (!alreadyRewarded) {
      const refBonus = settings.referralDepositBonus;
      db.prepare(
        `INSERT INTO referral_rewards (id, inviter_id, referred_user_id, reward_type, amount, note, created_at)
         VALUES (?, ?, ?, 'FIRST_DEPOSIT', ?, ?, ?)`
      ).run(
        `refr_${crypto.randomBytes(6).toString('hex')}`,
        user.referred_by,
        userId,
        refBonus,
        `Qualifying deposit by ${user.full_name}`,
        now
      );
      db.prepare(
        `UPDATE users
         SET referral_earnings = referral_earnings + ?, unclaimed_commission = unclaimed_commission + ?
         WHERE id = ?`
      ).run(refBonus, refBonus, user.referred_by);
      db.prepare(
        `INSERT INTO player_notifications (id, user_id, title, message, kind, is_read, created_at)
         VALUES (?, ?, ?, ?, 'referral', 0, ?)`
      ).run(
        `ntf_${crypto.randomBytes(6).toString('hex')}`,
        user.referred_by,
        'Referral Bonus Earned',
        `${user.full_name} made a qualifying deposit! Claim KES ${refBonus.toLocaleString('en-KE')} in Account Settings.`,
        now
      );
    }
  }

  return { firstDepositBonus };
}

const offersUploadDir = path.resolve(process.cwd(), 'uploads', 'offers');
fs.mkdirSync(offersUploadDir, { recursive: true });

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '6mb' }));

// Safely serve uploaded promotional offer images
app.get('/uploads/offers/:filename', (req, res) => {
  const filename = String(req.params.filename || '');
  if (!/^offer_[a-f0-9]{16}\.(png|jpg|jpeg|webp)$/.test(filename)) {
    res.status(404).end();
    return;
  }
  const resolved = path.resolve(offersUploadDir, filename);
  if (!resolved.startsWith(offersUploadDir + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).end();
    return;
  }
  res.sendFile(resolved);
});

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'BETKENYA' });
});

function verifyCallbackToken(req: express.Request): boolean {
  const expected = (process.env.MPESA_CALLBACK_SECRET || '').trim();
  if (!expected) return true;
  const provided = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (!provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function buildMpesaCallbackUrl(pathSuffix: string): string {
  const defaultOrigin =
    process.env.NODE_ENV === 'production' ? 'https://betkenya254.online' : 'http://localhost:3000';
  const appUrl = (process.env.APP_URL || defaultOrigin).replace(/\/$/, '');
  const secret = (process.env.MPESA_CALLBACK_SECRET || '').trim();
  const base = `${appUrl}${pathSuffix}`;
  return secret ? `${base}?token=${encodeURIComponent(secret)}` : base;
}

// Bootstrap status for M-Pesa & Admin setup
app.get('/api/auth/bootstrap-status', (_req, res) => {
  const row = db.prepare(`SELECT COUNT(*) as count FROM users WHERE role = 'admin'`).get() as { count: number };
  const envPasscodeConfigured = Boolean((process.env.ADMIN_PASSCODE || '').trim());
  res.json({
    hasAdmin: row.count > 0,
    envPasscodeConfigured,
    darajaConfigured: isDarajaConfigured(),
    b2cConfigured: isB2cConfigured(),
    mpesaEnvMode: getMpesaEnvMode(),
  });
});

// Register new account
app.post('/api/auth/register', (req, res) => {
  const { fullName, phone, email, password, inviteCode } = req.body as {
    fullName?: string;
    phone?: string;
    email?: string;
    password?: string;
    inviteCode?: string;
  };

  if (!fullName || fullName.trim().length < 2 || fullName.trim().length > 60) {
    res.status(400).json({ error: 'Full name must be between 2 and 60 characters.' });
    return;
  }
  const normalizedPhone = normalizeKenyanPhone(phone || '');
  if (!normalizedPhone) {
    res.status(400).json({ error: 'Enter a valid Kenyan M-Pesa phone number (e.g., 0712345678 or 254712345678).' });
    return;
  }
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  if (!password || password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Password must be at least 6 characters.' });
    return;
  }

  let referredBy: string | null = null;
  const cleanInvite = (inviteCode || '').trim().toUpperCase();
  if (cleanInvite) {
    const inviter = db
      .prepare('SELECT id FROM users WHERE UPPER(invite_code) = ?')
      .get(cleanInvite) as { id: string } | undefined;
    if (!inviter) {
      res.status(400).json({ error: 'Invitation code not found.' });
      return;
    }
    referredBy = inviter.id;
  }

  const existing = db
    .prepare('SELECT id FROM users WHERE phone = ? OR email = ?')
    .get(normalizedPhone, cleanEmail) as { id: string } | undefined;
  if (existing) {
    res.status(409).json({ error: 'An account with this phone number or email already exists.' });
    return;
  }

  const now = Date.now();
  const id = `usr_${crypto.randomBytes(8).toString('hex')}`;
  const passwordHash = hashPassword(password);
  const assignedRole: 'player' | 'admin' =
    cleanEmail === DESIGNATED_ADMIN_EMAIL && normalizedPhone === DESIGNATED_ADMIN_PHONE ? 'admin' : 'player';
  const myInviteCode = generateUniqueInviteCode();

  db.prepare(
    `INSERT INTO users (id, full_name, phone, email, password_hash, role, status, balance, invite_code, referred_by, created_at, last_active_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', 0, ?, ?, ?, ?)`
  ).run(id, fullName.trim(), normalizedPhone, cleanEmail, passwordHash, assignedRole, myInviteCode, referredBy, now, now);

  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as DbUser;
  const token = signToken(created.id, created.role);
  res.status(201).json({ token, user: toPublicUser(created) });
});

// Login with email or Kenyan phone
app.post('/api/auth/login', (req, res) => {
  const { identifier, password } = req.body as { identifier?: string; password?: string };
  if (!identifier || !password) {
    res.status(400).json({ error: 'Phone/email and password are required.' });
    return;
  }

  const rawId = identifier.trim();
  const maybePhone = normalizeKenyanPhone(rawId);
  let user = db
    .prepare('SELECT * FROM users WHERE email = ? OR phone = ?')
    .get(rawId.toLowerCase(), maybePhone || rawId) as DbUser | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }
  if (user.status === 'suspended') {
    res.status(403).json({ error: 'Account suspended. Contact BETKENYA support.' });
    return;
  }

  if (
    user.email === DESIGNATED_ADMIN_EMAIL &&
    user.phone === DESIGNATED_ADMIN_PHONE &&
    user.role !== 'admin'
  ) {
    db.prepare(`UPDATE users SET role = 'admin', last_active_at = ? WHERE id = ?`).run(Date.now(), user.id);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as DbUser;
  } else {
    db.prepare('UPDATE users SET last_active_at = ? WHERE id = ?').run(Date.now(), user.id);
  }

  const token = signToken(user.id, user.role);
  res.json({ token, user: toPublicUser(user) });
});

// Restricted admin verification endpoint (only for designated owner or ADMIN_PASSCODE)
app.post('/api/auth/admin-claim', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.authUser!;
  if (user.role === 'admin') {
    const token = signToken(user.id, 'admin');
    res.json({ token, user: toPublicUser(user) });
    return;
  }

  const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
  const { passcode } = req.body as { passcode?: string };

  const isDesignatedOwner =
    user.email === DESIGNATED_ADMIN_EMAIL && user.phone === DESIGNATED_ADMIN_PHONE;

  if (envPasscode) {
    const provided = (passcode || '').trim();
    const expectedHash = crypto.createHash('sha256').update(envPasscode).digest();
    const providedHash = crypto.createHash('sha256').update(provided).digest();
    if (!provided || !crypto.timingSafeEqual(expectedHash, providedHash)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
  } else if (!isDesignatedOwner) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  db.prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).run(user.id);
  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'ADMIN_VERIFIED', ?, ?, ?)`
  ).run(
    `log_${crypto.randomBytes(6).toString('hex')}`,
    user.id,
    user.id,
    'Designated administrator verified',
    Date.now()
  );

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as DbUser;
  const token = signToken(updated.id, 'admin');
  res.json({ token, user: toPublicUser(updated) });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: toPublicUser(req.authUser!) });
});

// Account Settings: Update profile details
app.patch('/api/account/profile', requireAuth, (req: AuthenticatedRequest, res) => {
  const { fullName, phone, email } = req.body as {
    fullName?: string;
    phone?: string;
    email?: string;
  };
  const user = req.authUser!;

  const cleanName = (fullName || '').trim();
  if (cleanName.length < 2 || cleanName.length > 60) {
    res.status(400).json({ error: 'Full name must be between 2 and 60 characters.' });
    return;
  }

  const normalizedPhone = normalizeKenyanPhone(phone || '');
  if (!normalizedPhone) {
    res.status(400).json({ error: 'Enter a valid Kenyan M-Pesa phone number.' });
    return;
  }

  const cleanEmail = (email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }

  const conflict = db
    .prepare('SELECT id FROM users WHERE (phone = ? OR email = ?) AND id != ?')
    .get(normalizedPhone, cleanEmail, user.id) as { id: string } | undefined;
  if (conflict) {
    res.status(409).json({ error: 'Phone number or email is already linked to another account.' });
    return;
  }

  db.prepare(`UPDATE users SET full_name = ?, phone = ?, email = ?, last_active_at = ? WHERE id = ?`).run(
    cleanName,
    normalizedPhone,
    cleanEmail,
    Date.now(),
    user.id
  );

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as DbUser;
  res.json({ user: toPublicUser(updated) });
});

// Account Settings: Change password
app.post('/api/account/password', requireAuth, (req: AuthenticatedRequest, res) => {
  const { currentPassword, newPassword } = req.body as {
    currentPassword?: string;
    newPassword?: string;
  };
  const user = req.authUser!;

  if (!currentPassword || !verifyPassword(currentPassword, user.password_hash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }
  if (!newPassword || newPassword.length < 6 || newPassword.length > 128) {
    res.status(400).json({ error: 'New password must be at least 6 characters.' });
    return;
  }

  const nextHash = hashPassword(newPassword);
  db.prepare(`UPDATE users SET password_hash = ?, last_active_at = ? WHERE id = ?`).run(
    nextHash,
    Date.now(),
    user.id
  );
  res.json({ ok: true });
});

// Account Settings: Personal invite code, commission stats & invited players
app.get('/api/account/invites', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = toPublicUser(req.authUser!);
  const settings = getPlatformSettings();
  const invited = db
    .prepare(
      `SELECT u.id, u.full_name as fullName, u.status, u.created_at as createdAt,
              COALESCE((
                SELECT SUM(r.amount) FROM referral_rewards r
                WHERE r.inviter_id = ? AND r.referred_user_id = u.id
              ), 0) as bonusEarned,
              EXISTS(
                SELECT 1 FROM referral_rewards r
                WHERE r.inviter_id = ? AND r.referred_user_id = u.id AND r.reward_type = 'FIRST_DEPOSIT'
              ) as depositQualified
       FROM users u
       WHERE u.referred_by = ?
       ORDER BY u.created_at DESC
       LIMIT 50`
    )
    .all(user.id, user.id, user.id) as Array<{
    id: string;
    fullName: string;
    status: string;
    createdAt: number;
    bonusEarned: number;
    depositQualified: number;
  }>;

  res.json({
    inviteCode: user.inviteCode,
    invitedCount: user.invitedCount,
    referralEarnings: user.referralEarnings,
    unclaimedCommission: user.unclaimedCommission,
    referralDepositBonus: settings.referralDepositBonus,
    referralBetCommissionPct: settings.referralBetCommissionPct,
    invites: invited.map((row) => ({
      id: row.id,
      fullName: row.fullName,
      status: row.status,
      createdAt: row.createdAt,
      bonusEarned: Number((row.bonusEarned || 0).toFixed(2)),
      depositQualified: Boolean(row.depositQualified),
    })),
  });
});

// Account Settings: Claim accumulated referral commission to wallet
app.post('/api/account/invites/claim', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const now = Date.now();
  let claimedAmount = 0;
  let newBalance = 0;

  try {
    const tx = db.transaction(() => {
      const row = db
        .prepare('SELECT unclaimed_commission, phone FROM users WHERE id = ?')
        .get(userId) as { unclaimed_commission: number; phone: string } | undefined;
      const available = Math.floor((row?.unclaimed_commission ?? 0) * 100) / 100;
      if (available < 20) {
        throw new Error('MIN_CLAIM');
      }
      claimedAmount = available;
      db.prepare('UPDATE users SET unclaimed_commission = 0, balance = balance + ? WHERE id = ?').run(
        claimedAmount,
        userId
      );
      const upd = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId) as { balance: number };
      newBalance = Number(upd.balance.toFixed(2));
      db.prepare(
        `INSERT INTO transactions (id, user_id, type, amount, phone, checkout_request_id, merchant_request_id, mpesa_receipt, mode, status, note, created_at, updated_at)
         VALUES (?, ?, 'PROMO_BONUS', ?, ?, NULL, NULL, ?, 'REFERRAL', 'COMPLETED', 'Referral Commission Claim', ?, ?)`
      ).run(
        `tx_${crypto.randomBytes(8).toString('hex')}`,
        userId,
        claimedAmount,
        row!.phone,
        `REF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        now,
        now
      );
    });
    tx();
  } catch (err) {
    if (err instanceof Error && err.message === 'MIN_CLAIM') {
      res.status(400).json({ error: 'Minimum KES 20 unclaimed commission required to claim.' });
      return;
    }
    res.status(500).json({ error: 'Could not claim referral commission.' });
    return;
  }

  res.json({ claimedAmount, balance: newBalance });
});

// Public game state snapshot
app.get('/api/game/state', (_req, res) => {
  res.json(aviatorEngine.getPublicSnapshot());
});

// Public hot/cold statistics & recent round trends
app.get('/api/game/stats', (_req, res) => {
  res.json(aviatorEngine.getFlightStats());
});

// Place bet
app.post('/api/game/bet', requireAuth, (req: AuthenticatedRequest, res) => {
  const { panelIndex, stake, autoCashout } = req.body as {
    panelIndex?: number;
    stake?: number;
    autoCashout?: number | null;
  };
  const result = aviatorEngine.placeBet(
    req.authUser!,
    Number(panelIndex),
    Number(stake),
    autoCashout === null || autoCashout === undefined || autoCashout === 0 ? null : Number(autoCashout)
  );
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json(result);
});

// Cancel queued/waiting bet
app.post('/api/game/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
  const { panelIndex } = req.body as { panelIndex?: number };
  const result = aviatorEngine.cancelBet(req.authUser!.id, Number(panelIndex));
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json(result);
});

// Manual cashout
app.post('/api/game/cashout', requireAuth, (req: AuthenticatedRequest, res) => {
  const { panelIndex } = req.body as { panelIndex?: number };
  const result = aviatorEngine.executeCashout(req.authUser!.id, Number(panelIndex));
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json(result);
});

// 50% Half Cashout
app.post('/api/game/cashout-half', requireAuth, (req: AuthenticatedRequest, res) => {
  const { panelIndex } = req.body as { panelIndex?: number };
  const result = aviatorEngine.executeHalfCashout(req.authUser!.id, Number(panelIndex));
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json(result);
});

// ================= DEMO PLAY ROUTES (KES 100,000 NON-WITHDRAWABLE PRACTICE BALANCE) =================

app.get('/api/demo/state', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({
    demoBalance: Number((req.authUser!.demo_balance ?? 100000).toFixed(2)),
    demoBets: aviatorEngine.getUserDemoBets(req.authUser!.id),
  });
});

app.post('/api/demo/reset', requireAuth, (req: AuthenticatedRequest, res) => {
  const demoBalance = aviatorEngine.resetDemoBalance(req.authUser!.id);
  res.json({ demoBalance });
});

app.post('/api/demo/bet', requireAuth, (req: AuthenticatedRequest, res) => {
  const { panelIndex, stake, autoCashout } = req.body as {
    panelIndex?: number;
    stake?: number;
    autoCashout?: number | null;
  };
  const result = aviatorEngine.placeDemoBet(
    req.authUser!,
    Number(panelIndex),
    Number(stake),
    autoCashout === null || autoCashout === undefined || autoCashout === 0 ? null : Number(autoCashout)
  );
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json(result);
});

app.post('/api/demo/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
  const { panelIndex } = req.body as { panelIndex?: number };
  const result = aviatorEngine.cancelDemoBet(req.authUser!.id, Number(panelIndex));
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json(result);
});

app.post('/api/demo/cashout', requireAuth, (req: AuthenticatedRequest, res) => {
  const { panelIndex } = req.body as { panelIndex?: number };
  const result = aviatorEngine.executeDemoCashout(req.authUser!.id, Number(panelIndex));
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json(result);
});

app.post('/api/demo/cashout-half', requireAuth, (req: AuthenticatedRequest, res) => {
  const { panelIndex } = req.body as { panelIndex?: number };
  const result = aviatorEngine.executeDemoHalfCashout(req.authUser!.id, Number(panelIndex));
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json(result);
});

// User's bet history
app.get('/api/game/my-bets', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(
      `SELECT id, round_id as roundId, panel_index as panelIndex, stake, auto_cashout as autoCashout,
              cashout_multiplier as cashoutMultiplier, payout, status, created_at as createdAt
       FROM bets WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`
    )
    .all(req.authUser!.id);
  res.json({ bets: rows });
});

// Top Wins & Biggest Multipliers Leaderboard (deterministic, not shuffled)
app.get('/api/game/top-wins', (req, res) => {
  const period = req.query.period === 'day' ? 'day' : req.query.period === 'week' ? 'week' : 'all';
  const since =
    period === 'day'
      ? Date.now() - 1000 * 60 * 60 * 24
      : period === 'week'
        ? Date.now() - 1000 * 60 * 60 * 24 * 7
        : 0;

  const topPayouts = db
    .prepare(
      `SELECT id, roundId, username, stake, cashoutMultiplier, payout, createdAt
       FROM (
         SELECT id, round_id as roundId, username, stake, cashout_multiplier as cashoutMultiplier, payout, created_at as createdAt
         FROM bets
         WHERE status = 'CASHED_OUT' AND payout > 0 AND created_at >= ?
         UNION ALL
         SELECT id, round_id as roundId, username, stake, cashout_multiplier as cashoutMultiplier, payout, created_at as createdAt
         FROM showcase_wins
         WHERE created_at >= ?
       )
       ORDER BY payout DESC, createdAt DESC
       LIMIT 15`
    )
    .all(since, since);

  const topMultipliers = db
    .prepare(
      `SELECT id, roundId, username, stake, cashoutMultiplier, payout, createdAt
       FROM (
         SELECT id, round_id as roundId, username, stake, cashout_multiplier as cashoutMultiplier, payout, created_at as createdAt
         FROM bets
         WHERE status = 'CASHED_OUT' AND cashout_multiplier IS NOT NULL AND created_at >= ?
         UNION ALL
         SELECT id, round_id as roundId, username, stake, cashout_multiplier as cashoutMultiplier, payout, created_at as createdAt
         FROM showcase_wins
         WHERE created_at >= ?
       )
       ORDER BY cashoutMultiplier DESC, payout DESC
       LIMIT 15`
    )
    .all(since, since);

  res.json({ topPayouts, topMultipliers });
});

// Live Chat & Rain Promos
app.get('/api/chat/messages', (req, res) => {
  const header = req.headers.authorization;
  let viewerId: string | null = null;
  if (header && header.startsWith('Bearer ')) {
    const payload = verifyToken(header.slice(7).trim());
    if (payload) viewerId = payload.sub;
  }

  const messages = db
    .prepare(`SELECT * FROM chat_messages ORDER BY created_at DESC LIMIT 45`)
    .all()
    .reverse() as Array<{
    id: string;
    user_id: string;
    username: string;
    message: string;
    kind: string;
    rain_amount: number;
    rain_slots: number;
    rain_remaining_slots: number;
    created_at: number;
  }>;

  let claimedSet = new Set<string>();
  if (viewerId) {
    const claimed = db
      .prepare(`SELECT rain_id FROM rain_claims WHERE user_id = ?`)
      .all(viewerId) as Array<{ rain_id: string }>;
    claimedSet = new Set(claimed.map((c) => c.rain_id));
  }

  res.json({
    messages: messages.map((m) => ({
      ...m,
      claimedByMe: claimedSet.has(m.id),
    })),
  });
});

// Only Admin can send offers/announcements into Live Chat
app.post('/api/chat/send', requireAdmin, (req: AuthenticatedRequest, res) => {
  const raw = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const kind = req.body?.kind === 'offer' ? 'offer' : 'chat';
  if (!raw || raw.length > 250) {
    res.status(400).json({ error: 'Message must be between 1 and 250 characters.' });
    return;
  }

  const now = Date.now();
  const id = `msg_${crypto.randomBytes(6).toString('hex')}`;
  const senderName = 'BETKENYA Official';
  db.prepare(
    `INSERT INTO chat_messages (id, user_id, username, message, kind, rain_amount, rain_slots, rain_remaining_slots, created_at)
     VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?)`
  ).run(id, req.authUser!.id, senderName, raw, kind, now);

  const msgObj = {
    id,
    user_id: req.authUser!.id,
    username: senderName,
    message: raw,
    kind,
    rain_amount: 0,
    rain_slots: 0,
    rain_remaining_slots: 0,
    created_at: now,
  };
  aviatorEngine.broadcastChatEvent(msgObj);
  res.status(201).json({ message: msgObj });
});

app.post('/api/chat/rain/:id/claim', requireAuth, (req: AuthenticatedRequest, res) => {
  const rainId = String(req.params.id);
  const userId = req.authUser!.id;
  const now = Date.now();

  let claimedAmount = 0;
  let newBalance = 0;
  let remainingSlots = 0;

  try {
    const tx = db.transaction(() => {
      const depRow = db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) as totalDeposited
           FROM transactions
           WHERE user_id = ? AND type = 'DEPOSIT_MPESA' AND status = 'COMPLETED'`
        )
        .get(userId) as { totalDeposited: number };
      if ((depRow?.totalDeposited ?? 0) < 200) {
        throw new Error('DEPOSIT_REQUIRED');
      }

      const rain = db
        .prepare(`SELECT * FROM chat_messages WHERE id = ? AND kind = 'rain'`)
        .get(rainId) as { id: string; rain_amount: number; rain_remaining_slots: number } | undefined;
      if (!rain) {
        throw new Error('RAIN_NOT_FOUND');
      }
      if (rain.rain_remaining_slots <= 0) {
        throw new Error('RAIN_EMPTY');
      }
      const already = db
        .prepare(`SELECT 1 FROM rain_claims WHERE rain_id = ? AND user_id = ?`)
        .get(rainId, userId);
      if (already) {
        throw new Error('ALREADY_CLAIMED');
      }
      const upd = db
        .prepare(
          `UPDATE chat_messages SET rain_remaining_slots = rain_remaining_slots - 1 WHERE id = ? AND rain_remaining_slots > 0`
        )
        .run(rainId);
      if (upd.changes === 0) {
        throw new Error('RAIN_EMPTY');
      }
      db.prepare(`INSERT INTO rain_claims (rain_id, user_id, amount, created_at) VALUES (?, ?, ?, ?)`).run(
        rainId,
        userId,
        rain.rain_amount,
        now
      );
      db.prepare(`UPDATE users SET balance = balance + ? WHERE id = ?`).run(rain.rain_amount, userId);
      const u = db.prepare(`SELECT balance FROM users WHERE id = ?`).get(userId) as { balance: number };
      const r = db
        .prepare(`SELECT rain_remaining_slots FROM chat_messages WHERE id = ?`)
        .get(rainId) as { rain_remaining_slots: number };
      claimedAmount = rain.rain_amount;
      newBalance = Number(u.balance.toFixed(2));
      remainingSlots = r.rain_remaining_slots;
    });
    tx();
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'DEPOSIT_REQUIRED') {
      res.status(403).json({ error: 'Deposit KES 200+ to claim Rain bonuses.' });
      return;
    }
    if (code === 'ALREADY_CLAIMED') {
      res.status(409).json({ error: 'You have already claimed this Rain bonus.' });
      return;
    }
    if (code === 'RAIN_EMPTY') {
      res.status(400).json({ error: 'All Rain slots have been claimed!' });
      return;
    }
    res.status(404).json({ error: 'Rain bonus not found.' });
    return;
  }

  aviatorEngine.broadcastChatEvent({
    id: rainId,
    kind: 'rain_update',
    rain_remaining_slots: remainingSlots,
  });

  res.json({ amount: claimedAmount, balance: newBalance, remainingSlots });
});

app.post('/api/admin/rain', requireAdmin, (req: AuthenticatedRequest, res) => {
  const amountPerUser = Math.round(Number(req.body?.amountPerUser) * 100) / 100;
  const slots = Math.round(Number(req.body?.slots));
  if (!Number.isFinite(amountPerUser) || amountPerUser < 10 || amountPerUser > 10000) {
    res.status(400).json({ error: 'Amount per player must be between KES 10 and KES 10,000.' });
    return;
  }
  if (!Number.isFinite(slots) || slots < 1 || slots > 100) {
    res.status(400).json({ error: 'Slots must be between 1 and 100.' });
    return;
  }

  const now = Date.now();
  const id = `rain_${crypto.randomBytes(6).toString('hex')}`;
  const note = `KES ${amountPerUser.toFixed(0)} Free-Bet Rain (${slots} spots)`;
  db.prepare(
    `INSERT INTO chat_messages (id, user_id, username, message, kind, rain_amount, rain_slots, rain_remaining_slots, created_at)
     VALUES (?, ?, 'BETKENYA Promo', ?, 'rain', ?, ?, ?, ?)`
  ).run(id, req.authUser!.id, note, amountPerUser, slots, slots, now);

  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'ADMIN_RAIN_DROP', NULL, ?, ?)`
  ).run(`log_${crypto.randomBytes(6).toString('hex')}`, req.authUser!.id, note, now);

  const msgObj = {
    id,
    user_id: req.authUser!.id,
    username: 'BETKENYA Promo',
    message: note,
    kind: 'rain',
    rain_amount: amountPerUser,
    rain_slots: slots,
    rain_remaining_slots: slots,
    created_at: now,
  };
  aviatorEngine.broadcastChatEvent(msgObj);
  res.status(201).json({ rain: msgObj });
});

// Wallet: Initiate Live Safaricom M-Pesa STK Push deposit (KES 100 minimum)
app.post('/api/wallet/deposit/stkpush', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { phone, amount } = req.body as { phone?: string; amount?: number };
  const normalizedPhone = normalizeKenyanPhone(phone || req.authUser!.phone);
  if (!normalizedPhone) {
    res.status(400).json({ error: 'Valid Kenyan M-Pesa number required (2547XXXXXXXX).' });
    return;
  }
  const numericAmount = Math.round(Number(amount));
  if (!Number.isFinite(numericAmount) || numericAmount < 100 || numericAmount > 150000) {
    res.status(400).json({ error: 'Minimum M-Pesa deposit is KES 100 (max KES 150,000).' });
    return;
  }

  if (!isDarajaConfigured()) {
    res.status(503).json({
      error: 'M-Pesa deposits are currently unavailable while payment credentials are being configured.',
    });
    return;
  }

  const callbackUrl = buildMpesaCallbackUrl('/api/mpesa/callback');
  let stkResult;
  try {
    stkResult = await initiateStkPush({
      phone: normalizedPhone,
      amount: numericAmount,
      accountReference: `BETKENYA-${req.authUser!.id.slice(-6).toUpperCase()}`,
      transactionDesc: 'BETKENYA Aviator Deposit',
      callbackUrl,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to send M-Pesa prompt to your phone.';
    res.status(502).json({ error: message });
    return;
  }

  const now = Date.now();
  const txId = `tx_${crypto.randomBytes(8).toString('hex')}`;

  db.prepare(
    `INSERT INTO transactions (id, user_id, type, amount, phone, checkout_request_id, merchant_request_id, mpesa_receipt, mode, status, note, created_at, updated_at)
     VALUES (?, ?, 'DEPOSIT_MPESA', ?, ?, ?, ?, NULL, ?, 'PENDING', ?, ?, ?)`
  ).run(
    txId,
    req.authUser!.id,
    numericAmount,
    normalizedPhone,
    stkResult.checkoutRequestId,
    stkResult.merchantRequestId,
    stkResult.mode,
    stkResult.customerMessage,
    now,
    now
  );

  const txRow = db.prepare('SELECT * FROM transactions WHERE id = ?').get(txId);
  res.json({
    transaction: txRow,
    stkPush: stkResult,
  });
});

// Disabled fake/simulated PIN confirmation endpoint — real M-Pesa settlement only
app.post('/api/wallet/deposit/sandbox-confirm', requireAuth, (_req, res) => {
  res.status(410).json({
    error: 'Simulated M-Pesa confirmation is disabled. Confirm payment directly on your phone via M-Pesa.',
  });
});

// Wallet: Poll real-time M-Pesa STK Push deposit status (checks DB callback + live M-Pesa query)
app.get('/api/wallet/deposit/status/:checkoutRequestId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const checkoutRequestId = String(req.params.checkoutRequestId || '').trim();
  if (!checkoutRequestId) {
    res.status(400).json({ error: 'checkoutRequestId is required.' });
    return;
  }

  const txRow = db
    .prepare('SELECT * FROM transactions WHERE checkout_request_id = ? AND user_id = ? AND type = ?')
    .get(checkoutRequestId, req.authUser!.id, 'DEPOSIT_MPESA') as
    | { id: string; user_id: string; amount: number; status: string; mpesa_receipt: string | null; note: string | null }
    | undefined;

  if (!txRow) {
    res.status(404).json({ error: 'Deposit transaction not found.' });
    return;
  }

  let currentStatus = txRow.status;
  let mpesaReceipt = txRow.mpesa_receipt;
  let note = txRow.note;
  let firstDepositBonus = 0;

  if (currentStatus === 'PENDING' && isDarajaConfigured()) {
    try {
      const queryRes = await queryStkPushStatus(checkoutRequestId);
      const now = Date.now();
      if (queryRes.status === 'COMPLETED') {
        const fallbackReceipt = `MPESA-${checkoutRequestId.slice(-8).toUpperCase()}`;
        const commitTx = db.transaction(() => {
          const fresh = db
            .prepare(`SELECT status, mpesa_receipt FROM transactions WHERE id = ?`)
            .get(txRow.id) as { status: string; mpesa_receipt: string | null };
          if (fresh.status !== 'PENDING') {
            currentStatus = fresh.status;
            mpesaReceipt = fresh.mpesa_receipt;
            return false;
          }
          const receiptToSave = fresh.mpesa_receipt || fallbackReceipt;
          const upd = db
            .prepare(
              `UPDATE transactions SET status = 'COMPLETED', mpesa_receipt = COALESCE(mpesa_receipt, ?), note = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'`
            )
            .run(receiptToSave, queryRes.resultDesc || 'Confirmed via M-Pesa', now, txRow.id);
          if (upd.changes > 0) {
            db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(txRow.amount, txRow.user_id);
            const perks = applyCompletedDepositPerks(txRow.user_id, txRow.amount, now);
            firstDepositBonus = perks.firstDepositBonus;
            currentStatus = 'COMPLETED';
            mpesaReceipt = receiptToSave;
            note = queryRes.resultDesc;
            return true;
          }
          return false;
        });
        const credited = commitTx();
        if (credited) {
          const u = db.prepare('SELECT balance FROM users WHERE id = ?').get(txRow.user_id) as { balance: number };
          aviatorEngine.notifyWalletBalance(txRow.user_id, Number(u.balance.toFixed(2)));
          aviatorEngine.broadcastNotificationsUpdate();
        }
      } else if (queryRes.status === 'FAILED') {
        db.prepare(
          `UPDATE transactions SET status = 'FAILED', note = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'`
        ).run(queryRes.resultDesc || 'M-Pesa payment declined or timed out.', now, txRow.id);
        currentStatus = 'FAILED';
        note = queryRes.resultDesc;
      }
    } catch {
      // Keep status PENDING if Safaricom query momentarily fails
    }
  }

  const userRow = db.prepare('SELECT balance FROM users WHERE id = ?').get(req.authUser!.id) as { balance: number };
  res.json({
    status: currentStatus,
    mpesaReceipt,
    note,
    firstDepositBonus,
    balance: Number(userRow.balance.toFixed(2)),
  });
});

// Safaricom M-Pesa STK Push Callback Webhook
app.post('/api/mpesa/callback', (req, res) => {
  if (!verifyCallbackToken(req)) {
    res.status(401).json({ ResultCode: 1, ResultDesc: 'Unauthorized' });
    return;
  }

  try {
    const body = req.body as {
      Body?: {
        stkCallback?: {
          CheckoutRequestID?: string;
          ResultCode?: number;
          ResultDesc?: string;
          CallbackMetadata?: { Item?: Array<{ Name: string; Value?: unknown }> };
        };
      };
    };

    const callback = body?.Body?.stkCallback;
    if (!callback?.CheckoutRequestID) {
      res.status(400).json({ ResultCode: 1, ResultDesc: 'Invalid callback payload' });
      return;
    }

    const txRow = db
      .prepare('SELECT * FROM transactions WHERE checkout_request_id = ?')
      .get(callback.CheckoutRequestID) as
      | { id: string; user_id: string; amount: number; status: string }
      | undefined;

    if (!txRow) {
      res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
      return;
    }

    const now = Date.now();
    if (callback.ResultCode === 0) {
      const items = callback.CallbackMetadata?.Item || [];
      const receiptItem = items.find((i) => i.Name === 'MpesaReceiptNumber');
      const amountItem = items.find((i) => i.Name === 'Amount');
      const receipt =
        typeof receiptItem?.Value === 'string' && receiptItem.Value.trim()
          ? receiptItem.Value.trim().toUpperCase()
          : '';
      const paidAmount = typeof amountItem?.Value === 'number' ? amountItem.Value : Number(amountItem?.Value);

      if (!receipt) {
        res.status(400).json({ ResultCode: 1, ResultDesc: 'Missing M-Pesa receipt number' });
        return;
      }
      if (Number.isFinite(paidAmount) && paidAmount < txRow.amount - 1) {
        db.prepare(
          `UPDATE transactions SET status = 'FAILED', note = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'`
        ).run(`Amount mismatch (${paidAmount} received for ${txRow.amount})`, now, txRow.id);
        res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
        return;
      }

      let newBalance = 0;
      let creditedNow = false;
      const commit = db.transaction(() => {
        if (txRow.status === 'PENDING') {
          const resUpd = db
            .prepare(
              `UPDATE transactions SET status = 'COMPLETED', mpesa_receipt = ?, note = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'`
            )
            .run(receipt, callback.ResultDesc || 'Confirmed via M-Pesa', now, txRow.id);
          if (resUpd.changes > 0) {
            db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(txRow.amount, txRow.user_id);
            applyCompletedDepositPerks(txRow.user_id, txRow.amount, now);
            const u = db.prepare('SELECT balance FROM users WHERE id = ?').get(txRow.user_id) as { balance: number };
            newBalance = Number(u.balance.toFixed(2));
            creditedNow = true;
          }
        } else if (txRow.status === 'COMPLETED') {
          // Update real receipt code if STK query settled just before callback arrived
          db.prepare(
            `UPDATE transactions SET mpesa_receipt = ?, updated_at = ? WHERE id = ?`
          ).run(receipt, now, txRow.id);
        }
      });
      commit();

      if (creditedNow) {
        aviatorEngine.notifyWalletBalance(txRow.user_id, newBalance);
        aviatorEngine.broadcastNotificationsUpdate();
      }
    } else if (txRow.status === 'PENDING') {
      db.prepare(`UPDATE transactions SET status = 'FAILED', note = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'`).run(
        callback.ResultDesc || 'M-Pesa request failed',
        now,
        txRow.id
      );
    }

    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch {
    res.status(500).json({ ResultCode: 1, ResultDesc: 'Server error' });
  }
});

// Safaricom M-Pesa B2C Withdrawal Result Webhook
app.post('/api/mpesa/b2c/result', (req, res) => {
  if (!verifyCallbackToken(req)) {
    res.status(401).json({ ResultCode: 1, ResultDesc: 'Unauthorized' });
    return;
  }

  try {
    const result = (req.body as {
      Result?: {
        ConversationID?: string;
        ResultCode?: number;
        ResultDesc?: string;
        TransactionID?: string;
      };
    })?.Result;

    if (!result?.ConversationID) {
      res.status(400).json({ ResultCode: 1, ResultDesc: 'Invalid B2C result payload' });
      return;
    }

    const txRow = db
      .prepare(
        `SELECT t.id, t.user_id, t.amount, t.status, u.full_name
         FROM transactions t
         JOIN users u ON u.id = t.user_id
         WHERE t.checkout_request_id = ? AND t.type = 'WITHDRAW_MPESA' AND t.status = 'PENDING'`
      )
      .get(result.ConversationID) as
      | { id: string; user_id: string; amount: number; status: string; full_name: string }
      | undefined;

    if (!txRow) {
      res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
      return;
    }

    const now = Date.now();
    if (result.ResultCode === 0) {
      const receipt = result.TransactionID ? String(result.TransactionID).trim().toUpperCase() : null;
      db.transaction(() => {
        const upd = db
          .prepare(
            `UPDATE transactions SET status = 'COMPLETED', mpesa_receipt = ?, note = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'`
          )
          .run(receipt, 'Sent via M-Pesa B2C', now, txRow.id);
        if (upd.changes > 0) {
          db.prepare(
            `INSERT INTO player_notifications (id, user_id, title, message, kind, is_read, created_at)
             VALUES (?, ?, 'Withdrawal Completed', ?, 'wallet', 0, ?)`
          ).run(
            `ntf_${crypto.randomBytes(6).toString('hex')}`,
            txRow.user_id,
            `Your M-Pesa withdrawal of KES ${txRow.amount.toLocaleString('en-KE')} has been sent${receipt ? ` (${receipt})` : ''}.`,
            now
          );
        }
      })();
      aviatorEngine.broadcastWithdrawalNotice(txRow.full_name, txRow.amount);
      aviatorEngine.broadcastNotificationsUpdate();
    } else {
      let newBalance = 0;
      db.transaction(() => {
        const upd = db
          .prepare(
            `UPDATE transactions SET status = 'FAILED', note = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'`
          )
          .run(result.ResultDesc || 'M-Pesa payout failed — refunded', now, txRow.id);
        if (upd.changes > 0) {
          db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(txRow.amount, txRow.user_id);
          const u = db.prepare('SELECT balance FROM users WHERE id = ?').get(txRow.user_id) as { balance: number };
          newBalance = Number(u.balance.toFixed(2));
          db.prepare(
            `INSERT INTO player_notifications (id, user_id, title, message, kind, is_read, created_at)
             VALUES (?, ?, 'Withdrawal Refunded', ?, 'wallet', 0, ?)`
          ).run(
            `ntf_${crypto.randomBytes(6).toString('hex')}`,
            txRow.user_id,
            `Your withdrawal of KES ${txRow.amount.toLocaleString('en-KE')} could not be completed and was refunded to your wallet.`,
            now
          );
        }
      })();
      aviatorEngine.notifyWalletBalance(txRow.user_id, newBalance);
      aviatorEngine.broadcastNotificationsUpdate();
    }

    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch {
    res.status(500).json({ ResultCode: 1, ResultDesc: 'Server error' });
  }
});

app.post('/api/mpesa/b2c/timeout', (req, res) => {
  if (!verifyCallbackToken(req)) {
    res.status(401).json({ ResultCode: 1, ResultDesc: 'Unauthorized' });
    return;
  }
  const convId = (req.body as { Result?: { ConversationID?: string } })?.Result?.ConversationID;
  if (convId) {
    const txRow = db
      .prepare(`SELECT id, user_id, amount FROM transactions WHERE checkout_request_id = ? AND status = 'PENDING'`)
      .get(convId) as { id: string; user_id: string; amount: number } | undefined;
    if (txRow) {
      const now = Date.now();
      let newBalance = 0;
      db.transaction(() => {
        const upd = db
          .prepare(
            `UPDATE transactions SET status = 'FAILED', note = 'M-Pesa B2C request timed out — refunded', updated_at = ? WHERE id = ? AND status = 'PENDING'`
          )
          .run(now, txRow.id);
        if (upd.changes > 0) {
          db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(txRow.amount, txRow.user_id);
          const u = db.prepare('SELECT balance FROM users WHERE id = ?').get(txRow.user_id) as { balance: number };
          newBalance = Number(u.balance.toFixed(2));
        }
      })();
      aviatorEngine.notifyWalletBalance(txRow.user_id, newBalance);
    }
  }
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
});

// Wallet: Withdraw real KES to M-Pesa (uses live B2C when configured within auto-limit, else queues for admin M-Pesa payout)
app.post('/api/wallet/withdraw', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { phone, amount, mode, source } = req.body as {
    phone?: string;
    amount?: number;
    mode?: string;
    source?: string;
  };
  if (mode === 'demo' || source === 'demo') {
    res.status(403).json({ error: 'Demo balance cannot be withdrawn. Switch to Real Money wallet to withdraw.' });
    return;
  }
  const normalizedPhone = normalizeKenyanPhone(phone || req.authUser!.phone);
  if (!normalizedPhone) {
    res.status(400).json({ error: 'Valid Kenyan M-Pesa phone required.' });
    return;
  }
  const numericAmount = Math.round(Number(amount) * 100) / 100;
  if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 150000) {
    res.status(400).json({ error: 'Enter a valid withdrawal amount.' });
    return;
  }

  // Enforce KES 500 minimum withdrawal for promotional offers/bonuses (only shown when withdrawing)
  const userId = req.authUser!.id;
  const hasPromoOrRain =
    Boolean(db.prepare(`SELECT 1 FROM rain_claims WHERE user_id = ? LIMIT 1`).get(userId)) ||
    Boolean(db.prepare(`SELECT 1 FROM promo_redemptions WHERE user_id = ? LIMIT 1`).get(userId)) ||
    Boolean(
      db
        .prepare(
          `SELECT 1 FROM transactions WHERE user_id = ? AND type IN ('PROMO_BONUS', 'ADMIN_CREDIT') AND status = 'COMPLETED' LIMIT 1`
        )
        .get(userId)
    );

  const minWithdraw = hasPromoOrRain ? 500 : 50;
  if (numericAmount < minWithdraw) {
    res.status(400).json({ error: `Minimum withdrawal is KES ${minWithdraw}.` });
    return;
  }

  const now = Date.now();
  const txId = `tx_${crypto.randomBytes(8).toString('hex')}`;
  const settings = getPlatformSettings();
  const useLiveB2c = isB2cConfigured() && numericAmount <= settings.withdrawAutoLimit;
  const initialStatus = useLiveB2c ? 'PENDING' : 'PENDING_APPROVAL';
  const initialMode = useLiveB2c ? 'MPESA_B2C' : 'MPESA_MANUAL';
  const txNote = useLiveB2c ? 'Processing M-Pesa payout' : 'Pending M-Pesa payout approval';
  let newBalance = 0;

  try {
    const tx = db.transaction(() => {
      const upd = db
        .prepare('UPDATE users SET balance = balance - ? WHERE id = ? AND balance >= ?')
        .run(numericAmount, userId, numericAmount);
      if (upd.changes === 0) {
        throw new Error('INSUFFICIENT_BALANCE');
      }
      const row = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId) as { balance: number };
      newBalance = Number(row.balance.toFixed(2));
      db.prepare(
        `INSERT INTO transactions (id, user_id, type, amount, phone, checkout_request_id, merchant_request_id, mpesa_receipt, mode, status, note, created_at, updated_at)
         VALUES (?, ?, 'WITHDRAW_MPESA', ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?)`
      ).run(txId, userId, numericAmount, normalizedPhone, initialMode, initialStatus, txNote, now, now);
    });
    tx();
  } catch (err) {
    if (err instanceof Error && err.message === 'INSUFFICIENT_BALANCE') {
      res.status(400).json({ error: 'Insufficient balance for withdrawal.' });
      return;
    }
    res.status(500).json({ error: 'Withdrawal failed.' });
    return;
  }

  if (useLiveB2c) {
    try {
      const b2c = await initiateB2CPayout({
        phone: normalizedPhone,
        amount: numericAmount,
        remarks: `BETKENYA withdrawal ${txId.slice(-6)}`,
        occasion: 'BETKENYA Payout',
        resultUrl: buildMpesaCallbackUrl('/api/mpesa/b2c/result'),
        timeoutUrl: buildMpesaCallbackUrl('/api/mpesa/b2c/timeout'),
      });
      db.prepare(
        `UPDATE transactions SET checkout_request_id = ?, merchant_request_id = ?, note = ?, updated_at = ? WHERE id = ?`
      ).run(b2c.conversationId, b2c.originatorConversationId, b2c.responseDescription, Date.now(), txId);
      res.json({ status: 'PENDING', mpesaReceipt: null, balance: newBalance });
      return;
    } catch (err) {
      // Refund immediately if M-Pesa B2C submission failed
      const reason = err instanceof Error ? err.message : 'M-Pesa payout gateway error';
      db.transaction(() => {
        db.prepare(`UPDATE transactions SET status = 'FAILED', note = ?, updated_at = ? WHERE id = ?`).run(
          reason,
          Date.now(),
          txId
        );
        db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(numericAmount, userId);
        const row = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId) as { balance: number };
        newBalance = Number(row.balance.toFixed(2));
      })();
      res.status(502).json({ error: `Could not send M-Pesa payout: ${reason}` });
      return;
    }
  }

  res.json({ status: 'PENDING_APPROVAL', mpesaReceipt: null, balance: newBalance });
});

// Wallet: Redeem Promo Code
app.post('/api/wallet/promo/redeem', requireAuth, (req: AuthenticatedRequest, res) => {
  const cleanCode = (typeof req.body?.code === 'string' ? req.body.code : '').trim().toUpperCase();
  if (!cleanCode || cleanCode.length < 3) {
    res.status(400).json({ error: 'Enter a valid promo code.' });
    return;
  }

  const userId = req.authUser!.id;
  const now = Date.now();
  let bonusAmount = 0;
  let newBalance = 0;

  try {
    const tx = db.transaction(() => {
      const promo = db
        .prepare(`SELECT * FROM promo_codes WHERE UPPER(code) = ? AND active = 1`)
        .get(cleanCode) as
        | {
            id: string;
            code: string;
            bonus_amount: number;
            max_uses: number;
            uses_count: number;
            min_deposit: number;
          }
        | undefined;
      if (!promo) {
        throw new Error('PROMO_NOT_FOUND');
      }
      if (promo.uses_count >= promo.max_uses) {
        throw new Error('PROMO_EXHAUSTED');
      }
      const already = db
        .prepare(`SELECT 1 FROM promo_redemptions WHERE promo_id = ? AND user_id = ?`)
        .get(promo.id, userId);
      if (already) {
        throw new Error('PROMO_ALREADY_USED');
      }
      if (promo.min_deposit > 0) {
        const depRow = db
          .prepare(
            `SELECT COALESCE(SUM(amount), 0) as totalDeposited
             FROM transactions
             WHERE user_id = ? AND type = 'DEPOSIT_MPESA' AND status = 'COMPLETED'`
          )
          .get(userId) as { totalDeposited: number };
        if ((depRow?.totalDeposited ?? 0) < promo.min_deposit) {
          throw new Error(`MIN_DEP:${promo.min_deposit}`);
        }
      }

      const upd = db
        .prepare(`UPDATE promo_codes SET uses_count = uses_count + 1 WHERE id = ? AND uses_count < max_uses`)
        .run(promo.id);
      if (upd.changes === 0) {
        throw new Error('PROMO_EXHAUSTED');
      }

      db.prepare(
        `INSERT INTO promo_redemptions (promo_id, user_id, amount, created_at) VALUES (?, ?, ?, ?)`
      ).run(promo.id, userId, promo.bonus_amount, now);

      db.prepare(`UPDATE users SET balance = balance + ? WHERE id = ?`).run(promo.bonus_amount, userId);
      const u = db.prepare(`SELECT balance FROM users WHERE id = ?`).get(userId) as { balance: number };
      newBalance = Number(u.balance.toFixed(2));
      bonusAmount = promo.bonus_amount;

      db.prepare(
        `INSERT INTO transactions (id, user_id, type, amount, phone, checkout_request_id, merchant_request_id, mpesa_receipt, mode, status, note, created_at, updated_at)
         VALUES (?, ?, 'PROMO_BONUS', ?, ?, NULL, NULL, ?, 'PROMO', 'COMPLETED', ?, ?, ?)`
      ).run(
        `tx_${crypto.randomBytes(8).toString('hex')}`,
        userId,
        promo.bonus_amount,
        req.authUser!.phone,
        promo.code,
        `Promo code ${promo.code}`,
        now,
        now
      );
    });
    tx();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'PROMO_NOT_FOUND') {
      res.status(404).json({ error: 'Invalid or inactive promo code.' });
      return;
    }
    if (msg === 'PROMO_EXHAUSTED') {
      res.status(400).json({ error: 'This promo code has reached its limit.' });
      return;
    }
    if (msg === 'PROMO_ALREADY_USED') {
      res.status(409).json({ error: 'You have already redeemed this promo code.' });
      return;
    }
    if (msg.startsWith('MIN_DEP:')) {
      const reqAmt = msg.split(':')[1];
      res.status(403).json({ error: `Deposit KES ${reqAmt}+ to redeem this promo code.` });
      return;
    }
    res.status(500).json({ error: 'Could not redeem promo code.' });
    return;
  }

  res.json({ code: cleanCode, bonusAmount, balance: newBalance });
});

// Wallet: Transaction history
app.get('/api/wallet/transactions', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(req.authUser!.id);
  res.json({ transactions: rows });
});

// ================= ADMIN ROUTES =================

app.get('/api/admin/overview', requireAdmin, (_req, res) => {
  const userStats = db
    .prepare(
      `SELECT COUNT(*) as totalUsers,
              SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as activeUsers,
              COALESCE(SUM(balance), 0) as totalUserBalances
       FROM users`
    )
    .get() as { totalUsers: number; activeUsers: number; totalUserBalances: number };

  const txStats = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN type = 'DEPOSIT_MPESA' AND status = 'COMPLETED' THEN amount ELSE 0 END), 0) as totalDeposits,
              COALESCE(SUM(CASE WHEN type = 'WITHDRAW_MPESA' AND status = 'COMPLETED' THEN amount ELSE 0 END), 0) as totalWithdrawals
       FROM transactions`
    )
    .get() as { totalDeposits: number; totalWithdrawals: number };

  const betStats = db
    .prepare(
      `SELECT COUNT(*) as totalBets,
              COALESCE(SUM(stake), 0) as totalStaked,
              COALESCE(SUM(payout), 0) as totalPayout
       FROM bets`
    )
    .get() as { totalBets: number; totalStaked: number; totalPayout: number };

  res.json({
    ...userStats,
    ...txStats,
    ...betStats,
    ggr: Number((betStats.totalStaked - betStats.totalPayout).toFixed(2)),
    darajaConfigured: isDarajaConfigured(),
    b2cConfigured: isB2cConfigured(),
    mpesaEnvMode: getMpesaEnvMode(),
  });
});

app.get('/api/admin/users', requireAdmin, (req, res) => {
  const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const rows = db
    .prepare(
      `SELECT u.id, u.full_name as fullName, u.phone, u.email, u.role, u.status, u.balance,
              u.created_at as createdAt, u.last_active_at as lastActiveAt,
              COUNT(b.id) as betCount,
              COALESCE(SUM(b.stake), 0) as totalStaked
       FROM users u
       LEFT JOIN bets b ON b.user_id = u.id
       GROUP BY u.id
       ORDER BY u.created_at DESC`
    )
    .all() as Array<{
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
    }>;

  const filtered = search
    ? rows.filter(
        (u) =>
          u.fullName.toLowerCase().includes(search) ||
          u.phone.toLowerCase().includes(search) ||
          u.email.toLowerCase().includes(search)
      )
    : rows;

  res.json({ users: filtered });
});

app.patch('/api/admin/users/:id/status', requireAdmin, (req: AuthenticatedRequest, res) => {
  const targetId = String(req.params.id);
  const { status } = req.body as { status?: 'active' | 'suspended' };
  if (status !== 'active' && status !== 'suspended') {
    res.status(400).json({ error: 'Invalid status.' });
    return;
  }
  if (targetId === req.authUser!.id) {
    res.status(400).json({ error: 'You cannot suspend your own administrator account.' });
    return;
  }
  const resUpd = db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, targetId);
  if (resUpd.changes === 0) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'USER_STATUS_CHANGE', ?, ?, ?)`
  ).run(`log_${crypto.randomBytes(6).toString('hex')}`, req.authUser!.id, targetId, `Set status to ${status}`, Date.now());
  res.json({ ok: true });
});

app.patch('/api/admin/users/:id/role', requireAdmin, (req: AuthenticatedRequest, res) => {
  const targetId = String(req.params.id);
  const { role } = req.body as { role?: 'player' | 'admin' };
  if (role !== 'player' && role !== 'admin') {
    res.status(400).json({ error: 'Invalid role.' });
    return;
  }
  if (targetId === req.authUser!.id) {
    res.status(400).json({ error: 'You cannot change your own role.' });
    return;
  }
  const resUpd = db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, targetId);
  if (resUpd.changes === 0) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'USER_ROLE_CHANGE', ?, ?, ?)`
  ).run(`log_${crypto.randomBytes(6).toString('hex')}`, req.authUser!.id, targetId, `Set role to ${role}`, Date.now());
  res.json({ ok: true });
});

app.post('/api/admin/users/:id/adjust-balance', requireAdmin, (req: AuthenticatedRequest, res) => {
  const targetId = String(req.params.id);
  const { amount, direction, note } = req.body as {
    amount?: number;
    direction?: 'credit' | 'debit';
    note?: string;
  };
  const numericAmount = Math.round(Number(amount) * 100) / 100;
  if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 1000000) {
    res.status(400).json({ error: 'Amount must be between KES 1 and KES 1,000,000.' });
    return;
  }
  if (direction !== 'credit' && direction !== 'debit') {
    res.status(400).json({ error: 'Direction must be credit or debit.' });
    return;
  }

  const now = Date.now();
  let newBalance = 0;

  try {
    const tx = db.transaction(() => {
      if (direction === 'credit') {
        const resUpd = db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(numericAmount, targetId);
        if (resUpd.changes === 0) throw new Error('NOT_FOUND');
      } else {
        const resUpd = db
          .prepare('UPDATE users SET balance = balance - ? WHERE id = ? AND balance >= ?')
          .run(numericAmount, targetId, numericAmount);
        if (resUpd.changes === 0) throw new Error('INSUFFICIENT_OR_MISSING');
      }
      const u = db.prepare('SELECT balance, phone FROM users WHERE id = ?').get(targetId) as {
        balance: number;
        phone: string;
      };
      newBalance = Number(u.balance.toFixed(2));
      db.prepare(
        `INSERT INTO transactions (id, user_id, type, amount, phone, checkout_request_id, merchant_request_id, mpesa_receipt, mode, status, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, 'ADMIN_ADJUSTMENT', 'COMPLETED', ?, ?, ?)`
      ).run(
        `tx_${crypto.randomBytes(8).toString('hex')}`,
        targetId,
        direction === 'credit' ? 'ADMIN_CREDIT' : 'ADMIN_DEBIT',
        numericAmount,
        u.phone,
        `ADM-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        (note || `Admin ${direction}`).slice(0, 120),
        now,
        now
      );
      db.prepare(
        `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        `log_${crypto.randomBytes(6).toString('hex')}`,
        req.authUser!.id,
        direction === 'credit' ? 'ADMIN_CREDIT_WALLET' : 'ADMIN_DEBIT_WALLET',
        targetId,
        `${direction.toUpperCase()} KES ${numericAmount.toFixed(2)} — ${(note || '').slice(0, 80)}`,
        now
      );
    });
    tx();
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.status(400).json({ error: 'Balance adjustment failed (check user balance).' });
    return;
  }

  aviatorEngine.notifyWalletBalance(targetId, newBalance);
  res.json({ ok: true, balance: newBalance });
});

app.post('/api/admin/users/:id/transfer-to-admin', requireAdmin, (req: AuthenticatedRequest, res) => {
  const targetId = String(req.params.id);
  const adminId = req.authUser!.id;
  if (targetId === adminId) {
    res.status(400).json({ error: 'Cannot transfer funds from your own account.' });
    return;
  }

  const takeAll = Boolean(req.body?.takeAll);
  const requestedAmount = Math.round(Number(req.body?.amount) * 100) / 100;
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 120) : '';

  if (!takeAll && (!Number.isFinite(requestedAmount) || requestedAmount <= 0 || requestedAmount > 10000000)) {
    res.status(400).json({ error: 'Enter a valid amount to transfer.' });
    return;
  }

  const now = Date.now();
  let transferredAmount = 0;
  let targetBalance = 0;
  let adminBalance = 0;

  try {
    const tx = db.transaction(() => {
      const targetUser = db
        .prepare('SELECT id, full_name, phone, balance FROM users WHERE id = ?')
        .get(targetId) as { id: string; full_name: string; phone: string; balance: number } | undefined;
      if (!targetUser) throw new Error('NOT_FOUND');

      const adminUser = db
        .prepare('SELECT id, full_name, phone, balance FROM users WHERE id = ?')
        .get(adminId) as { id: string; full_name: string; phone: string; balance: number } | undefined;
      if (!adminUser) throw new Error('ADMIN_MISSING');

      transferredAmount = takeAll
        ? Math.floor(targetUser.balance * 100) / 100
        : requestedAmount;

      if (!Number.isFinite(transferredAmount) || transferredAmount <= 0) {
        throw new Error('EMPTY_BALANCE');
      }
      if (targetUser.balance + 1e-6 < transferredAmount) {
        throw new Error('INSUFFICIENT_BALANCE');
      }

      const debit = db
        .prepare('UPDATE users SET balance = ROUND(MAX(0, balance - ?), 2) WHERE id = ? AND balance + 1e-6 >= ?')
        .run(transferredAmount, targetId, transferredAmount);
      if (debit.changes === 0) throw new Error('INSUFFICIENT_BALANCE');

      db.prepare('UPDATE users SET balance = ROUND(balance + ?, 2) WHERE id = ?').run(transferredAmount, adminId);

      const tAfter = db.prepare('SELECT balance FROM users WHERE id = ?').get(targetId) as { balance: number };
      const aAfter = db.prepare('SELECT balance FROM users WHERE id = ?').get(adminId) as { balance: number };
      targetBalance = Number(tAfter.balance.toFixed(2));
      adminBalance = Number(aAfter.balance.toFixed(2));

      const refCode = `TRF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const reasonText = note || `Transferred to ${adminUser.full_name}`;

      db.prepare(
        `INSERT INTO transactions (id, user_id, type, amount, phone, checkout_request_id, merchant_request_id, mpesa_receipt, mode, status, note, created_at, updated_at)
         VALUES (?, ?, 'ADMIN_DEBIT', ?, ?, NULL, NULL, ?, 'ADMIN_TRANSFER', 'COMPLETED', ?, ?, ?)`
      ).run(
        `tx_${crypto.randomBytes(8).toString('hex')}`,
        targetId,
        transferredAmount,
        targetUser.phone,
        refCode,
        reasonText,
        now,
        now
      );

      db.prepare(
        `INSERT INTO transactions (id, user_id, type, amount, phone, checkout_request_id, merchant_request_id, mpesa_receipt, mode, status, note, created_at, updated_at)
         VALUES (?, ?, 'ADMIN_CREDIT', ?, ?, NULL, NULL, ?, 'ADMIN_TRANSFER', 'COMPLETED', ?, ?, ?)`
      ).run(
        `tx_${crypto.randomBytes(8).toString('hex')}`,
        adminId,
        transferredAmount,
        adminUser.phone,
        refCode,
        `Collected from ${targetUser.full_name}${note ? ` — ${note}` : ''}`,
        now,
        now
      );

      db.prepare(
        `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
         VALUES (?, ?, 'ADMIN_COLLECT_FUNDS', ?, ?, ?)`
      ).run(
        `log_${crypto.randomBytes(6).toString('hex')}`,
        adminId,
        targetId,
        `Transferred KES ${transferredAmount.toFixed(2)} from ${targetUser.full_name} to admin account${note ? ` (${note})` : ''}`,
        now
      );
    });
    tx();
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'NOT_FOUND') {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    if (code === 'EMPTY_BALANCE') {
      res.status(400).json({ error: 'This user account has zero balance to transfer.' });
      return;
    }
    if (code === 'INSUFFICIENT_BALANCE') {
      res.status(400).json({ error: 'Transfer amount exceeds user account balance.' });
      return;
    }
    res.status(500).json({ error: 'Could not complete fund transfer.' });
    return;
  }

  aviatorEngine.notifyWalletBalance(targetId, targetBalance);
  aviatorEngine.notifyWalletBalance(adminId, adminBalance);
  res.json({ ok: true, transferredAmount, targetBalance, adminBalance });
});

app.get('/api/admin/transactions', requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT t.*, u.full_name as userName, u.email as userEmail
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       ORDER BY t.created_at DESC
       LIMIT 100`
    )
    .all();
  res.json({ transactions: rows });
});

app.get('/api/admin/predictions', requireAdmin, (_req, res) => {
  res.json(aviatorEngine.getAdminPredictions());
});

app.post('/api/admin/predictions/override', requireAdmin, (req: AuthenticatedRequest, res) => {
  const { roundNumber, crashPoint } = req.body as { roundNumber?: number; crashPoint?: number };
  const ok = aviatorEngine.overrideNextRoundCrash(Number(roundNumber), Number(crashPoint));
  if (!ok) {
    res.status(404).json({ error: 'Target queued round not found or already active.' });
    return;
  }
  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'PREDICTION_OVERRIDE', NULL, ?, ?)`
  ).run(
    `log_${crypto.randomBytes(6).toString('hex')}`,
    req.authUser!.id,
    `Set round #${roundNumber} crash point to ${Number(crashPoint).toFixed(2)}x`,
    Date.now()
  );
  res.json({ ok: true, predictions: aviatorEngine.getAdminPredictions() });
});

app.post('/api/admin/predictions/regenerate', requireAdmin, (req: AuthenticatedRequest, res) => {
  aviatorEngine.regenerateQueue();
  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'PREDICTION_QUEUE_REGEN', NULL, 'Regenerated cryptographic upcoming round queue', ?)`
  ).run(`log_${crypto.randomBytes(6).toString('hex')}`, req.authUser!.id, Date.now());
  res.json({ ok: true, predictions: aviatorEngine.getAdminPredictions() });
});

app.get('/api/admin/audit-logs', requireAdmin, (_req, res) => {
  const logs = db
    .prepare(
      `SELECT l.*, u.full_name as adminName
       FROM admin_audit_logs l
       LEFT JOIN users u ON u.id = l.admin_id
       ORDER BY l.created_at DESC
       LIMIT 50`
    )
    .all();
  res.json({ logs });
});

// ================= OFFERS & PROMOTIONS =================

app.get('/api/offers', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT id, title, message, image_url as imageUrl, cta_label as ctaLabel, active, created_at as createdAt
       FROM offers
       WHERE active = 1
       ORDER BY created_at DESC`
    )
    .all();
  res.json({ offers: rows });
});

app.get('/api/admin/offers', requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT id, title, message, image_url as imageUrl, cta_label as ctaLabel, active, created_at as createdAt
       FROM offers
       ORDER BY created_at DESC`
    )
    .all();
  res.json({ offers: rows });
});

app.post('/api/admin/offers', requireAdmin, (req: AuthenticatedRequest, res) => {
  const { title, message, ctaLabel, imageData, announceInChat } = req.body as {
    title?: string;
    message?: string;
    ctaLabel?: string;
    imageData?: string;
    announceInChat?: boolean;
  };

  const cleanTitle = (title || '').trim();
  const cleanMessage = (message || '').trim();
  const cleanCta = (ctaLabel || '').trim().slice(0, 32);

  if (cleanTitle.length < 2 || cleanTitle.length > 80) {
    res.status(400).json({ error: 'Offer title must be between 2 and 80 characters.' });
    return;
  }
  if (cleanMessage.length < 2 || cleanMessage.length > 300) {
    res.status(400).json({ error: 'Offer message must be between 2 and 300 characters.' });
    return;
  }
  if (typeof imageData !== 'string') {
    res.status(400).json({ error: 'Please upload an offer image (PNG, JPG, or WEBP).' });
    return;
  }

  const match = imageData.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    res.status(400).json({ error: 'Invalid image format. Upload a PNG, JPG, or WEBP image.' });
    return;
  }

  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0 || buffer.length > 3 * 1024 * 1024) {
    res.status(400).json({ error: 'Image file size must be under 3 MB.' });
    return;
  }

  const filename = `offer_${crypto.randomBytes(8).toString('hex')}.${ext}`;
  const targetPath = path.resolve(offersUploadDir, filename);
  if (!targetPath.startsWith(offersUploadDir + path.sep)) {
    res.status(400).json({ error: 'Invalid file destination.' });
    return;
  }
  fs.writeFileSync(targetPath, buffer);

  const id = `ofr_${crypto.randomBytes(8).toString('hex')}`;
  const imageUrl = `/uploads/offers/${filename}`;
  const now = Date.now();

  db.prepare(
    `INSERT INTO offers (id, title, message, image_url, cta_label, active, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  ).run(id, cleanTitle, cleanMessage, imageUrl, cleanCta || null, now);

  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'ADMIN_OFFER_CREATED', NULL, ?, ?)`
  ).run(`log_${crypto.randomBytes(6).toString('hex')}`, req.authUser!.id, `Published offer: ${cleanTitle}`, now);

  if (announceInChat) {
    const msgId = `msg_${crypto.randomBytes(6).toString('hex')}`;
    const chatText = `${cleanTitle}: ${cleanMessage}`;
    db.prepare(
      `INSERT INTO chat_messages (id, user_id, username, message, kind, rain_amount, rain_slots, rain_remaining_slots, created_at)
       VALUES (?, ?, 'BETKENYA Offer', ?, 'offer', 0, 0, 0, ?)`
    ).run(msgId, req.authUser!.id, chatText, now);
    aviatorEngine.broadcastChatEvent({
      id: msgId,
      user_id: req.authUser!.id,
      username: 'BETKENYA Offer',
      message: chatText,
      kind: 'offer',
      rain_amount: 0,
      rain_slots: 0,
      rain_remaining_slots: 0,
      created_at: now,
    });
  }

  aviatorEngine.broadcastOffersUpdate();

  res.status(201).json({
    offer: {
      id,
      title: cleanTitle,
      message: cleanMessage,
      imageUrl,
      ctaLabel: cleanCta || null,
      active: 1,
      createdAt: now,
    },
  });
});

app.patch('/api/admin/offers/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const active = req.body?.active ? 1 : 0;
  const upd = db.prepare(`UPDATE offers SET active = ? WHERE id = ?`).run(active, id);
  if (upd.changes === 0) {
    res.status(404).json({ error: 'Offer not found.' });
    return;
  }
  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'ADMIN_OFFER_TOGGLED', NULL, ?, ?)`
  ).run(`log_${crypto.randomBytes(6).toString('hex')}`, req.authUser!.id, `Offer ${id} set active=${active}`, Date.now());
  aviatorEngine.broadcastOffersUpdate();
  res.json({ ok: true });
});

app.delete('/api/admin/offers/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const row = db.prepare(`SELECT id, title, image_url as imageUrl FROM offers WHERE id = ?`).get(id) as
    | { id: string; title: string; imageUrl: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Offer not found.' });
    return;
  }
  db.prepare(`DELETE FROM offers WHERE id = ?`).run(id);
  const filename = path.basename(row.imageUrl);
  const filePath = path.resolve(offersUploadDir, filename);
  if (filePath.startsWith(offersUploadDir + path.sep) && fs.existsSync(filePath)) {
    try {
      fs.unlinkSync(filePath);
    } catch {
      // Ignore cleanup failure
    }
  }
  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'ADMIN_OFFER_DELETED', NULL, ?, ?)`
  ).run(`log_${crypto.randomBytes(6).toString('hex')}`, req.authUser!.id, `Deleted offer: ${row.title}`, Date.now());
  aviatorEngine.broadcastOffersUpdate();
  res.json({ ok: true });
});

// ================= ADMIN PROMO CODES =================

app.get('/api/admin/promos', requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT id, code, bonus_amount as bonusAmount, max_uses as maxUses, uses_count as usesCount,
              min_deposit as minDeposit, active, created_at as createdAt
       FROM promo_codes
       ORDER BY created_at DESC`
    )
    .all();
  res.json({ promos: rows });
});

app.post('/api/admin/promos', requireAdmin, (req: AuthenticatedRequest, res) => {
  const rawCode = (typeof req.body?.code === 'string' ? req.body.code : '').trim().toUpperCase();
  const bonusAmount = Math.round(Number(req.body?.bonusAmount) * 100) / 100;
  const maxUses = Math.round(Number(req.body?.maxUses));
  const minDeposit = Math.max(0, Math.round(Number(req.body?.minDeposit || 0) * 100) / 100);
  const announceInChat = Boolean(req.body?.announceInChat);

  if (!/^[A-Z0-9]{3,20}$/.test(rawCode)) {
    res.status(400).json({ error: 'Promo code must be 3–20 letters/numbers (no spaces).' });
    return;
  }
  if (!Number.isFinite(bonusAmount) || bonusAmount < 10 || bonusAmount > 50000) {
    res.status(400).json({ error: 'Bonus amount must be between KES 10 and KES 50,000.' });
    return;
  }
  if (!Number.isFinite(maxUses) || maxUses < 1 || maxUses > 10000) {
    res.status(400).json({ error: 'Max uses must be between 1 and 10,000.' });
    return;
  }

  const exists = db.prepare(`SELECT 1 FROM promo_codes WHERE UPPER(code) = ?`).get(rawCode);
  if (exists) {
    res.status(409).json({ error: 'A promo code with that name already exists.' });
    return;
  }

  const id = `prm_${crypto.randomBytes(6).toString('hex')}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO promo_codes (id, code, bonus_amount, max_uses, uses_count, min_deposit, active, created_at)
     VALUES (?, ?, ?, ?, 0, ?, 1, ?)`
  ).run(id, rawCode, bonusAmount, maxUses, minDeposit, now);

  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'ADMIN_PROMO_CREATED', NULL, ?, ?)`
  ).run(
    `log_${crypto.randomBytes(6).toString('hex')}`,
    req.authUser!.id,
    `Created promo ${rawCode} (KES ${bonusAmount}, max ${maxUses})`,
    now
  );

  if (announceInChat) {
    const msgId = `msg_${crypto.randomBytes(6).toString('hex')}`;
    const chatText = `Promo Code ${rawCode}: Redeem KES ${bonusAmount.toLocaleString('en-KE')} in your Wallet (${maxUses} uses)`;
    db.prepare(
      `INSERT INTO chat_messages (id, user_id, username, message, kind, rain_amount, rain_slots, rain_remaining_slots, created_at)
       VALUES (?, ?, 'BETKENYA Offer', ?, 'offer', 0, 0, 0, ?)`
    ).run(msgId, req.authUser!.id, chatText, now);
    aviatorEngine.broadcastChatEvent({
      id: msgId,
      user_id: req.authUser!.id,
      username: 'BETKENYA Offer',
      message: chatText,
      kind: 'offer',
      rain_amount: 0,
      rain_slots: 0,
      rain_remaining_slots: 0,
      created_at: now,
    });
  }

  res.status(201).json({
    promo: {
      id,
      code: rawCode,
      bonusAmount,
      maxUses,
      usesCount: 0,
      minDeposit,
      active: 1,
      createdAt: now,
    },
  });
});

app.patch('/api/admin/promos/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const active = req.body?.active ? 1 : 0;
  const upd = db.prepare(`UPDATE promo_codes SET active = ? WHERE id = ?`).run(active, id);
  if (upd.changes === 0) {
    res.status(404).json({ error: 'Promo code not found.' });
    return;
  }
  res.json({ ok: true });
});

app.delete('/api/admin/promos/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const del = db.prepare(`DELETE FROM promo_codes WHERE id = ?`).run(id);
  if (del.changes === 0) {
    res.status(404).json({ error: 'Promo code not found.' });
    return;
  }
  db.prepare(`DELETE FROM promo_redemptions WHERE promo_id = ?`).run(id);
  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'ADMIN_PROMO_DELETED', NULL, ?, ?)`
  ).run(`log_${crypto.randomBytes(6).toString('hex')}`, req.authUser!.id, `Deleted promo ${id}`, Date.now());
  res.json({ ok: true });
});

// ================= REWARDS: VIP TIER, DAILY SPIN & CASHBACK =================

const SPIN_WHEEL_SEGMENTS = [10, 25, 50, 15, 100, 30, 250, 500];
const SPIN_SEGMENT_WEIGHTS = [26, 22, 16, 18, 9, 6, 2, 1]; // sums to 100

function computeUserCashbackInfo(userId: string, lastCashbackAt: number, vipRate: number) {
  const settled = db
    .prepare(
      `SELECT COALESCE(SUM(stake), 0) as staked, COALESCE(SUM(payout), 0) as payout
       FROM bets
       WHERE user_id = ? AND status IN ('CASHED_OUT', 'LOST') AND created_at > ?`
    )
    .get(userId, lastCashbackAt) as { staked: number; payout: number };
  const netLoss = Math.max(0, Number(((settled?.staked ?? 0) - (settled?.payout ?? 0)).toFixed(2)));
  const claimableAmount = Math.floor(netLoss * vipRate);
  return { netLoss, claimableAmount };
}

app.get('/api/rewards/status', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const now = Date.now();
  const wagerRow = db
    .prepare(`SELECT COALESCE(SUM(stake), 0) as total FROM bets WHERE user_id = ?`)
    .get(userId) as { total: number };
  const totalWagered = Number((wagerRow?.total ?? 0).toFixed(2));
  const vip = computeVipTier(totalWagered);

  const depRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) as totalDeposited
       FROM transactions WHERE user_id = ? AND type = 'DEPOSIT_MPESA' AND status = 'COMPLETED'`
    )
    .get(userId) as { totalDeposited: number };
  const totalDeposited = Number((depRow?.totalDeposited ?? 0).toFixed(2));

  const lastSpin = db
    .prepare(`SELECT * FROM daily_spins WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`)
    .get(userId) as
    | { id: string; base_prize: number; vip_multiplier: number; final_prize: number; segment_index: number; created_at: number }
    | undefined;
  const cooldownMs = 24 * 60 * 60 * 1000;
  const nextSpinAt = lastSpin ? lastSpin.created_at + cooldownMs : 0;
  const canSpinToday = totalDeposited >= 100 && now >= nextSpinAt;

  const userRow = db.prepare(`SELECT last_cashback_at FROM users WHERE id = ?`).get(userId) as {
    last_cashback_at: number;
  };
  const cb = computeUserCashbackInfo(userId, userRow?.last_cashback_at ?? 0, vip.cashbackRate);

  res.json({
    vip: {
      ...vip,
      totalWagered,
      tiers: VIP_TIERS,
    },
    spin: {
      eligible: totalDeposited >= 100,
      minDeposit: 100,
      totalDeposited,
      canSpinToday,
      nextSpinAt: now < nextSpinAt ? nextSpinAt : 0,
      segments: SPIN_WHEEL_SEGMENTS,
      lastSpin: lastSpin
        ? {
            basePrize: lastSpin.base_prize,
            vipMultiplier: lastSpin.vip_multiplier,
            finalPrize: lastSpin.final_prize,
            createdAt: lastSpin.created_at,
          }
        : null,
    },
    cashback: {
      netLoss: cb.netLoss,
      rate: vip.cashbackRate,
      claimableAmount: cb.claimableAmount,
      minClaim: 20,
      lastClaimAt: userRow?.last_cashback_at ?? 0,
    },
  });
});

app.post('/api/rewards/spin', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const now = Date.now();
  const cooldownMs = 24 * 60 * 60 * 1000;

  let chosenIdx = 0;
  const roll = crypto.randomInt(0, 100);
  let cumulative = 0;
  for (let i = 0; i < SPIN_SEGMENT_WEIGHTS.length; i++) {
    cumulative += SPIN_SEGMENT_WEIGHTS[i];
    if (roll < cumulative) {
      chosenIdx = i;
      break;
    }
  }

  let basePrize = SPIN_WHEEL_SEGMENTS[chosenIdx];
  let vipMultiplier = 1;
  let finalPrize = basePrize;
  let newBalance = 0;

  try {
    const tx = db.transaction(() => {
      const depRow = db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) as totalDeposited
           FROM transactions WHERE user_id = ? AND type = 'DEPOSIT_MPESA' AND status = 'COMPLETED'`
        )
        .get(userId) as { totalDeposited: number };
      if ((depRow?.totalDeposited ?? 0) < 100) {
        throw new Error('DEPOSIT_REQUIRED');
      }

      const lastSpin = db
        .prepare(`SELECT created_at FROM daily_spins WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`)
        .get(userId) as { created_at: number } | undefined;
      if (lastSpin && now - lastSpin.created_at < cooldownMs) {
        throw new Error('COOLDOWN');
      }

      const wagerRow = db
        .prepare(`SELECT COALESCE(SUM(stake), 0) as total FROM bets WHERE user_id = ?`)
        .get(userId) as { total: number };
      const vip = computeVipTier(wagerRow?.total ?? 0);
      vipMultiplier = vip.spinMultiplier;
      finalPrize = Math.round(basePrize * vipMultiplier);

      db.prepare(
        `INSERT INTO daily_spins (id, user_id, base_prize, vip_multiplier, final_prize, segment_index, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(`spn_${crypto.randomBytes(6).toString('hex')}`, userId, basePrize, vipMultiplier, finalPrize, chosenIdx, now);

      db.prepare(`UPDATE users SET balance = balance + ? WHERE id = ?`).run(finalPrize, userId);
      const u = db.prepare(`SELECT balance, phone FROM users WHERE id = ?`).get(userId) as {
        balance: number;
        phone: string;
      };
      newBalance = Number(u.balance.toFixed(2));

      db.prepare(
        `INSERT INTO transactions (id, user_id, type, amount, phone, checkout_request_id, merchant_request_id, mpesa_receipt, mode, status, note, created_at, updated_at)
         VALUES (?, ?, 'PROMO_BONUS', ?, ?, NULL, NULL, ?, 'DAILY_SPIN', 'COMPLETED', 'Daily Bonus Wheel', ?, ?)`
      ).run(
        `tx_${crypto.randomBytes(8).toString('hex')}`,
        userId,
        finalPrize,
        u.phone,
        `SPIN-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        now,
        now
      );
    });
    tx();
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'DEPOSIT_REQUIRED') {
      res.status(403).json({ error: 'Deposit KES 100+ to unlock the Daily Spin wheel.' });
      return;
    }
    if (code === 'COOLDOWN') {
      res.status(429).json({ error: 'Daily Spin already claimed. Come back after 24 hours.' });
      return;
    }
    res.status(500).json({ error: 'Could not spin the wheel.' });
    return;
  }

  res.json({
    segmentIndex: chosenIdx,
    basePrize,
    vipMultiplier,
    finalPrize,
    balance: newBalance,
    nextSpinAt: now + cooldownMs,
  });
});

app.post('/api/rewards/cashback/claim', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const now = Date.now();
  let claimedAmount = 0;
  let newBalance = 0;

  try {
    const tx = db.transaction(() => {
      const uRow = db
        .prepare(`SELECT last_cashback_at, phone FROM users WHERE id = ?`)
        .get(userId) as { last_cashback_at: number; phone: string };
      const wagerRow = db
        .prepare(`SELECT COALESCE(SUM(stake), 0) as total FROM bets WHERE user_id = ?`)
        .get(userId) as { total: number };
      const vip = computeVipTier(wagerRow?.total ?? 0);
      const cb = computeUserCashbackInfo(userId, uRow?.last_cashback_at ?? 0, vip.cashbackRate);
      if (cb.claimableAmount < 20) {
        throw new Error('MIN_CASHBACK');
      }
      claimedAmount = cb.claimableAmount;
      db.prepare(`INSERT INTO cashback_claims (id, user_id, tier, loss_amount, rate, amount, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
        `cbk_${crypto.randomBytes(6).toString('hex')}`,
        userId,
        vip.tier,
        cb.netLoss,
        vip.cashbackRate,
        claimedAmount,
        now
      );
      db.prepare(`UPDATE users SET balance = balance + ?, last_cashback_at = ? WHERE id = ?`).run(
        claimedAmount,
        now,
        userId
      );
      const upd = db.prepare(`SELECT balance FROM users WHERE id = ?`).get(userId) as { balance: number };
      newBalance = Number(upd.balance.toFixed(2));
      db.prepare(
        `INSERT INTO transactions (id, user_id, type, amount, phone, checkout_request_id, merchant_request_id, mpesa_receipt, mode, status, note, created_at, updated_at)
         VALUES (?, ?, 'PROMO_BONUS', ?, ?, NULL, NULL, ?, 'CASHBACK', 'COMPLETED', ?, ?, ?)`
      ).run(
        `tx_${crypto.randomBytes(8).toString('hex')}`,
        userId,
        claimedAmount,
        uRow.phone,
        `CBK-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        `${vip.tier} Loss Cashback`,
        now,
        now
      );
    });
    tx();
  } catch (err) {
    if (err instanceof Error && err.message === 'MIN_CASHBACK') {
      res.status(400).json({ error: 'Minimum KES 20 cashback needed to claim.' });
      return;
    }
    res.status(500).json({ error: 'Could not claim cashback.' });
    return;
  }

  res.json({ claimedAmount, balance: newBalance });
});

// ================= LIVE TOURNAMENTS =================

app.get('/api/tournaments', (req, res) => {
  const header = req.headers.authorization;
  let viewerId: string | null = null;
  if (header && header.startsWith('Bearer ')) {
    const payload = verifyToken(header.slice(7).trim());
    if (payload) viewerId = payload.sub;
  }

  const list = db
    .prepare(
      `SELECT id, title, cadence, prize_pool as prizePool, status, starts_at as startsAt, ends_at as endsAt
       FROM tournaments
       ORDER BY CASE WHEN status = 'ACTIVE' THEN 0 ELSE 1 END, ends_at ASC`
    )
    .all() as Array<{
    id: string;
    title: string;
    cadence: string;
    prizePool: number;
    status: string;
    startsAt: number;
    endsAt: number;
  }>;

  const tournaments = list.map((t) => {
    const allEntries = db
      .prepare(
        `SELECT participant_id as participantId, username, points, best_multiplier as bestMultiplier, is_bot as isBot
         FROM tournament_entries
         WHERE tournament_id = ?
         ORDER BY points DESC, best_multiplier DESC`
      )
      .all(t.id) as Array<{
      participantId: string;
      username: string;
      points: number;
      bestMultiplier: number;
      isBot: number;
    }>;

    const myIndex = viewerId ? allEntries.findIndex((e) => e.participantId === viewerId) : -1;
    const myEntry = myIndex >= 0 ? { ...allEntries[myIndex], rank: myIndex + 1 } : null;

    return {
      ...t,
      entries: allEntries.slice(0, 12).map((e, i) => ({
        rank: i + 1,
        participantId: e.participantId,
        username: e.username,
        points: e.points,
        bestMultiplier: Number(e.bestMultiplier.toFixed(2)),
        isMe: viewerId ? e.participantId === viewerId : false,
      })),
      myEntry,
    };
  });

  res.json({ tournaments });
});

app.post('/api/admin/tournaments', requireAdmin, (req: AuthenticatedRequest, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const cadence = req.body?.cadence === 'Daily' ? 'Daily' : 'Weekly';
  const prizePool = Math.round(Number(req.body?.prizePool) * 100) / 100;
  const durationDays = Math.max(1, Math.min(30, Math.round(Number(req.body?.durationDays || 7))));

  if (title.length < 3 || title.length > 80) {
    res.status(400).json({ error: 'Tournament title must be 3–80 characters.' });
    return;
  }
  if (!Number.isFinite(prizePool) || prizePool < 500 || prizePool > 1000000) {
    res.status(400).json({ error: 'Prize pool must be between KES 500 and KES 1,000,000.' });
    return;
  }

  const now = Date.now();
  const id = `trn_${crypto.randomBytes(6).toString('hex')}`;
  const endsAt = now + durationDays * 24 * 60 * 60 * 1000;
  db.prepare(
    `INSERT INTO tournaments (id, title, cadence, prize_pool, status, starts_at, ends_at, created_at)
     VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, ?)`
  ).run(id, title, cadence, prizePool, now, endsAt, now);

  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'ADMIN_TOURNAMENT_CREATED', NULL, ?, ?)`
  ).run(`log_${crypto.randomBytes(6).toString('hex')}`, req.authUser!.id, `Created tournament ${title} (KES ${prizePool})`, now);

  res.status(201).json({ ok: true, id });
});

app.post('/api/admin/tournaments/:id/award', requireAdmin, (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const now = Date.now();
  const t = db.prepare(`SELECT * FROM tournaments WHERE id = ?`).get(id) as
    | { id: string; title: string; prize_pool: number; status: string }
    | undefined;
  if (!t) {
    res.status(404).json({ error: 'Tournament not found.' });
    return;
  }
  if (t.status !== 'ACTIVE') {
    res.status(400).json({ error: 'Tournament already settled.' });
    return;
  }

  const topEntries = db
    .prepare(
      `SELECT participant_id as participantId, username, is_bot as isBot
       FROM tournament_entries
       WHERE tournament_id = ?
       ORDER BY points DESC, best_multiplier DESC
       LIMIT 3`
    )
    .all(id) as Array<{ participantId: string; username: string; isBot: number }>;

  const shares = [0.5, 0.3, 0.2];
  let realWinnersPaid = 0;

  const tx = db.transaction(() => {
    topEntries.forEach((entry, idx) => {
      const prize = Math.round(t.prize_pool * shares[idx]);
      if (entry.isBot === 0 && prize > 0) {
        const u = db.prepare(`SELECT phone FROM users WHERE id = ?`).get(entry.participantId) as
          | { phone: string }
          | undefined;
        if (u) {
          realWinnersPaid++;
          db.prepare(`UPDATE users SET balance = balance + ? WHERE id = ?`).run(prize, entry.participantId);
          db.prepare(
            `INSERT INTO transactions (id, user_id, type, amount, phone, checkout_request_id, merchant_request_id, mpesa_receipt, mode, status, note, created_at, updated_at)
             VALUES (?, ?, 'PROMO_BONUS', ?, ?, NULL, NULL, ?, 'TOURNAMENT', 'COMPLETED', ?, ?, ?)`
          ).run(
            `tx_${crypto.randomBytes(8).toString('hex')}`,
            entry.participantId,
            prize,
            u.phone,
            `TRN-${idx + 1}`,
            `${t.title} (#${idx + 1} Prize)`,
            now,
            now
          );
          db.prepare(
            `INSERT INTO player_notifications (id, user_id, title, message, kind, is_read, created_at)
             VALUES (?, ?, ?, ?, 'tournament', 0, ?)`
          ).run(
            `ntf_${crypto.randomBytes(6).toString('hex')}`,
            entry.participantId,
            `Tournament Prize Won (#${idx + 1})`,
            `You placed #${idx + 1} in ${t.title} and won KES ${prize.toLocaleString('en-KE')}!`,
            now
          );
        }
      }
    });

    db.prepare(`UPDATE tournaments SET status = 'COMPLETED', ends_at = ? WHERE id = ?`).run(now, id);
    db.prepare(
      `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
       VALUES (?, ?, 'ADMIN_TOURNAMENT_SETTLED', NULL, ?, ?)`
    ).run(
      `log_${crypto.randomBytes(6).toString('hex')}`,
      req.authUser!.id,
      `Settled ${t.title}; paid ${realWinnersPaid} player winner(s)`,
      now
    );
  });
  tx();

  if (realWinnersPaid > 0) {
    aviatorEngine.broadcastNotificationsUpdate();
  }

  res.json({ ok: true, realWinnersPaid });
});

// ================= PLAYER NOTIFICATIONS & BULK ADMIN MESSAGING =================

app.get('/api/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const rows = db
    .prepare(
      `SELECT id, title, message, kind, is_read as isRead, created_at as createdAt
       FROM player_notifications
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 25`
    )
    .all(userId) as Array<{ id: string; title: string; message: string; kind: string; isRead: number; createdAt: number }>;
  const unreadCount = rows.filter((r) => !r.isRead).length;
  res.json({ notifications: rows, unreadCount });
});

app.post('/api/notifications/read', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare(`UPDATE player_notifications SET is_read = 1 WHERE user_id = ?`).run(req.authUser!.id);
  res.json({ ok: true });
});

app.post('/api/admin/notifications/broadcast', requireAdmin, (req: AuthenticatedRequest, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const audience = req.body?.audience === 'depositors' ? 'depositors' : 'all';
  const postToChat = Boolean(req.body?.postToChat);

  if (title.length < 2 || title.length > 80) {
    res.status(400).json({ error: 'Title must be 2–80 characters.' });
    return;
  }
  if (message.length < 2 || message.length > 300) {
    res.status(400).json({ error: 'Message must be 2–300 characters.' });
    return;
  }

  const now = Date.now();
  const recipients =
    audience === 'depositors'
      ? (db
          .prepare(
            `SELECT DISTINCT u.id FROM users u
             JOIN transactions t ON t.user_id = u.id
             WHERE u.status = 'active' AND t.type = 'DEPOSIT_MPESA' AND t.status = 'COMPLETED'`
          )
          .all() as Array<{ id: string }>)
      : (db.prepare(`SELECT id FROM users WHERE status = 'active'`).all() as Array<{ id: string }>);

  const insertNotif = db.prepare(
    `INSERT INTO player_notifications (id, user_id, title, message, kind, is_read, created_at)
     VALUES (?, ?, ?, ?, 'admin', 0, ?)`
  );
  const tx = db.transaction(() => {
    for (const r of recipients) {
      insertNotif.run(`ntf_${crypto.randomBytes(6).toString('hex')}`, r.id, title, message, now);
    }
    if (postToChat) {
      const msgId = `msg_${crypto.randomBytes(6).toString('hex')}`;
      const chatText = `${title}: ${message}`;
      db.prepare(
        `INSERT INTO chat_messages (id, user_id, username, message, kind, rain_amount, rain_slots, rain_remaining_slots, created_at)
         VALUES (?, ?, 'BETKENYA Official', ?, 'offer', 0, 0, 0, ?)`
      ).run(msgId, req.authUser!.id, chatText, now);
      aviatorEngine.broadcastChatEvent({
        id: msgId,
        user_id: req.authUser!.id,
        username: 'BETKENYA Official',
        message: chatText,
        kind: 'offer',
        rain_amount: 0,
        rain_slots: 0,
        rain_remaining_slots: 0,
        created_at: now,
      });
    }
    db.prepare(
      `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
       VALUES (?, ?, 'ADMIN_BULK_MESSAGE', NULL, ?, ?)`
    ).run(
      `log_${crypto.randomBytes(6).toString('hex')}`,
      req.authUser!.id,
      `Sent '${title}' to ${recipients.length} (${audience})`,
      now
    );
  });
  tx();

  aviatorEngine.broadcastNotificationsUpdate();
  res.json({ ok: true, sentCount: recipients.length });
});

app.get('/api/admin/notifications', requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT MIN(n.id) as sampleId,
              n.title,
              n.message,
              n.kind,
              COUNT(*) as recipientCount,
              COALESCE(SUM(n.is_read), 0) as readCount,
              CASE WHEN COUNT(*) = 1 THEN COALESCE(MAX(u.full_name), '1 player') ELSE COUNT(*) || ' players' END as recipientPreview,
              n.created_at as createdAt
       FROM player_notifications n
       LEFT JOIN users u ON u.id = n.user_id
       GROUP BY n.title, n.message, n.kind, n.created_at
       ORDER BY n.created_at DESC
       LIMIT 50`
    )
    .all();
  res.json({ notifications: rows });
});

app.delete('/api/admin/notifications/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const row = db
    .prepare(`SELECT id, title, message, kind, created_at FROM player_notifications WHERE id = ?`)
    .get(id) as { id: string; title: string; message: string; kind: string; created_at: number } | undefined;

  if (!row) {
    res.status(404).json({ error: 'Notification not found.' });
    return;
  }

  const del = db
    .prepare(`DELETE FROM player_notifications WHERE title = ? AND message = ? AND kind = ? AND created_at = ?`)
    .run(row.title, row.message, row.kind, row.created_at);

  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'ADMIN_NOTIFICATION_DELETED', NULL, ?, ?)`
  ).run(
    `log_${crypto.randomBytes(6).toString('hex')}`,
    req.authUser!.id,
    `Deleted notification '${row.title}' (${del.changes} recipient(s))`,
    Date.now()
  );

  aviatorEngine.broadcastNotificationsUpdate();
  res.json({ ok: true, deletedCount: del.changes });
});

app.delete('/api/admin/notifications', requireAdmin, (req: AuthenticatedRequest, res) => {
  const del = db.prepare(`DELETE FROM player_notifications`).run();
  db.prepare(
    `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
     VALUES (?, ?, 'ADMIN_NOTIFICATIONS_CLEARED', NULL, ?, ?)`
  ).run(
    `log_${crypto.randomBytes(6).toString('hex')}`,
    req.authUser!.id,
    `Cleared all notifications (${del.changes} record(s))`,
    Date.now()
  );

  aviatorEngine.broadcastNotificationsUpdate();
  res.json({ ok: true, deletedCount: del.changes });
});

// ================= ADMIN WITHDRAWAL QUEUE & PLATFORM SETTINGS =================

app.get('/api/admin/withdrawals/pending', requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT t.*, u.full_name as userName, u.email as userEmail
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       WHERE t.type = 'WITHDRAW_MPESA' AND t.status = 'PENDING_APPROVAL'
       ORDER BY t.created_at ASC`
    )
    .all();
  res.json({ withdrawals: rows });
});

app.post('/api/admin/withdrawals/:id/resolve', requireAdmin, async (req: AuthenticatedRequest, res) => {
  const txId = String(req.params.id);
  const action = req.body?.action === 'approve' ? 'approve' : req.body?.action === 'decline' ? 'decline' : null;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 120) : '';
  const manualReceipt =
    typeof req.body?.mpesaReceipt === 'string' ? req.body.mpesaReceipt.trim().toUpperCase() : '';
  if (!action) {
    res.status(400).json({ error: 'Action must be approve or decline.' });
    return;
  }

  const row = db
    .prepare(
      `SELECT t.id, t.user_id, t.amount, t.phone, t.status, u.full_name
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       WHERE t.id = ? AND t.type = 'WITHDRAW_MPESA'`
    )
    .get(txId) as
    | { id: string; user_id: string; amount: number; phone: string | null; status: string; full_name: string }
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Withdrawal request not found.' });
    return;
  }
  if (row.status !== 'PENDING_APPROVAL') {
    res.status(409).json({ error: 'Withdrawal already processed.' });
    return;
  }

  const now = Date.now();

  if (action === 'approve' && !manualReceipt && isB2cConfigured() && row.phone) {
    try {
      const b2c = await initiateB2CPayout({
        phone: row.phone,
        amount: row.amount,
        remarks: `BETKENYA withdrawal ${txId.slice(-6)}`,
        occasion: 'BETKENYA Payout',
        resultUrl: buildMpesaCallbackUrl('/api/mpesa/b2c/result'),
        timeoutUrl: buildMpesaCallbackUrl('/api/mpesa/b2c/timeout'),
      });
      db.transaction(() => {
        db.prepare(
          `UPDATE transactions SET status = 'PENDING', mode = 'MPESA_B2C', checkout_request_id = ?, merchant_request_id = ?, note = ?, updated_at = ? WHERE id = ?`
        ).run(b2c.conversationId, b2c.originatorConversationId, b2c.responseDescription, now, txId);
        db.prepare(
          `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
           VALUES (?, ?, 'WITHDRAWAL_B2C_DISPATCHED', ?, ?, ?)`
        ).run(
          `log_${crypto.randomBytes(6).toString('hex')}`,
          req.authUser!.id,
          row.user_id,
          `Dispatched M-Pesa B2C KES ${row.amount.toFixed(2)}`,
          now
        );
      })();
      res.json({ ok: true, action: 'b2c_dispatched', mpesaReceipt: null });
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'M-Pesa B2C dispatch failed';
      res.status(502).json({ error: msg });
      return;
    }
  }

  if (action === 'approve' && !/^[A-Z0-9]{8,14}$/.test(manualReceipt)) {
    res.status(400).json({
      error: 'Enter the real M-Pesa confirmation receipt code (8–14 characters) after sending payout.',
    });
    return;
  }

  try {
    const tx = db.transaction(() => {
      const fresh = db.prepare(`SELECT status FROM transactions WHERE id = ?`).get(txId) as { status: string };
      if (fresh.status !== 'PENDING_APPROVAL') throw new Error('ALREADY_RESOLVED');

      if (action === 'approve') {
        db.prepare(
          `UPDATE transactions SET status = 'COMPLETED', mpesa_receipt = ?, note = ?, updated_at = ? WHERE id = ?`
        ).run(manualReceipt, 'Sent via M-Pesa', now, txId);
        db.prepare(
          `INSERT INTO player_notifications (id, user_id, title, message, kind, is_read, created_at)
           VALUES (?, ?, 'Withdrawal Approved', ?, 'wallet', 0, ?)`
        ).run(
          `ntf_${crypto.randomBytes(6).toString('hex')}`,
          row.user_id,
          `Your M-Pesa withdrawal of KES ${row.amount.toLocaleString('en-KE')} has been sent (${manualReceipt}).`,
          now
        );
      } else {
        db.prepare(`UPDATE transactions SET status = 'FAILED', note = ?, updated_at = ? WHERE id = ?`).run(
          reason || 'Declined by review — refunded to wallet',
          now,
          txId
        );
        db.prepare(`UPDATE users SET balance = balance + ? WHERE id = ?`).run(row.amount, row.user_id);
        db.prepare(
          `INSERT INTO player_notifications (id, user_id, title, message, kind, is_read, created_at)
           VALUES (?, ?, 'Withdrawal Refunded', ?, 'wallet', 0, ?)`
        ).run(
          `ntf_${crypto.randomBytes(6).toString('hex')}`,
          row.user_id,
          `Your withdrawal of KES ${row.amount.toLocaleString('en-KE')} was returned to your wallet.${reason ? ` (${reason})` : ''}`,
          now
        );
      }

      db.prepare(
        `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        `log_${crypto.randomBytes(6).toString('hex')}`,
        req.authUser!.id,
        action === 'approve' ? 'WITHDRAWAL_APPROVED' : 'WITHDRAWAL_DECLINED',
        row.user_id,
        `${action.toUpperCase()} KES ${row.amount.toFixed(2)}${manualReceipt ? ` (${manualReceipt})` : ''}${reason ? ` — ${reason}` : ''}`,
        now
      );
    });
    tx();
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'ALREADY_RESOLVED') {
      res.status(409).json({ error: 'Withdrawal already processed.' });
      return;
    }
    res.status(500).json({ error: 'Could not resolve withdrawal.' });
    return;
  }

  if (action === 'approve') {
    aviatorEngine.broadcastWithdrawalNotice(row.full_name, row.amount);
  }
  aviatorEngine.broadcastNotificationsUpdate();

  res.json({ ok: true, action, mpesaReceipt: action === 'approve' ? manualReceipt : null });
});

app.get('/api/admin/settings', requireAdmin, (_req, res) => {
  res.json({ settings: getPlatformSettings() });
});

app.patch('/api/admin/settings', requireAdmin, (req: AuthenticatedRequest, res) => {
  const {
    withdrawAutoLimit,
    firstDepositBonusPct,
    firstDepositBonusCap,
    firstDepositMin,
    referralDepositBonus,
    referralBetCommissionPct,
  } = req.body as Partial<Record<string, number>>;

  const updates: Array<[string, number, number, number]> = [
    ['withdraw_auto_limit', Number(withdrawAutoLimit), 100, 150000],
    ['first_deposit_bonus_pct', Number(firstDepositBonusPct), 0, 300],
    ['first_deposit_bonus_cap', Number(firstDepositBonusCap), 0, 100000],
    ['first_deposit_min', Number(firstDepositMin), 100, 50000],
    ['referral_deposit_bonus', Number(referralDepositBonus), 0, 5000],
    ['referral_bet_commission_pct', Number(referralBetCommissionPct), 0, 10],
  ];

  const now = Date.now();
  const upsert = db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  );
  const tx = db.transaction(() => {
    for (const [key, val, min, max] of updates) {
      if (Number.isFinite(val)) {
        const clamped = Math.max(min, Math.min(max, Math.round(val * 100) / 100));
        upsert.run(key, String(clamped), now);
      }
    }
    db.prepare(
      `INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, details, created_at)
       VALUES (?, ?, 'ADMIN_SETTINGS_UPDATED', NULL, 'Updated payout & bonus rules', ?)`
    ).run(`log_${crypto.randomBytes(6).toString('hex')}`, req.authUser!.id, now);
  });
  tx();

  res.json({ settings: getPlatformSettings() });
});

// ================= SUPPORT TICKETS =================

app.get('/api/support/tickets', requireAuth, (req: AuthenticatedRequest, res) => {
  const tickets = db
    .prepare(
      `SELECT id, user_id as userId, subject, category, reference_code as referenceCode, status, created_at as createdAt, updated_at as updatedAt
       FROM support_tickets WHERE user_id = ? ORDER BY updated_at DESC LIMIT 30`
    )
    .all(req.authUser!.id) as Array<{
    id: string;
    userId: string;
    subject: string;
    category: string;
    referenceCode: string | null;
    status: string;
    createdAt: number;
    updatedAt: number;
  }>;

  const msgStmt = db.prepare(
    `SELECT id, ticket_id as ticketId, sender_id as senderId, sender_role as senderRole, sender_name as senderName, message, created_at as createdAt
     FROM ticket_messages WHERE ticket_id = ? ORDER BY created_at ASC`
  );

  res.json({
    tickets: tickets.map((t) => ({
      ...t,
      messages: msgStmt.all(t.id),
    })),
  });
});

app.post('/api/support/tickets', requireAuth, (req: AuthenticatedRequest, res) => {
  const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
  const category = typeof req.body?.category === 'string' ? req.body.category.trim() : 'General';
  const referenceCode = typeof req.body?.referenceCode === 'string' ? req.body.referenceCode.trim().slice(0, 40) : '';
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';

  if (subject.length < 3 || subject.length > 100) {
    res.status(400).json({ error: 'Subject must be between 3 and 100 characters.' });
    return;
  }
  if (message.length < 5 || message.length > 800) {
    res.status(400).json({ error: 'Message must be between 5 and 800 characters.' });
    return;
  }

  const now = Date.now();
  const ticketId = `tkt_${crypto.randomBytes(6).toString('hex')}`;
  const msgId = `tmsg_${crypto.randomBytes(6).toString('hex')}`;

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO support_tickets (id, user_id, subject, category, reference_code, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'OPEN', ?, ?)`
    ).run(ticketId, req.authUser!.id, subject, category.slice(0, 40), referenceCode || null, now, now);

    db.prepare(
      `INSERT INTO ticket_messages (id, ticket_id, sender_id, sender_role, sender_name, message, created_at)
       VALUES (?, ?, ?, 'player', ?, ?, ?)`
    ).run(msgId, ticketId, req.authUser!.id, req.authUser!.full_name, message, now);
  });
  tx();

  res.status(201).json({ ok: true, id: ticketId });
});

app.post('/api/support/tickets/:id/reply', requireAuth, (req: AuthenticatedRequest, res) => {
  const ticketId = String(req.params.id);
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (message.length < 1 || message.length > 800) {
    res.status(400).json({ error: 'Reply must be between 1 and 800 characters.' });
    return;
  }

  const ticket = db
    .prepare(`SELECT id, status FROM support_tickets WHERE id = ? AND user_id = ?`)
    .get(ticketId, req.authUser!.id) as { id: string; status: string } | undefined;
  if (!ticket) {
    res.status(404).json({ error: 'Ticket not found.' });
    return;
  }
  if (ticket.status === 'RESOLVED') {
    res.status(400).json({ error: 'This ticket is marked resolved. Open a new ticket if needed.' });
    return;
  }

  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO ticket_messages (id, ticket_id, sender_id, sender_role, sender_name, message, created_at)
       VALUES (?, ?, ?, 'player', ?, ?, ?)`
    ).run(`tmsg_${crypto.randomBytes(6).toString('hex')}`, ticketId, req.authUser!.id, req.authUser!.full_name, message, now);
    db.prepare(`UPDATE support_tickets SET status = 'OPEN', updated_at = ? WHERE id = ?`).run(now, ticketId);
  });
  tx();

  res.json({ ok: true });
});

app.get('/api/admin/support/tickets', requireAdmin, (_req, res) => {
  const tickets = db
    .prepare(
      `SELECT t.id, t.user_id as userId, u.full_name as userName, u.phone as userPhone, u.email as userEmail,
              t.subject, t.category, t.reference_code as referenceCode, t.status, t.created_at as createdAt, t.updated_at as updatedAt
       FROM support_tickets t
       JOIN users u ON u.id = t.user_id
       ORDER BY CASE WHEN t.status = 'OPEN' THEN 0 WHEN t.status = 'REPLIED' THEN 1 ELSE 2 END, t.updated_at DESC
       LIMIT 60`
    )
    .all() as Array<Record<string, unknown>>;

  const msgStmt = db.prepare(
    `SELECT id, ticket_id as ticketId, sender_id as senderId, sender_role as senderRole, sender_name as senderName, message, created_at as createdAt
     FROM ticket_messages WHERE ticket_id = ? ORDER BY created_at ASC`
  );

  res.json({
    tickets: tickets.map((t) => ({
      ...t,
      messages: msgStmt.all(t.id),
    })),
  });
});

app.post('/api/admin/support/tickets/:id/reply', requireAdmin, (req: AuthenticatedRequest, res) => {
  const ticketId = String(req.params.id);
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (message.length < 1 || message.length > 800) {
    res.status(400).json({ error: 'Reply must be between 1 and 800 characters.' });
    return;
  }

  const ticket = db
    .prepare(`SELECT id, user_id, subject FROM support_tickets WHERE id = ?`)
    .get(ticketId) as { id: string; user_id: string; subject: string } | undefined;
  if (!ticket) {
    res.status(404).json({ error: 'Ticket not found.' });
    return;
  }

  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO ticket_messages (id, ticket_id, sender_id, sender_role, sender_name, message, created_at)
       VALUES (?, ?, ?, 'admin', 'BETKENYA Support', ?, ?)`
    ).run(`tmsg_${crypto.randomBytes(6).toString('hex')}`, ticketId, req.authUser!.id, message, now);
    db.prepare(`UPDATE support_tickets SET status = 'REPLIED', updated_at = ? WHERE id = ?`).run(now, ticketId);
    db.prepare(
      `INSERT INTO player_notifications (id, user_id, title, message, kind, is_read, created_at)
       VALUES (?, ?, ?, ?, 'support', 0, ?)`
    ).run(
      `ntf_${crypto.randomBytes(6).toString('hex')}`,
      ticket.user_id,
      `Support Reply: ${ticket.subject}`,
      message.slice(0, 140),
      now
    );
  });
  tx();
  aviatorEngine.broadcastNotificationsUpdate();

  res.json({ ok: true });
});

app.patch('/api/admin/support/tickets/:id/status', requireAdmin, (req: AuthenticatedRequest, res) => {
  const ticketId = String(req.params.id);
  const status = req.body?.status;
  if (status !== 'OPEN' && status !== 'REPLIED' && status !== 'RESOLVED') {
    res.status(400).json({ error: 'Invalid status.' });
    return;
  }
  const upd = db.prepare(`UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?`).run(status, Date.now(), ticketId);
  if (upd.changes === 0) {
    res.status(404).json({ error: 'Ticket not found.' });
    return;
  }
  res.json({ ok: true });
});

async function startServer() {
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (reqUrl.pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket, req) => {
    const tagged = ws as WebSocket & { userId?: string; role?: string };
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const token = reqUrl.searchParams.get('token');
    if (token) {
      const payload = verifyToken(token);
      if (payload) {
        const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(payload.sub) as
          | { id: string; role: string }
          | undefined;
        if (user) {
          tagged.userId = user.id;
          tagged.role = user.role;
          if (user.role === 'admin') {
            aviatorEngine.registerAdminSocket(ws);
          }
        }
      }
    }

    ws.send(JSON.stringify({ type: 'game:state', data: aviatorEngine.getPublicSnapshot() }));

    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(raw.toString()) as { type?: string; token?: string };
        if (parsed.type === 'auth') {
          if (!parsed.token) {
            tagged.userId = undefined;
            tagged.role = undefined;
            aviatorEngine.unregisterSocket(ws);
            return;
          }
          const payload = verifyToken(parsed.token);
          if (payload) {
            const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(payload.sub) as
              | { id: string; role: string }
              | undefined;
            if (user) {
              tagged.userId = user.id;
              tagged.role = user.role;
              if (user.role === 'admin') {
                aviatorEngine.registerAdminSocket(ws);
              } else {
                aviatorEngine.unregisterSocket(ws);
              }
            }
          }
        }
      } catch {
        // Ignore malformed messages
      }
    });

    ws.on('close', () => {
      aviatorEngine.unregisterSocket(ws);
    });
  });

  aviatorEngine.attachWebSocketServer(wss);
  aviatorEngine.start();

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = 3000;
  server.listen(port, '0.0.0.0', () => {
    console.log(`BETKENYA server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start BETKENYA server:', err);
  process.exit(1);
});
