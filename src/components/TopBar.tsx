import { Bell, LogOut } from 'lucide-react';
import type { PublicUser } from '../types';
import { formatKes } from '../utils/api';

export type ActiveTab = 'aviator' | 'demo' | 'rewards' | 'wallet' | 'bets' | 'support' | 'account' | 'admin';

interface TopBarProps {
  user: PublicUser | null;
  activeTab: ActiveTab;
  demoBalance: number;
  unreadNotifications?: number;
  onSelectTab: (tab: ActiveTab) => void;
  onToggleNotifications?: () => void;
  onOpenAuth: (mode: 'signup' | 'login') => void;
  onLogout: () => void;
}

export function TopBar({
  user,
  activeTab,
  demoBalance,
  unreadNotifications = 0,
  onSelectTab,
  onToggleNotifications,
  onOpenAuth,
  onLogout,
}: TopBarProps) {
  const showAdminLink = user?.role === 'admin';
  const isDemo = activeTab === 'demo';

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#090C12]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-6 px-4 py-3 sm:px-6">
        {/* Zone 1: Single-line brand wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('aviator')}
          className="font-display text-xl font-extrabold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded"
        >
          BET<span className="text-rose-500">KENYA</span>
        </button>

        {/* Zone 2: Clean text navigation links */}
        <nav className="hidden lg:flex items-center gap-6 text-sm font-medium">
          <button
            type="button"
            onClick={() => onSelectTab('aviator')}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
              activeTab === 'aviator'
                ? 'text-white border-b-2 border-rose-500'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Live Aviator
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('demo')}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
              activeTab === 'demo'
                ? 'text-amber-300 border-b-2 border-amber-400'
                : 'text-amber-300/80 hover:text-amber-200'
            }`}
          >
            Demo
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('rewards')}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
              activeTab === 'rewards'
                ? 'text-white border-b-2 border-rose-500'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Rewards
          </button>
          <button
            type="button"
            onClick={() => (user ? onSelectTab('wallet') : onOpenAuth('signup'))}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
              activeTab === 'wallet'
                ? 'text-white border-b-2 border-rose-500'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            M-Pesa Wallet
          </button>
          <button
            type="button"
            onClick={() => (user ? onSelectTab('bets') : onOpenAuth('signup'))}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
              activeTab === 'bets'
                ? 'text-white border-b-2 border-rose-500'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            My Bets
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('support')}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
              activeTab === 'support'
                ? 'text-white border-b-2 border-rose-500'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Support
          </button>
          <button
            type="button"
            onClick={() => (user ? onSelectTab('account') : onOpenAuth('signup'))}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
              activeTab === 'account'
                ? 'text-white border-b-2 border-rose-500'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Account
          </button>
          {showAdminLink && (
            <button
              type="button"
              onClick={() => onSelectTab('admin')}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                activeTab === 'admin'
                  ? 'text-amber-400 border-b-2 border-amber-400'
                  : 'text-amber-300/80 hover:text-amber-300'
              }`}
            >
              Admin Console
            </button>
          )}
        </nav>

        {/* Zone 3: Explicit DEMO / REAL balance indicator + action */}
        <div className="flex items-center gap-3 shrink-0">
          {isDemo ? (
            <>
              <div className="text-right hidden sm:block">
                <div className="flex items-center justify-end gap-1.5">
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-amber-300 border border-amber-500/35">
                    DEMO
                  </span>
                  <span className="font-mono text-sm font-semibold text-amber-300 tabular-nums whitespace-nowrap">
                    {formatKes(demoBalance)}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400">Practice · Cannot Withdraw</div>
              </div>
              <button
                type="button"
                onClick={() => onSelectTab('aviator')}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Go to Live
              </button>
              {user && (
                <button
                  type="button"
                  onClick={onLogout}
                  title="Sign Out"
                  aria-label="Sign Out"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-slate-400 hover:bg-white/5 hover:text-white transition-colors shrink-0 cursor-pointer"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              )}
            </>
          ) : user ? (
            <>
              <div className="text-right hidden sm:block">
                <div className="flex items-center justify-end gap-1.5">
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-emerald-300 border border-emerald-500/35">
                    REAL
                  </span>
                  <span className="font-mono text-sm font-semibold text-emerald-400 tabular-nums whitespace-nowrap">
                    {formatKes(user.balance)}
                  </span>
                </div>
                <div className="text-xs text-slate-400 truncate max-w-[140px]">{user.fullName}</div>
              </div>
              {onToggleNotifications && (
                <button
                  type="button"
                  onClick={onToggleNotifications}
                  title="Notifications"
                  aria-label="Notifications"
                  className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 hover:text-white transition-colors shrink-0 cursor-pointer"
                >
                  <Bell className="h-4 w-4" />
                  {unreadNotifications > 0 && (
                    <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                      {unreadNotifications > 9 ? '9+' : unreadNotifications}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => onSelectTab('wallet')}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Deposit
              </button>
              <button
                type="button"
                onClick={onLogout}
                title="Sign Out"
                aria-label="Sign Out"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-slate-400 hover:bg-white/5 hover:text-white transition-colors shrink-0 cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="text-sm font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0 px-2 py-2 cursor-pointer"
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('signup')}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign Up
              </button>
            </>
          )}
        </div>
      </div>

      {/* Compact mobile navigation row */}
      <div className="flex lg:hidden items-center justify-between gap-2 border-t border-white/[0.06] px-4 py-2 overflow-x-auto">
        <div className="flex items-center gap-4 text-xs font-medium">
          <button
            type="button"
            onClick={() => onSelectTab('aviator')}
            className={`whitespace-nowrap shrink-0 py-1 ${activeTab === 'aviator' ? 'text-rose-400 font-semibold' : 'text-slate-400'}`}
          >
            Live
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('demo')}
            className={`whitespace-nowrap shrink-0 py-1 ${activeTab === 'demo' ? 'text-amber-300 font-semibold' : 'text-amber-300/80'}`}
          >
            Demo
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('rewards')}
            className={`whitespace-nowrap shrink-0 py-1 ${activeTab === 'rewards' ? 'text-rose-400 font-semibold' : 'text-slate-400'}`}
          >
            Rewards
          </button>
          <button
            type="button"
            onClick={() => (user ? onSelectTab('wallet') : onOpenAuth('signup'))}
            className={`whitespace-nowrap shrink-0 py-1 ${activeTab === 'wallet' ? 'text-rose-400 font-semibold' : 'text-slate-400'}`}
          >
            Wallet
          </button>
          <button
            type="button"
            onClick={() => (user ? onSelectTab('bets') : onOpenAuth('signup'))}
            className={`whitespace-nowrap shrink-0 py-1 ${activeTab === 'bets' ? 'text-rose-400 font-semibold' : 'text-slate-400'}`}
          >
            My Bets
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('support')}
            className={`whitespace-nowrap shrink-0 py-1 ${activeTab === 'support' ? 'text-rose-400 font-semibold' : 'text-slate-400'}`}
          >
            Support
          </button>
          <button
            type="button"
            onClick={() => (user ? onSelectTab('account') : onOpenAuth('signup'))}
            className={`whitespace-nowrap shrink-0 py-1 ${activeTab === 'account' ? 'text-rose-400 font-semibold' : 'text-slate-400'}`}
          >
            Account
          </button>
          {showAdminLink && (
            <button
              type="button"
              onClick={() => onSelectTab('admin')}
              className={`whitespace-nowrap shrink-0 py-1 ${activeTab === 'admin' ? 'text-amber-400 font-semibold' : 'text-amber-300/80'}`}
            >
              Admin
            </button>
          )}
        </div>
        {isDemo ? (
          <span className="font-mono text-xs font-semibold text-amber-300 tabular-nums whitespace-nowrap shrink-0">
            DEMO {formatKes(demoBalance)}
          </span>
        ) : user ? (
          <span className="font-mono text-xs font-semibold text-emerald-400 tabular-nums whitespace-nowrap shrink-0">
            REAL {formatKes(user.balance)}
          </span>
        ) : null}
      </div>
    </header>
  );
}
