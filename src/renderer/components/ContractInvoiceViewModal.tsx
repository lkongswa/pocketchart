import React, { useEffect, useState } from 'react';
import { Download, Edit, Mail, Receipt, X } from 'lucide-react';
import type { Invoice, InvoiceItem } from '@shared/types';

/**
 * Read-only look at one agency invoice: what it is, and every visit on it.
 * Opened from the Contracts month grid, an agency's Invoices tab, and the
 * invoice number on a visit row — so "what did this invoice cover?" is one click.
 */

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount || 0);

const STATUS_STYLE: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-700',
  sent: 'bg-blue-100 text-blue-700',
  paid: 'bg-emerald-100 text-emerald-700',
  partial: 'bg-amber-100 text-amber-700',
  void: 'bg-red-100 text-red-700',
  overdue: 'bg-red-100 text-red-700',
};

function formatDay(iso: string | null | undefined, withYear = false): string {
  const [y, m, d] = (iso || '').slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso || '—';
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: withYear ? undefined : 'short', month: 'short', day: 'numeric', year: withYear ? 'numeric' : undefined,
  });
}

function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  if (!y || !m) return 'No date';
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

interface Props {
  invoiceId: number;
  agencyName?: string;
  onClose: () => void;
  /** Shown as "Email" when given (the caller owns the email pop-up). */
  onEmail?: (inv: Invoice) => void;
  /** Shown as "Edit" when given. */
  onEdit?: (inv: Invoice) => void;
  /** Shown as "Open agency billing" when given. */
  onOpenAgency?: () => void;
}

