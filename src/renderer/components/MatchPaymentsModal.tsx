import React, { useEffect, useMemo, useState } from 'react';
import { X, Link2, Trash2, Undo2, AlertTriangle, CheckCircle2, Loader2, ChevronDown, ChevronRight, Wand2 } from 'lucide-react';
import type { PaymentMatchSuggestions, PaymentMatchPayment, PaymentMatchInvoice, OldestFirstPreview } from '../../shared/types';

/**
 * Match payments to invoices for one client.
 *
 * Imported (CSV) payments arrive unattached, so their invoices still look unpaid. This shows
 * each invoice with the payments already on it plus the unattached payments we think belong
 * to it (matched by session date), lets the user reassign any of them, and offers to remove
 * hand-recorded payments that duplicate imported ones. Nothing changes until "Apply".
 */

interface Props {
  isOpen: boolean;
  clientId: number;
  onClose: () => void;
  onApplied: (result: { matched: number; removed: number; moved?: number; split?: number }) => void;
  /** Optional context line at the top (e.g. why the modal popped up). */
  intro?: string;
  /** When opened from "Record", lets the user fall through to recording a brand-new payment. */
  onRecordNew?: () => void;
  /** Data changed without closing (e.g. a payment restored) — parent should reload. */
  onDataChanged?: () => void;
}

type RemovedPayment = { id: number; payment_date: string; amount: number; payment_method: string; reference_number: string; notes: string; deleted_at: string };

const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d: string | null | undefined) => {
  if (!d) return '—';
  const dt = new Date(d + 'T12:00:00');
  return Number.isNaN(dt.getTime()) ? d : dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};
const span = (inv: PaymentMatchInvoice) => {
  if (!inv.first_service_date) return '';
  return inv.first_service_date === inv.last_service_date
    ? fmtDate(inv.first_service_date)
    : `${fmtDate(inv.first_service_date)} – ${fmtDate(inv.last_service_date)}`;
};
const invoiceLabel = (inv: PaymentMatchInvoice) =>
  `Invoice ${fmtDate(inv.invoice_date)}${span(inv) ? ` · service ${span(inv)}` : ''} · ${money(inv.total_amount)}`;

