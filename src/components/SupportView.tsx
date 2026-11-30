import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, HelpCircle, LifeBuoy, MessageSquarePlus, Send } from 'lucide-react';
import type { PublicUser, SupportTicketItem } from '../types';
import { apiRequest, formatDateTime } from '../utils/api';

interface SupportViewProps {
  user: PublicUser | null;
  token: string | null;
  onRequireAuth: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const FAQ_ITEMS = [
  {
    q: 'How do I deposit funds via M-Pesa?',
    a: 'Open M-Pesa Wallet, enter your Safaricom number and amount (KES 100 – KES 150,000), then confirm the M-Pesa prompt on your phone. Your balance updates as soon as payment is confirmed.',
  },
  {
    q: 'How long do M-Pesa withdrawals take?',
    a: 'Standard withdrawals process right away to your M-Pesa number. Larger withdrawal requests may enter a short review queue before being released.',
  },
  {
    q: 'How do I claim Free-Bet Rain in Live Chat?',
    a: 'When Free-Bet Rain drops in the Aviator chat room, click Claim before spots run out. Accounts with KES 200 or more in total M-Pesa deposits are eligible to claim.',
  },
  {
    q: 'How do Invite Friends rewards work?',
    a: 'Share your personal invitation code or referral link from Account Settings. You earn a referral bonus when an invited friend completes a qualifying deposit of KES 200+, plus commission on their bets.',
  },
  {
    q: 'How do Daily Spin and VIP Cashback work?',
    a: 'Players who have deposited KES 100+ can spin the Daily Bonus Wheel once every 24 hours. Every bet you place also counts toward Silver, Gold, and VIP Platinum ranks for higher cashback and boosted wheel prizes.',
  },
];

export function SupportView({ user, token, onRequireAuth, onNotify }: SupportViewProps) {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [loading, setLoading] = useState(false);

  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('M-Pesa Deposit');
  const [referenceCode, setReferenceCode] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  const loadTickets = useCallback(async () => {
    if (!token) {
      setTickets([]);
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ tickets: SupportTicketItem[] }>('/api/support/tickets', { token });
      setTickets(res.tickets);
      if (res.tickets.length > 0) {
        setActiveTicketId((prev) => prev || res.tickets[0].id);
      }
    } catch {
      // Ignore silent failure
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  async function handleCreateTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ ok: boolean; id: string }>('/api/support/tickets', {
        method: 'POST',
        token,
        body: { subject, category, referenceCode, message },
      });
      setSubject('');
      setReferenceCode('');
      setMessage('');
      setActiveTicketId(res.id);
      onNotify('Support ticket submitted. Our team will reply shortly.', 'success');
      loadTickets();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not submit ticket.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !activeTicketId || !replyText.trim()) return;
    setSendingReply(true);
    try {
      await apiRequest(`/api/support/tickets/${activeTicketId}/reply`, {
        method: 'POST',
        token,
        body: { message: replyText.trim() },
      });
      setReplyText('');
      loadTickets();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not send reply.', 'error');
    } finally {
      setSendingReply(false);
    }
  }

