import { useState } from 'react';
import { Plane, X } from 'lucide-react';
import type { PublicUser } from '../types';
import { apiRequest } from '../utils/api';

interface AuthModalProps {
  initialMode: 'signup' | 'login';
  onClose: () => void;
  onSuccess: (token: string, user: PublicUser) => void;
}

export function AuthModal({ initialMode, onClose, onSuccess }: AuthModalProps) {
  const [mode, setMode] = useState<'signup' | 'login'>(initialMode);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('ref')?.toUpperCase() || '';
    } catch {
      return '';
    }
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'signup') {
        const res = await apiRequest<{ token: string; user: PublicUser }>('/api/auth/register', {
          method: 'POST',
          body: { fullName, phone, email, password, inviteCode: inviteCode.trim() || undefined },
        });
        onSuccess(res.token, res.user);
      } else {
        const res = await apiRequest<{ token: string; user: PublicUser }>('/api/auth/login', {
          method: 'POST',
          body: { identifier, password },
        });
        onSuccess(res.token, res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="relative grid w-full max-w-4xl overflow-hidden rounded-xl border border-white/10 bg-[#111622] shadow-2xl lg:grid-cols-2 lg:items-stretch">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute right-4 top-4 z-20 flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[#090C12]/80 text-slate-300 hover:text-white transition-colors cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Left Aviation Brand Panel */}
        <div className="relative hidden min-h-[420px] flex-col justify-end overflow-hidden bg-[#0B0F17] lg:flex">
          {!imgFailed ? (
            <img
              src="/src/assets/images/betkenya_aviator_hero_1795988881084.jpg"
              alt="BETKENYA Aviator Jet Takeoff"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="absolute inset-0 h-full w-full object-cover"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-rose-950/60 via-[#0B0F17] to-slate-900">
              <Plane className="h-24 w-24 text-rose-500/40" />
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#090C12] via-[#090C12]/65 to-transparent" />
          <div className="relative z-10 p-8">
            <div className="font-display text-2xl font-extrabold tracking-tight text-white">
              BET<span className="text-rose-500">KENYA</span> Aviator
            </div>
            <div className="mt-3 text-xs text-slate-400">
              18+ Play Responsibly
            </div>
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="p-6 sm:p-8">
          <div className="flex items-center gap-2 rounded-lg bg-[#0B0F17] p-1 border border-white/[0.06] w-fit">
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'signup' ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Create Account
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'login' ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Sign In
            </button>
          </div>

          <h2 className="mt-5 font-display text-2xl font-bold text-white">
            {mode === 'signup' ? 'Join BETKENYA' : 'Welcome Back'}
          </h2>

          {error && (
            <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-300">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {mode === 'signup' ? (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Full Name</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g., Brian Kamau"
                    className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-rose-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    M-Pesa Phone Number
                  </label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0712345678 or 254712345678"
                    className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 font-mono text-sm text-white placeholder-slate-500 focus:border-rose-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Email Address</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="brian@example.co.ke"
                    className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-rose-500 focus:outline-none"
                  />
                </div>
              </>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Phone Number or Email
                </label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="0712345678 or email@example.com"
                  className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-rose-500 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-rose-500 focus:outline-none"
              />
            </div>

            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Invitation Code (Optional)
                </label>
                <input
                  type="text"
                  maxLength={16}
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                  placeholder="e.g., BK7K9M2P"
                  className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 font-mono text-sm uppercase text-white placeholder-slate-500 focus:border-rose-500 focus:outline-none"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-rose-600 px-4 py-3 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {loading
                ? 'Please wait...'
                : mode === 'signup'
                  ? 'Create BETKENYA Account'
                  : 'Sign In to BETKENYA'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