export default function MatchPaymentsModal({ isOpen, clientId, onClose, onApplied, intro, onRecordNew, onDataChanged }: Props) {
  const [data, setData] = useState<PaymentMatchSuggestions | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Unattached payment id → chosen invoice (null = leave unmatched)
  const [assign, setAssign] = useState<Record<number, number | null>>({});
  const [remove, setRemove] = useState<Set<number>>(new Set());
  // 'auto' = pour payments into sessions oldest-first (default); 'manual' = pick per payment.
  const [mode, setMode] = useState<'auto' | 'manual'>('auto');
  const [plan, setPlan] = useState<OldestFirstPreview | null>(null);
  const [showPaid, setShowPaid] = useState(false);

  const [removed, setRemoved] = useState<RemovedPayment[]>([]);
  const [showRemoved, setShowRemoved] = useState(false);
  const [restoringId, setRestoringId] = useState<number | null>(null);

  const loadPlan = () => {
    window.api.payments.planOldestFirst(clientId)
      .then(setPlan)
      .catch((err) => setError(err?.message || 'Could not load payments'));
    window.api.payments.listRemoved(clientId).then(setRemoved).catch(() => setRemoved([]));
  };

  useEffect(() => {
    if (!isOpen) return;
    setMode('auto');
    setShowPaid(false);
    setShowRemoved(false);
    loadPlan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, clientId]);

  const handleRestore = async (id: number) => {
    setRestoringId(id);
    try {
      await window.api.payments.restore(id);
      loadPlan();
      onDataChanged?.();
    } catch (err: any) {
      setError(err?.message || 'Could not restore payment');
    } finally {
      setRestoringId(null);
    }
  };

  /** Payments that were removed — still in the database, restorable. */
  const renderRemoved = () => {
    if (removed.length === 0) return null;
    const total = removed.reduce((s, r) => s + r.amount, 0);
    return (
      <div className="rounded-lg border border-[var(--color-border)]">
        <button type="button" onClick={() => setShowRemoved((v) => !v)} className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-[var(--color-text-secondary)]">
          {showRemoved ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          <Trash2 className="w-3.5 h-3.5" />
          <span>Removed payments: {removed.length} · {money(total)}</span>
          <span className="ml-auto text-[11px]">not counted in Collected</span>
        </button>
        {showRemoved && (
          <div className="px-3 pb-2 max-h-48 overflow-y-auto space-y-0.5">
            {removed.map((r) => (
              <div key={r.id} className="flex items-center gap-2 text-xs py-0.5">
                <span className="w-24 tabular-nums">{fmtDate(r.payment_date)}</span>
                <span className="w-20 text-right tabular-nums font-medium">{money(r.amount)}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 capitalize">{r.payment_method}</span>
                {(r.notes || '').startsWith('[CSV Import') && <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700">Imported</span>}
                <span className="text-[10px] text-[var(--color-text-tertiary)] truncate">removed {fmtDate((r.deleted_at || '').slice(0, 10))}</span>
                <button
                  className="ml-auto px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[11px] font-semibold hover:bg-emerald-100 disabled:opacity-50"
                  onClick={() => handleRestore(r.id)}
                  disabled={restoringId === r.id}
                  title="Bring this payment back (unattached). Then apply payments to place it."
                >
                  {restoringId === r.id ? 'Restoring…' : 'Restore'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    setError(null);
    window.api.payments.suggestMatches(clientId)
      .then((d) => {
        setData(d);
        const a: Record<number, number | null> = {};
        for (const u of d.unapplied) a[u.id] = u.suggested_invoice_id;
        setAssign(a);
        setRemove(new Set(d.invoices.flatMap((i) => i.suggested_removals)));
      })
      .catch((err) => setError(err?.message || 'Could not load payments'))
      .finally(() => setLoading(false));
  }, [isOpen, clientId]);

  const invoicesById = useMemo(() => new Map((data?.invoices || []).map((i) => [i.id, i])), [data]);

  const toggleRemove = (id: number) => setRemove((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  if (!isOpen) return null;

  const unapplied = data?.unapplied || [];
  const unmatched = unapplied.filter((u) => !assign[u.id]);
  const shownInvoices = (data?.invoices || []).filter(
    (inv) => inv.applied.length > 0 || unapplied.some((u) => assign[u.id] === inv.id)
  );

  const changes = unapplied.filter((u) => assign[u.id] && !remove.has(u.id)).length + remove.size;
  const unmatchedTotal = unmatched.filter((u) => !remove.has(u.id)).reduce((s, u) => s + u.amount, 0);

  const handleApply = async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await window.api.payments.applyMatches(clientId, {
        assignments: unapplied.filter((u) => assign[u.id]).map((u) => ({ paymentId: u.id, invoiceId: assign[u.id] as number })),
        removePaymentIds: Array.from(remove),
      });
      onApplied(result);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not apply changes');
    } finally {
      setSaving(false);
    }
  };

  const handleApplyOldestFirst = async () => {
    setSaving(true);
    setError(null);
    try {
      const r = await window.api.payments.applyOldestFirst(clientId);
      onApplied({ matched: r.moved, removed: 0, moved: r.moved, split: r.split });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not apply payments');
    } finally {
      setSaving(false);
    }
  };

  /** Plain-language preview: what's paid, what's still owed, anything odd. */
  const renderAutoView = () => {
    if (!plan) {
      return <div className="flex items-center justify-center py-10 text-[var(--color-text-secondary)]"><Loader2 className="w-5 h-5 animate-spin" /></div>;
    }
    const paid = plan.sessions.filter((s) => s.state === 'paid');
    const partial = plan.sessions.filter((s) => s.state === 'partial');
    const unpaid = plan.sessions.filter((s) => s.state === 'unpaid');
    const invLabel = (id: number) => {
      const inv = plan.invoices.find((i) => i.id === id);
      return inv ? `invoice of ${fmtDate(inv.invoice_date)} (${money(inv.total_amount)})` : `invoice #${id}`;
    };
    const statusChip = (s: string) => {
      const cls = s === 'paid' ? 'bg-emerald-100 text-emerald-700' : s === 'partial' ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-600';
      return <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium capitalize ${cls}`}>{s === 'sent' || s === 'draft' || s === 'overdue' ? 'unpaid' : s}</span>;
    };

    return (
      <div className="space-y-4">
        {/* Totals */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg bg-gray-50 px-3 py-2">
            <p className="text-[11px] text-[var(--color-text-secondary)]">Billed</p>
            <p className="text-base font-semibold text-[var(--color-text)]">{money(plan.billed)}</p>
          </div>
          <div className="rounded-lg bg-emerald-50 px-3 py-2">
            <p className="text-[11px] text-emerald-700">Paid</p>
            <p className="text-base font-semibold text-emerald-700">{money(plan.collected)}</p>
          </div>
          {plan.credit > 0.005 ? (
            <div className="rounded-lg bg-blue-50 px-3 py-2">
              <p className="text-[11px] text-blue-700">Credit (paid more than billed)</p>
              <p className="text-base font-semibold text-blue-700">{money(plan.credit)}</p>
            </div>
          ) : (
            <div className={`rounded-lg px-3 py-2 ${plan.owed > 0.005 ? 'bg-amber-50' : 'bg-emerald-50'}`}>
              <p className={`text-[11px] ${plan.owed > 0.005 ? 'text-amber-700' : 'text-emerald-700'}`}>Still owed</p>
              <p className={`text-base font-semibold ${plan.owed > 0.005 ? 'text-amber-700' : 'text-emerald-700'}`}>{money(plan.owed)}</p>
            </div>
          )}
        </div>

        {plan.changes === 0 ? (
          <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-50 text-sm text-emerald-800">
            <CheckCircle2 className="w-4 h-4 shrink-0" /> Payments already line up with sessions, oldest first. Nothing to change.
          </div>
        ) : (
          <p className="text-sm text-[var(--color-text-secondary)]">
            Apply every payment to the oldest sessions first. The most recent sessions are the ones left unpaid.
          </p>
        )}

        {/* Paid sessions (collapsed) */}
        {paid.length > 0 && (
          <div className="rounded-lg border border-emerald-200">
            <button type="button" onClick={() => setShowPaid((v) => !v)} className="w-full flex items-center gap-2 px-3 py-2 text-sm text-emerald-800 text-left">
              {showPaid ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span className="font-medium">Paid:</span>
              <span>
                {fmtDate(paid[0].service_date)}{paid.length > 1 ? ` – ${fmtDate(paid[paid.length - 1].service_date)}` : ''} · {paid.length} session{paid.length !== 1 ? 's' : ''}
              </span>
            </button>
            {showPaid && (
              <div className="px-3 pb-2 max-h-40 overflow-y-auto">
                {paid.map((s) => (
                  <div key={s.item_id} className="flex items-center gap-3 text-xs py-0.5">
                    <span className="w-24 tabular-nums">{fmtDate(s.service_date)}</span>
                    <span className="font-mono text-[var(--color-text-secondary)]">{s.cpt_code}</span>
                    <span className="ml-auto tabular-nums">{money(s.amount)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Partly paid + unpaid (the most recent sessions) */}
        {(partial.length > 0 || unpaid.length > 0) && (
          <div className="rounded-lg border border-amber-200">
            <p className="px-3 pt-2 text-sm font-medium text-amber-800">Still owed: most recent sessions</p>
            <div className="px-3 pb-2 pt-1 max-h-44 overflow-y-auto">
              {[...partial, ...unpaid].map((s) => (
                <div key={s.item_id} className="flex items-center gap-3 text-xs py-0.5">
                  <span className="w-24 tabular-nums text-[var(--color-text)]">{fmtDate(s.service_date)}</span>
                  <span className="font-mono text-[var(--color-text-secondary)]">{s.cpt_code}</span>
                  {s.state === 'partial' && <span className="text-amber-700">{money(s.paid)} of {money(s.amount)} paid</span>}
                  <span className="ml-auto tabular-nums font-medium text-amber-800">{money(s.amount - s.paid)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Same date on two invoices */}
        {plan.duplicate_dates.length > 0 && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 space-y-1">
            <p className="font-medium flex items-center gap-1.5 text-sm"><AlertTriangle className="w-4 h-4" /> Possible double billing</p>
            {plan.duplicate_dates.map((d) => (
              <p key={d.date}>{fmtDate(d.date)} appears on {d.invoice_ids.map(invLabel).join(' and ')}.</p>
            ))}
            <p className="text-red-700">If one visit got billed twice, void the extra invoice (eye icon on its card → Status → Void), then come back here.</p>
          </div>
        )}

        {plan.credit > 0.005 && (
          <p className="text-xs text-blue-800 bg-blue-50 rounded-lg p-2.5">
            {money(plan.credit)} is more than everything billed. It stays on the account as credit for future sessions.
            If you recorded some payments twice, use <button className="underline" onClick={() => setMode('manual')}>Match by hand</button> to remove the extras.
          </p>
        )}

        {/* Invoice outcomes */}
        {plan.changes > 0 && (
          <div>
            <p className="text-[11px] uppercase tracking-wide font-semibold text-[var(--color-text-tertiary)] mb-1">Invoices after applying</p>
            <div className="space-y-1">
              {plan.invoices.map((inv) => (
                <div key={inv.id} className="flex items-center gap-2 text-xs px-2 py-1 rounded bg-gray-50">
                  <span className="text-[var(--color-text)]">Invoice {fmtDate(inv.invoice_date)}</span>
                  <span className="text-[var(--color-text-secondary)] truncate">
                    {inv.first_service_date ? `· ${fmtDate(inv.first_service_date)}${inv.last_service_date !== inv.first_service_date ? ` – ${fmtDate(inv.last_service_date)}` : ''}` : ''} · {money(inv.total_amount)}
                  </span>
                  <span className="ml-auto flex items-center gap-1 shrink-0">
                    {statusChip(inv.status_before)}
                    <span className="text-[var(--color-text-tertiary)]">→</span>
                    {statusChip(inv.status_after)}
                  </span>
                </div>
              ))}
            </div>
            {plan.splits > 0 && (
              <p className="text-[11px] text-[var(--color-text-tertiary)] mt-1.5">
                {plan.splits} payment{plan.splits !== 1 ? 's' : ''} cover sessions on more than one invoice, so each is split into parts.
                Same date and method; the total collected doesn't change.
              </p>
            )}
          </div>
        )}

        {renderRemoved()}
      </div>
    );
  };

  const paymentRow = (p: PaymentMatchPayment, opts: { attached: boolean; reason?: string; duplicateHint?: boolean }) => {
    const removing = remove.has(p.id);
    return (
      <div key={p.id} className={`flex items-center gap-2 px-2 py-1 rounded text-xs ${removing ? 'bg-red-50' : opts.duplicateHint ? 'bg-amber-50' : 'bg-white'}`}>
        <span className={`w-[88px] shrink-0 tabular-nums ${removing ? 'line-through text-gray-400' : 'text-[var(--color-text)]'}`}>{fmtDate(p.payment_date)}</span>
        <span className={`w-20 shrink-0 tabular-nums text-right font-medium ${removing ? 'line-through text-gray-400' : 'text-[var(--color-text)]'}`}>{money(p.amount)}</span>
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 capitalize shrink-0">{p.payment_method}</span>
        <span className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${p.is_csv ? 'bg-blue-50 text-blue-700' : 'bg-purple-50 text-purple-700'}`}>
          {p.is_csv ? 'Imported' : 'Recorded'}
        </span>
        {opts.reason && !removing && <span className="text-[10px] text-[var(--color-text-tertiary)] truncate">{opts.reason}</span>}
        {opts.duplicateHint && !removing && <span className="text-[10px] text-amber-700 truncate">possible duplicate</span>}
        <span className="flex-1" />
        {!opts.attached && !removing && (
          <select
            className="select text-[11px] py-0.5 max-w-[230px]"
            value={assign[p.id] ?? ''}
            onChange={(e) => setAssign((prev) => ({ ...prev, [p.id]: e.target.value ? Number(e.target.value) : null }))}
            title="Which invoice this payment pays"
          >
            <option value="">Leave unmatched</option>
            {(data?.invoices || []).map((inv) => <option key={inv.id} value={inv.id}>{invoiceLabel(inv)}</option>)}
          </select>
        )}
        <button
          type="button"
          onClick={() => toggleRemove(p.id)}
          className={`p-1 rounded shrink-0 ${removing ? 'text-gray-500 hover:bg-gray-100' : 'text-red-500 hover:bg-red-50'}`}
          title={removing ? 'Keep this payment' : 'Remove this payment (un-record it)'}
        >
          {removing ? <Undo2 className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
        </button>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-white rounded-xl shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-hidden flex flex-col">
        <div className="card-head modal-head flex items-center justify-between px-6 py-4 border-b border-[var(--color-border)]">
          <h2 className="text-lg font-semibold text-[var(--color-text)] flex items-center gap-2">
            <Link2 className="w-5 h-5 text-teal-600" /> {mode === 'auto' ? 'Apply payments to sessions' : 'Match payments by hand'}
          </h2>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100 text-[var(--color-text-secondary)]">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {intro && <p className="text-sm text-[var(--color-text-secondary)]">{intro}</p>}
          {error && <div className="p-3 rounded-lg bg-red-50 text-red-700 text-sm">{error}</div>}

          {mode === 'auto' ? renderAutoView() : loading || !data ? (
            <div className="flex items-center justify-center py-10 text-[var(--color-text-secondary)]"><Loader2 className="w-5 h-5 animate-spin" /></div>
          ) : unapplied.length === 0 && shownInvoices.length === 0 ? (
            <div className="flex flex-col items-center py-10 text-[var(--color-text-secondary)] gap-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-500" />
              <p className="text-sm">No payments to match. Every payment is already on an invoice.</p>
            </div>
          ) : (
            <>
              {unapplied.length > 0 && (
                <p className="text-sm text-[var(--color-text-secondary)]">
                  {unapplied.length} payment{unapplied.length !== 1 ? 's' : ''} aren't attached to an invoice yet.
                  We matched them to sessions by date — change any that look wrong, then Apply.
                </p>
              )}

              {shownInvoices.map((inv) => {
                const keptApplied = inv.applied.filter((a) => !remove.has(a.id)).reduce((s, a) => s + a.amount, 0);
                const incoming = unapplied.filter((u) => assign[u.id] === inv.id && !remove.has(u.id));
                const after = keptApplied + incoming.reduce((s, u) => s + u.amount, 0);
                const diff = after - inv.total_amount;
                const dupIds = new Set(inv.suggested_removals);
                return (
                  <div key={inv.id} className="border border-[var(--color-border)] rounded-lg overflow-hidden">
                    <div className="flex items-center justify-between gap-2 px-3 py-2 bg-gray-50">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[var(--color-text)]">Invoice {fmtDate(inv.invoice_date)}</p>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          {span(inv) ? `Service ${span(inv)} · ` : ''}{inv.session_count} session{inv.session_count !== 1 ? 's' : ''}
                        </p>
                      </div>
                      <span className="text-sm font-semibold text-[var(--color-text)]">{money(inv.total_amount)}</span>
                    </div>
                    <div className="p-2 space-y-1">
                      {inv.applied.length > 0 && (
                        <p className="text-[10px] uppercase tracking-wide font-semibold text-[var(--color-text-tertiary)] px-1">Already on this invoice</p>
                      )}
                      {inv.applied.map((p) => paymentRow(p, { attached: true, duplicateHint: dupIds.has(p.id) }))}
                      {dupIds.size > 0 && (
                        <p className="flex items-start gap-1.5 text-[11px] text-amber-800 px-1">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
                          The imported payments below already pay this invoice in full, so the recorded payment
                          looks like the same money entered twice. It's marked for removal — click ↶ to keep it.
                        </p>
                      )}
                      {incoming.length > 0 && (
                        <p className="text-[10px] uppercase tracking-wide font-semibold text-teal-700 px-1 pt-1">Matching unattached payments</p>
                      )}
                      {unapplied.filter((u) => assign[u.id] === inv.id).map((u) => paymentRow(u, { attached: false, reason: u.match_reason }))}
                    </div>
                    <div className={`px-3 py-1.5 text-xs font-medium border-t border-[var(--color-border)] ${
                      Math.abs(diff) < 0.005 ? 'bg-emerald-50 text-emerald-700' : diff > 0 ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'
                    }`}>
                      After apply: {money(after)} of {money(inv.total_amount)} —{' '}
                      {Math.abs(diff) < 0.005 ? 'paid in full' : diff > 0 ? `overpaid by ${money(diff)}` : `${money(-diff)} still due`}
                    </div>
                  </div>
                );
              })}

              {unmatched.length > 0 && (
                <div className="border border-dashed border-[var(--color-border)] rounded-lg">
                  <div className="px-3 py-2 bg-gray-50 flex items-center justify-between">
                    <p className="text-sm font-medium text-[var(--color-text)]">Not matched to an invoice</p>
                    <span className="text-xs text-[var(--color-text-secondary)]">{money(unmatchedTotal)}</span>
                  </div>
                  <div className="p-2 space-y-1">
                    {unmatched.map((u) => paymentRow(u, { attached: false }))}
                  </div>
                  <p className="px-3 pb-2 text-[11px] text-[var(--color-text-tertiary)]">
                    These stay as credit on the client's account until you pick an invoice.
                  </p>
                </div>
              )}

              {invoicesById.size === 0 && unapplied.length > 0 && (
                <p className="text-sm text-amber-700">This client has no invoices yet — create one first, then match these payments to it.</p>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-[var(--color-border)] bg-gray-50">
          <div className="flex items-center gap-1">
            {mode === 'auto' ? (
              <button className="btn-ghost text-sm" onClick={() => setMode('manual')} title="Pick the invoice for each payment yourself, or remove payments">
                Match by hand…
              </button>
            ) : (
              <button className="btn-ghost text-sm" onClick={() => setMode('auto')}>← Back to automatic</button>
            )}
            {onRecordNew && (
              <button className="btn-ghost text-sm" onClick={() => { onClose(); onRecordNew(); }}>
                Record a new payment instead
              </button>
            )}
          </div>
          {mode === 'auto' ? (
            <div className="flex gap-3 items-center">
              <button className="btn-ghost" onClick={onClose}>{plan?.changes === 0 ? 'Close' : 'Cancel'}</button>
              <button className="btn-primary gap-2" onClick={handleApplyOldestFirst} disabled={saving || !plan || plan.changes === 0}>
                <Wand2 className="w-4 h-4" />
                {saving ? 'Applying…' : 'Apply oldest-first'}
              </button>
            </div>
          ) : (
            <div className="flex gap-3 items-center">
              <span className="text-xs text-[var(--color-text-secondary)]">
                {changes > 0 ? `${changes} change${changes !== 1 ? 's' : ''}` : ''}
              </span>
              <button className="btn-ghost" onClick={onClose}>Cancel</button>
              <button className="btn-primary" onClick={handleApply} disabled={saving || loading || changes === 0}>
                {saving ? 'Applying…' : 'Apply'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