  const activeTicket = tickets.find((t) => t.id === activeTicketId) || null;

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 space-y-6">
      <div className="border-b border-white/[0.08] pb-5">
        <h1 className="font-display text-2xl font-bold text-white">Help Center & Support</h1>
        <p className="mt-1 text-xs text-slate-400">
          Answers to common questions and direct support for M-Pesa, betting, or account help.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: FAQ + New Ticket Form */}
        <div className="space-y-6 lg:col-span-5">
          <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white mb-4">
              <HelpCircle className="h-4 w-4 text-amber-400" />
              <span>Frequently Asked Questions</span>
            </div>

            <div className="divide-y divide-white/[0.06]">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={idx} className="py-3 first:pt-0 last:pb-0">
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="flex w-full items-center justify-between gap-3 text-left text-xs font-semibold text-slate-200 hover:text-white cursor-pointer"
                    >
                      <span>{item.q}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && <p className="mt-2 text-xs leading-relaxed text-slate-400">{item.a}</p>}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#111622] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <MessageSquarePlus className="h-4 w-4 text-emerald-400" />
              <span>Open Support Ticket</span>
            </div>

            {!user ? (
              <div className="mt-4 space-y-3">
                <p className="text-xs text-slate-400">Sign in to message BETKENYA support directly.</p>
                <button
                  type="button"
                  onClick={onRequireAuth}
                  className="w-full rounded-lg bg-rose-600 py-2.5 text-xs font-semibold text-white hover:bg-rose-500 cursor-pointer"
                >
                  Sign In / Sign Up
                </button>
              </div>
            ) : (
              <form onSubmit={handleCreateTicket} className="mt-4 space-y-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">Category</label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-white focus:border-rose-500 focus:outline-none"
                    >
                      <option value="M-Pesa Deposit">M-Pesa Deposit</option>
                      <option value="Withdrawal">Withdrawal</option>
                      <option value="Betting Round">Betting Round</option>
                      <option value="Promo & Rewards">Promo & Rewards</option>
                      <option value="Account Help">Account Help</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Receipt / Round Ref (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={40}
                      value={referenceCode}
                      onChange={(e) => setReferenceCode(e.target.value)}
                      placeholder="e.g., QK83... or BK-1042"
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 font-mono text-xs text-white placeholder-slate-500 focus:border-rose-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Subject</label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={100}
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Briefly describe your issue"
                    className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-rose-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Message</label>
                  <textarea
                    required
                    minLength={5}
                    maxLength={800}
                    rows={3}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Share details so we can help quickly..."
                    className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-rose-500 focus:outline-none resize-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-lg bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Sending...' : 'Submit Ticket'}
                </button>
              </form>
            )}
          </div>
        </div>

        {/* Right Column: Ticket History & Thread */}
        <div className="rounded-xl border border-white/[0.08] bg-[#111622] lg:col-span-7 flex flex-col overflow-hidden min-h-[480px]">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <LifeBuoy className="h-4 w-4 text-rose-400" />
              <span>Your Support Tickets</span>
            </div>
            <span className="text-xs text-slate-400 tabular-nums">{tickets.length} tickets</span>
          </div>

          {!user ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-xs text-slate-400">
              Sign in to view your support requests and replies.
            </div>
          ) : loading && tickets.length === 0 ? (
            <div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-400">
              Loading tickets...
            </div>
          ) : tickets.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <p className="text-sm font-medium text-slate-300">No support tickets yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Submit a ticket on the left if you need assistance.
              </p>
            </div>
          ) : (
            <div className="flex-1 grid grid-cols-1 md:grid-cols-12 overflow-hidden">
              {/* Ticket List */}
              <div className="border-b md:border-b-0 md:border-r border-white/[0.06] md:col-span-5 divide-y divide-white/[0.04] overflow-y-auto max-h-[220px] md:max-h-none">
                {tickets.map((t) => {
                  const selected = t.id === activeTicket?.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setActiveTicketId(t.id)}
                      className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                        selected ? 'bg-white/[0.06]' : 'hover:bg-white/[0.02]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-white truncate">{t.subject}</span>
                        <span
                          className={`text-[11px] font-medium shrink-0 ${
                            t.status === 'REPLIED'
                              ? 'text-emerald-400'
                              : t.status === 'RESOLVED'
                                ? 'text-slate-400'
                                : 'text-amber-400'
                          }`}
                        >
                          {t.status === 'REPLIED' ? 'Replied' : t.status === 'RESOLVED' ? 'Resolved' : 'Open'}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        {t.category} · {formatDateTime(t.updatedAt)}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Conversation Thread */}
              {activeTicket && (
                <div className="md:col-span-7 flex flex-col overflow-hidden">
                  <div className="border-b border-white/[0.06] bg-[#0B0F17] px-4 py-3">
                    <div className="text-xs font-semibold text-white">{activeTicket.subject}</div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      {activeTicket.category}
                      {activeTicket.referenceCode ? ` · Ref: ${activeTicket.referenceCode}` : ''}
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-4 space-y-3 max-h-[340px]">
                    {activeTicket.messages.map((m) => {
                      const isAdmin = m.senderRole === 'admin';
                      return (
                        <div
                          key={m.id}
                          className={`rounded-lg border p-3 text-xs ${
                            isAdmin
                              ? 'border-emerald-500/30 bg-emerald-500/10'
                              : 'border-white/[0.06] bg-[#0B0F17]'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[11px] mb-1">
                            <span className={isAdmin ? 'font-semibold text-emerald-300' : 'font-semibold text-slate-300'}>
                              {m.senderName}
                            </span>
                            <span className="font-mono text-slate-500">{formatDateTime(m.createdAt)}</span>
                          </div>
                          <p className="text-slate-200 whitespace-pre-wrap">{m.message}</p>
                        </div>
                      );
                    })}
                  </div>

                  {activeTicket.status !== 'RESOLVED' && (
                    <form onSubmit={handleSendReply} className="border-t border-white/[0.06] p-3 flex gap-2">
                      <input
                        type="text"
                        maxLength={800}
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        placeholder="Write a follow-up message..."
                        className="flex-1 rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={sendingReply || !replyText.trim()}
                        className="flex h-9 w-10 items-center justify-center rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer shrink-0"
                        aria-label="Send reply"
                      >
                        <Send className="h-3.5 w-3.5" />
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
