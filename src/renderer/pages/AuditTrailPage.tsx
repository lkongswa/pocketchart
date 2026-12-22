import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw, ChevronLeft, AlertTriangle } from 'lucide-react';

const ACTION_TYPE_LABELS: Record<string, string> = {
  client_created: 'Client Created',
  client_modified: 'Client Modified',
  client_archived: 'Client Archived',
  client_removed: 'Client Removed',
  diagnosis_changed: 'Diagnosis Changed',
  note_created: 'Note Created',
  note_signed: 'Note Signed',
  note_amended: 'Note Amended',
  note_deleted: 'Note Deleted',
  note_draft_saved: 'Note Draft Saved',
  eval_created: 'Evaluation Created',
  eval_signed: 'Evaluation Signed',
  eval_amended: 'Evaluation Amended',
  eval_draft_saved: 'Eval Draft Saved',
  evaluation_deleted: 'Evaluation Deleted',
  goal_created: 'Goal Created',
  goal_met: 'Goal Met',
  goal_discontinued: 'Goal Discontinued',
  compliance_override: 'Compliance Override',
  cloud_storage_warning_dismissed: 'Cloud Warning Dismissed',
  signed_document_delete_attempted: 'Signed Delete Blocked',
  integrity_violation_detected: 'Integrity Violation',
  integrity_warning_acknowledged: 'Integrity Warning Acknowledged',
  eula_accepted: 'EULA Accepted',
  eula_updated_accepted: 'EULA Update Accepted',
  payer_deleted: 'Payer Deleted',
  appointment_deleted: 'Appointment Deleted',
  invoice_deleted: 'Invoice Deleted',
  document_deleted: 'Document Deleted',
  late_documentation: 'Late Documentation',
  authorization_exceeded: 'Authorization Exceeded',
  bulk_export_performed: 'Bulk Export',
  chart_exported: 'Chart Exported',
  claim_created_from_notes: 'Claim Created',
  claim_837p_generated: '837P Generated',
  claim_submitted: 'Claim Submitted',
  coverage_checked: 'Coverage Checked',
  fax_provider_set: 'Fax Provider Set',
  fax_provider_removed: 'Fax Provider Removed',
  clearinghouse_provider_set: 'Clearinghouse Set',
  clearinghouse_provider_removed: 'Clearinghouse Removed',
  discount_created: 'Discount Created',
};

const WARNING_ACTION_TYPES = new Set([
  'compliance_override',
  'integrity_violation_detected',
  'integrity_warning_acknowledged',
  'cloud_storage_warning_dismissed',
  'signed_document_delete_attempted',
  'late_documentation',
  'authorization_exceeded',
]);

const ENTITY_TYPE_OPTIONS = [
  { value: '', label: 'Everything' },
  { value: 'client', label: 'Client' },
  { value: 'note', label: 'Note' },
  { value: 'evaluation', label: 'Evaluation' },
  { value: 'appointment', label: 'Appointment' },
  { value: 'invoice', label: 'Invoice' },
  { value: 'payment', label: 'Payment' },
  { value: 'goal', label: 'Goal' },
  { value: 'document', label: 'Document' },
  { value: 'payer', label: 'Payer' },
  { value: 'claim', label: 'Claim' },
  { value: 'fax', label: 'Fax' },
  { value: 'compliance', label: 'Compliance' },
  { value: 'settings', label: 'Settings' },
  { value: 'system', label: 'System' },
];