const ContractInvoiceViewModal: React.FC<Props> = ({ invoiceId, agencyName, onClose, onEmail, onEdit, onOpenAgency }) => {
  const [invoice, setInvoice] = useState<(Invoice & { items?: InvoiceItem[] }) | null>(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setInvoice(null);
    setError('');
    window.api.invoices.get(invoiceId)
      .then((full: any) => { if (!cancelled) setInvoice(full || null); })
      .catch((err: any) => { if (!cancelled) setError(err?.message || 'Could not load this invoice'); });
    return () => { cancelled = true; };
  }, [invoiceId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const { base64Pdf, filename } = await window.api.invoices.generatePdf(invoiceId);
      await window.api.invoices.savePdf({ base64Pdf, filename });
    } catch (err) {
      console.error('Failed to generate invoice PDF:', err);
    } finally {
      setDownloading(false);
    }
  };

  const items = (invoice?.items || []).slice().sort((a, b) =>
    `${a.service_date || ''} ${a.description || ''}`.localeCompare(`${b.service_date || ''} ${b.description || ''}`));
  const months: { key: string; items: InvoiceItem[] }[] = [];
  for (const it of items) {
    const key = (it.service_date || '').slice(0, 7);
    const last = months[months.length - 1];
    if (last && last.key === key) last.items.push(it); else months.push({ key, items: [it] });
  }
  const dated = items.filter((it) => it.service_date);
  const linesTotal = items.reduce((sum, it) => sum + (it.amount || 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onClose} data-entity="invoice-view">
      <div className="absolute inset-0 bg-black/40 pointer-events-none" />
      <div
        className="relative z-10 bg-[var(--color-surface)] rounded-xl shadow-xl w-full max-w-2xl mx-4 max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={invoice ? `Invoice ${invoice.invoice_number}` : 'Invoice'}
      >
        <div className="card-head modal-head flex items-start gap-3 px-6 pt-5 pb-4 border-b border-[var(--color-border)]">
          <Receipt size={18} className="text-[var(--color-text-secondary)] mt-1 flex-shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-semibold text-[var(--color-text)]">
                {invoice ? `Invoice ${invoice.invoice_number}` : 'Invoice'}
              </h3>
              {invoice && (
                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium capitalize ${STATUS_STYLE[invoice.status] || STATUS_STYLE.draft}`}>
                  {invoice.status}
                </span>
              )}
            </div>
            {invoice && (
              <p className="text-xs text-[var(--color-text-secondary)] mt-1">
                {agencyName ? `${agencyName} · ` : ''}
                Dated {formatDay(invoice.invoice_date, true)}
                {invoice.emailed_at
                  ? ` · emailed ${new Date(invoice.emailed_at).toLocaleDateString()}${invoice.emailed_to ? ` to ${invoice.emailed_to}` : ''}`
                  : ' · not emailed'}
              </p>
            )}
          </div>
          <button className="btn-ghost btn-sm p-1" onClick={onClose} aria-label="Close" title="Close">
            <X size={16} />
          </button>
        </div>

        <div className="px-6 py-4 overflow-y-auto">
          {error ? (
            <p className="text-sm text-red-600">{error}</p>
          ) : !invoice ? (
            <p className="text-sm text-[var(--color-text-secondary)]">Loading invoice…</p>
          ) : (
            <>
              <dl className="grid grid-cols-3 gap-4 mb-4">
                <div>
                  <dt className="text-xs text-[var(--color-text-secondary)]">Total</dt>
                  <dd className="text-lg font-semibold text-[var(--color-text)]">{formatCurrency(invoice.total_amount)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--color-text-secondary)]">Visits on it</dt>
                  <dd className="text-lg font-semibold text-[var(--color-text)]">{items.length}</dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--color-text-secondary)]">Visit dates</dt>
                  <dd className="text-sm font-medium text-[var(--color-text)] mt-1">
                    {dated.length === 0 ? '—'
                      : dated[0].service_date === dated[dated.length - 1].service_date ? formatDay(dated[0].service_date, true)
                      : `${formatDay(dated[0].service_date, true)} – ${formatDay(dated[dated.length - 1].service_date, true)}`}
                  </dd>
                </div>
              </dl>

              {items.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">This invoice has no lines.</p>
              ) : (
                <div className="border border-[var(--color-border)] rounded-lg overflow-hidden">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-[var(--color-border)]">
                        <th className="table-header">Date</th>
                        <th className="table-header">Patient</th>
                        <th className="table-header">CPT</th>
                        <th className="table-header text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {months.map((group) => (
                        <React.Fragment key={group.key || 'undated'}>
                          {months.length > 1 && (
                            <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg)]">
                              <td className="table-cell text-xs font-semibold text-[var(--color-text)]" colSpan={3}>
                                {monthLabel(group.key)} · {group.items.length} visit{group.items.length === 1 ? '' : 's'}
                              </td>
                              <td className="table-cell text-right text-xs font-semibold text-[var(--color-text)]">
                                {formatCurrency(group.items.reduce((sum, it) => sum + (it.amount || 0), 0))}
                              </td>
                            </tr>
                          )}
                          {group.items.map((it) => (
                            <tr key={it.id} className="border-b border-[var(--color-border)] last:border-b-0">
                              <td className="table-cell font-medium whitespace-nowrap">{formatDay(it.service_date)}</td>
                              <td className="table-cell">{it.description?.trim() || <span className="text-[var(--color-text-secondary)] italic">—</span>}</td>
                              <td className="table-cell text-[var(--color-text-secondary)] font-mono text-xs">{it.cpt_code || '—'}</td>
                              <td className="table-cell text-right font-medium">{formatCurrency(it.amount)}</td>
                            </tr>
                          ))}
                        </React.Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {items.length > 0 && Math.abs(linesTotal - (invoice.total_amount || 0)) > 0.005 && (
                <p className="text-xs text-[var(--color-text-secondary)] mt-2">
                  The lines add up to {formatCurrency(linesTotal)}; the invoice total is {formatCurrency(invoice.total_amount)}.
                </p>
              )}
              {invoice.notes?.trim() && (
                <p className="text-xs text-[var(--color-text-secondary)] mt-3 whitespace-pre-wrap">Notes: {invoice.notes}</p>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-2 px-6 py-4 border-t border-[var(--color-border)]">
          {onOpenAgency && (
            <button className="btn-ghost btn-sm" onClick={onOpenAgency} title="Go to this agency's visits and invoices">Open agency billing</button>
          )}
          <div className="ml-auto flex items-center gap-2">
            {invoice && onEdit && (
              <button className="btn-secondary btn-sm gap-1.5" onClick={() => onEdit(invoice)}>
                <Edit size={13} /> Edit
              </button>
            )}
            {invoice && onEmail && (
              <button className="btn-secondary btn-sm gap-1.5" onClick={() => onEmail(invoice)}>
                <Mail size={13} /> {invoice.emailed_at ? 'Email again' : 'Email'}
              </button>
            )}
            <button className="btn-secondary btn-sm gap-1.5" onClick={handleDownload} disabled={!invoice || downloading}>
              <Download size={13} /> {downloading ? 'Preparing…' : 'PDF'}
            </button>
            <button className="btn-primary btn-sm" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ContractInvoiceViewModal;