function formatActionType(actionType: string): string {
  if (ACTION_TYPE_LABELS[actionType]) return ACTION_TYPE_LABELS[actionType];
  // Fallback: title-case with underscores replaced
  return actionType
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function formatTimestamp(ts: string): string {
  if (!ts) return '';
  try {
    const d = new Date(ts.includes('T') ? ts : ts + 'Z');
    return d.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return ts;
  }
}

/** "good_faith_estimate" reads as "Good faith estimate". */
function plain(key: string): string {
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function plainValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'none';
  if (Array.isArray(value)) return value.map(plainValue).join(', ');
  if (typeof value === 'object') return Object.entries(value).map(([k, v]) => `${plain(k)}: ${plainValue(v)}`).join(', ');
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
}

function formatEntity(entityType: string, entityId: number | null): string {
  if (!entityType) return '';
  const typeName = plain(entityType);
  if (entityId) return `${typeName} #${entityId}`;
  return typeName;
}

function formatDetail(detail: string | null, actionType: string): string {
  if (!detail) return '';
  try {
    const parsed = JSON.parse(detail);

    if (actionType === 'client_modified' && parsed.changes) {
      const fields = Object.keys(parsed.changes);
      return `Changed: ${fields.map(plain).join(', ')}`;
    }
    if (actionType === 'compliance_override') {
      return parsed.reason || parsed.override_reason || plainValue(parsed);
    }
    if (actionType === 'cloud_storage_warning_dismissed') {
      const provider = parsed.cloud_provider_detected || 'Unknown';
      return `${provider} — ${parsed.path_selected || ''}`;
    }
    if (actionType === 'signed_document_delete_attempted') {
      return `${parsed.document_type || 'document'} signed ${parsed.signed_at || ''}`;
    }
    if (actionType === 'eula_accepted' || actionType === 'eula_updated_accepted') {
      return `v${parsed.eula_version || parsed.new_version || '1.0'}`;
    }
    if (actionType === 'diagnosis_changed') {
      return `${parsed.old_code || '?'} → ${parsed.new_code || '?'}`;
    }
    if (actionType === 'late_documentation') {
      return `${parsed.days_late || '?'} days late`;
    }

    return plainValue(parsed);
  } catch {
    return detail;
  }
}

/** A calendar day on this computer, as YYYY-MM-DD. */
function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Entries are stored in UTC, so the start and end of a local day are turned into UTC before asking for them. */
function toUtc(day: string, time: string): string | undefined {
  const d = new Date(`${day}T${time}`);
  return day && !isNaN(d.getTime()) ? d.toISOString().slice(0, 19).replace('T', ' ') : undefined;
}

function weekAgo(): string {
  const d = new Date();
  d.setDate(d.getDate() - 7);
  return localDay(d);
}

const PAGE_SIZE = 100;

/** The audit trail on its own screen. Opened from Settings. */
export default function AuditTrailPage() {
  const navigate = useNavigate();
  const [entityType, setEntityType] = useState('');
  const [startDate, setStartDate] = useState(weekAgo);
  const [endDate, setEndDate] = useState(() => localDay(new Date()));
  const [entries, setEntries] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  // Only the newest request may fill the table, so a slow answer can't replace a later one
  const request = useRef(0);

  const load = async (offset: number) => {
    const mine = ++request.current;
    setLoading(true);
    setFailed(false);
    try {
      const result = await window.api.auditLog.list({
        entityType: entityType || undefined,
        startDate: toUtc(startDate, '00:00:00'),
        endDate: toUtc(endDate, '23:59:59'),
        limit: PAGE_SIZE,
        offset,
      });
      if (mine !== request.current) return;
      setEntries((prev) => (offset ? [...prev, ...result.rows] : result.rows));
      setTotal(result.total);
    } catch (err) {
      if (mine !== request.current) return;
      console.error('Failed to load audit log:', err);
      setFailed(true);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  };

  useEffect(() => { load(0); }, [entityType, startDate, endDate]);

  const th = 'sticky top-0 bg-[var(--color-hover)] border-b border-[var(--color-border)] text-left px-4 py-2.5 text-xs font-semibold text-[var(--color-text-secondary)]';

  // Fills the window under the top bar, so only the table scrolls
  return (
    <div className="p-6 flex flex-col" style={{ height: 'calc(100vh - 40px)', minHeight: 460 }}>
      <button
        type="button"
        onClick={() => navigate('/settings')}
        className="self-start inline-flex items-center gap-1 text-sm text-[var(--color-primary)] hover:underline mb-2"
      >
        <ChevronLeft size={16} /> Settings
      </button>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-4 mb-4">
        <div className="mr-auto">
          <h1 className="page-title">Audit Trail</h1>
          <p className="text-sm text-[var(--color-text-secondary)] mt-1">What was done in PocketChart, and when. Newest first.</p>
        </div>
        <div className="flex items-end gap-3">
          <label className="text-xs font-medium text-[var(--color-text-secondary)]">
            Show
            <select value={entityType} onChange={(e) => setEntityType(e.target.value)} className="input mt-1 block w-44">
              {ENTITY_TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label className="text-xs font-medium text-[var(--color-text-secondary)]">
            From
            <input type="date" value={startDate} max={endDate || undefined} onChange={(e) => setStartDate(e.target.value)} className="input mt-1 block w-40" />
          </label>
          <label className="text-xs font-medium text-[var(--color-text-secondary)]">
            To
            <input type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} className="input mt-1 block w-40" />
          </label>
          <button type="button" onClick={() => load(0)} className="btn-secondary gap-1.5" disabled={loading}>
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {failed && (
        <p role="alert" className="mb-3 text-sm text-red-700">The audit trail didn't load. Press Refresh to try again.</p>
      )}

      <div className="card overflow-auto flex-1 min-h-0">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>When</th>
              <th className={th}>What happened</th>
              <th className={th}>Client</th>
              <th className={th}>Record</th>
              <th className={`${th} w-1/2 min-w-[260px]`}>Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-border)]/50">
            {entries.length === 0 && !loading && !failed && (
              <tr>
                <td colSpan={5} className="px-4 py-12 text-center text-[var(--color-text-secondary)]">
                  Nothing was recorded on these dates.
                </td>
              </tr>
            )}
            {entries.map((entry) => {
              const isWarning = WARNING_ACTION_TYPES.has(entry.action_type);
              return (
                <tr key={entry.id} className={`align-top ${isWarning ? 'bg-amber-50/50' : 'hover:bg-[var(--color-hover)]'}`}>
                  <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-[var(--color-text-secondary)]">{formatTimestamp(entry.timestamp || entry.created_at)}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap font-medium">
                    <span className={`inline-flex items-center gap-1.5 ${isWarning ? 'text-amber-700' : 'text-[var(--color-text)]'}`}>
                      {isWarning && <AlertTriangle size={14} aria-label="Needs attention" />}
                      {formatActionType(entry.action_type || entry.action || '')}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{entry.client_name || (entry.client_id ? `Client #${entry.client_id}` : '')}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap text-[var(--color-text-secondary)]">{formatEntity(entry.entity_type, entry.entity_id)}</td>
                  <td className="px-4 py-2.5 text-[var(--color-text-secondary)]" style={{ overflowWrap: 'anywhere' }}>{formatDetail(entry.detail, entry.action_type)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex items-center gap-3 mt-3 text-sm text-[var(--color-text-secondary)]">
        <span>{loading && entries.length === 0 ? 'Loading' : `Showing ${entries.length} of ${total}`}</span>
        {entries.length < total && (
          <button type="button" onClick={() => load(entries.length)} className="btn-secondary" disabled={loading}>Show more</button>
        )}
      </div>
    </div>
  );
}
