import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Shield, AlertTriangle, CheckCircle, RotateCcw, Settings } from 'lucide-react';
import type { ComplianceTracking, CompliancePreset, RecertSignatureStatus } from '@shared/types';
import RecertStepper from './RecertStepper';
import RecertTrack, { type TrackEval } from './RecertTrack';
import { evalStartsCertPeriod } from '../../shared/recert';
import FaxSendModal from './FaxSendModal';
import type { StepFax } from './CertSteps';

interface ComplianceSectionProps {
  clientId: number;
  /** Show only a specific card: 'progress', 'recert', or undefined for both + settings bar */
  card?: 'progress' | 'recert';
  /** Recert card: start a new recert (the chart opens the re-eval as a popup). */
  onStartRecert?: () => void;
  /** Recert card: open an unsigned re-eval to finish it. */
  onOpenEval?: (evalId: number) => void;
  /** Recert card: email / save the signed eval the current cert rests on. */
  onEmailEval?: (evalId: number) => void;
  onPdfEval?: (evalId: number) => void;
  /** Change this number to make the section re-read its data (e.g. after the popup closes). */
  refreshKey?: number;
  /** Called after anything here changes the recert dates or signature status. */
  onChanged?: () => void;
}

const PRESET_LABELS: Record<CompliancePreset, string> = {
  medicare: 'Medicare (10 visits / 30 days, 90-day recert)',
  custom: 'Custom',
  none: 'Disabled',
};

export default function ComplianceSection({ clientId, card, onStartRecert, onOpenEval, onEmailEval, onPdfEval, refreshKey, onChanged }: ComplianceSectionProps) {
  const [compliance, setCompliance] = useState<ComplianceTracking | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [hasEval, setHasEval] = useState(false);

  // Fax-to-MD wiring for the Send step of the recert stepper
  const [latestEvalId, setLatestEvalId] = useState<number | null>(null);
  // Recert card: the signed eval the plan of care rests on, and a re-eval started but not signed.
  const [governingEval, setGoverningEval] = useState<TrackEval | null>(null);
  const [draftReEval, setDraftReEval] = useState<TrackEval | null>(null);
  // Faxes on record for the governing eval — shown when the card's Fax step is clicked.
  const [governingFax, setGoverningFax] = useState<StepFax | null>(null);
  const [referringPhysicianId, setReferringPhysicianId] = useState<number | null>(null);
  const [referringPhysicianName, setReferringPhysicianName] = useState<string>('');
  const [referringFax, setReferringFax] = useState<string>('');
  const [faxModalOpen, setFaxModalOpen] = useState(false);

  // Edit form state
  const [preset, setPreset] = useState<CompliancePreset>('none');
  const [progressVisits, setProgressVisits] = useState(10);
  const [progressDays, setProgressDays] = useState(30);
  const [recertDays, setRecertDays] = useState(90);
  const [physicianOrderRequired, setPhysicianOrderRequired] = useState(false);

  const loadCompliance = useCallback(async (opts?: { background?: boolean }) => {
    try {
      // A background refresh (e.g. right after a fax queues) must NOT flip `loading`,
      // or the whole section unmounts to the "Loading…" div and tears down the open
      // FaxSendModal before its success screen can show.
      if (!opts?.background) setLoading(true);
      const [data, evals, client, faxes] = await Promise.all([
        window.api.compliance.getByClient(clientId),
        window.api.evaluations.listByClient(clientId),
        window.api.clients.get(clientId).catch(() => null),
        window.api.fax.getOutboundByClient(clientId).catch(() => []),
      ]);
      setCompliance(data);
      const evalList = Array.isArray(evals) ? evals : [];
      setHasEval(evalList.length > 0);
      // Evals come back ordered by eval_date DESC — [0] is the most recent, the one to fax.
      setLatestEvalId(evalList.length > 0 ? (evalList[0] as any).id ?? null : null);
      const typed = evalList as unknown as TrackEval[];
      const governing = typed.find((e) => e.signed_at && evalStartsCertPeriod(e.eval_type)) ?? null;
      setGoverningEval(governing);
      // Newest first, as the fax log returns them.
      const mine = (Array.isArray(faxes) ? faxes : []).filter((f) => governing && f.eval_id === governing.id);
      setGoverningFax(mine.length > 0
        ? { count: mine.length, lastSentAt: mine[0].sent_at, lastStatus: mine[0].status, receivedBack: mine.some((f) => f.has_received_back > 0) }
        : null);
      setDraftReEval(typed.find((e) => !e.signed_at && e.eval_type === 'reassessment') ?? null);
      if (client) {
        setReferringPhysicianId((client as any).referring_physician_id ?? null);
        setReferringPhysicianName((client as any).referring_physician || '');
        setReferringFax((client as any).referring_fax || '');
      }
      if (data) {
        setPreset(data.compliance_preset);
        setProgressVisits(data.progress_visit_threshold);
        setProgressDays(data.progress_day_threshold);
        setRecertDays(data.recert_day_threshold);
        setPhysicianOrderRequired(data.physician_order_required);
      }
    } catch (err) {
      console.error('Failed to load compliance:', err);
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => {
    loadCompliance();
  }, [loadCompliance]);

  // The chart asks for a quiet re-read (no "Loading…" flash) when its recert popup closes.
  const firstRefresh = useRef(true);
  useEffect(() => {
    if (firstRefresh.current) { firstRefresh.current = false; return; }
    loadCompliance({ background: true });
  }, [refreshKey, loadCompliance]);

  const handlePresetChange = (newPreset: CompliancePreset) => {
    setPreset(newPreset);
    if (newPreset === 'medicare') {
      setProgressVisits(10);
      setProgressDays(30);
      setRecertDays(90);
      setPhysicianOrderRequired(true);
    } else if (newPreset === 'none') {
      setProgressVisits(0);
      setProgressDays(0);
      setRecertDays(0);
      setPhysicianOrderRequired(false);
    }
  };

  const handleSave = async () => {
    try {
      await window.api.compliance.updateSettings(clientId, {
        tracking_enabled: preset !== 'none',
        compliance_preset: preset,
        progress_visit_threshold: progressVisits,
        progress_day_threshold: progressDays,
        recert_day_threshold: recertDays,
        physician_order_required: physicianOrderRequired,
      });
      setEditing(false);
      loadCompliance();
    } catch (err) {
      console.error('Failed to save compliance settings:', err);
    }
  };

  const handleResetProgressCounter = async () => {
    if (!window.confirm('Reset progress note visit counter to 0? This is typically done after writing a progress report.')) return;
    try {
      await window.api.compliance.resetProgressCounter(clientId);
      loadCompliance();
    } catch (err) {
      console.error('Failed to reset counter:', err);
    }
  };

  // Inline visit count editing
  const [editingVisitCount, setEditingVisitCount] = useState(false);
  const [visitCountInput, setVisitCountInput] = useState('');
  const visitInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editingVisitCount) visitInputRef.current?.focus();
  }, [editingVisitCount]);

  const startEditVisitCount = () => {
    setVisitCountInput(String(compliance?.visits_since_last_progress ?? 0));
    setEditingVisitCount(true);
  };

  const commitVisitCount = async () => {
    setEditingVisitCount(false);
    const num = parseInt(visitCountInput, 10);
    if (isNaN(num) || num < 0) return;
    if (num === compliance?.visits_since_last_progress) return;
    try {
      await window.api.compliance.setVisitCount(clientId, num);
      loadCompliance();
    } catch (err) {
      console.error('Failed to set visit count:', err);
    }
  };

  const handleResetRecertCounter = async () => {
    if (!window.confirm('Reset recertification date to today? This is typically done after receiving a new physician order.')) return;
    try {
      await window.api.compliance.resetRecertCounter(clientId);
      loadCompliance();
      onChanged?.();
    } catch (err) {
      console.error('Failed to reset recert:', err);
    }
  };

  const handleSetRecertDue = async (dueDate: string) => {
    try {
      await window.api.compliance.setRecertDue(clientId, dueDate);
      loadCompliance();
      onChanged?.();
    } catch (err) {
      console.error('Failed to set recert due date:', err);
    }
  };

  const handleUpdateSignatureStatus = async (newStatus: RecertSignatureStatus) => {
    try {
      await window.api.compliance.updateSignatureStatus(clientId, newStatus);
      loadCompliance();
      onChanged?.();
    } catch (err) {
      console.error('Failed to update signature status:', err);
    }
  };

  // Fax the signed eval the plan rests on; fall back to the newest eval on file.
  const faxEvalId = governingEval?.id ?? latestEvalId;
  const handleOpenFax = () => {
    if (!faxEvalId) {
      window.alert('No evaluation found to fax. Create and sign an eval first.');
      return;
    }
    setFaxModalOpen(true);
  };

  const handleFaxSent = async () => {
    // A fax was queued — advance the tracker from "Send" to "Awaiting".
    try {
      await window.api.compliance.updateSignatureStatus(clientId, 'sent');
    } catch (err) {
      console.error('Failed to advance signature status after fax:', err);
    }
    // Background refresh so the FaxSendModal stays mounted and shows its "Fax queued!" screen.
    loadCompliance({ background: true });
    onChanged?.();
  };

  const handleClearEvalGate = async () => {
    try {
      await window.api.compliance.clearEvalGate(clientId, true);
      loadCompliance();
    } catch (err) {
      console.error('Failed to clear eval gate:', err);
    }
  };

  if (loading) {
    return <div className="text-sm text-[var(--color-text-secondary)]">Loading compliance data...</div>;
  }

  // Settings form
  if (editing) {
    return (
      <div className="card p-5 space-y-4">
        <div className="card-head flex items-center justify-between">
          <h3 className="section-title flex items-center gap-2">
            <Settings size={16} className="text-[var(--color-primary)]" />
            Compliance Settings
          </h3>
        </div>

        <div>
          <label className="label">Compliance Preset</label>
          <select
            className="select w-full"
            value={preset}
            onChange={(e) => handlePresetChange(e.target.value as CompliancePreset)}
          >
            <option value="none">Disabled</option>
            <option value="medicare">Medicare (10 visits / 30 days, 90-day recert)</option>
            <option value="custom">Custom</option>
          </select>
        </div>

        {preset !== 'none' && (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="label">Progress Report: Visit Threshold</label>
                <input
                  type="number"
                  className="input w-full"
                  min={0}
                  value={progressVisits}
                  onChange={(e) => setProgressVisits(parseInt(e.target.value, 10) || 0)}
                  disabled={preset === 'medicare'}
                />
              </div>
              <div>
                <label className="label">Progress Report: Day Threshold</label>
                <input
                  type="number"
                  className="input w-full"
                  min={0}
                  value={progressDays}
                  onChange={(e) => setProgressDays(parseInt(e.target.value, 10) || 0)}
                  disabled={preset === 'medicare'}
                />
              </div>
              <div>
                <label className="label">Recertification: Day Threshold</label>
                <input
                  type="number"
                  className="input w-full"
                  min={0}
                  value={recertDays}
                  onChange={(e) => setRecertDays(parseInt(e.target.value, 10) || 0)}
                  disabled={preset === 'medicare'}
                />
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={physicianOrderRequired}
                onChange={(e) => setPhysicianOrderRequired(e.target.checked)}
                className="w-4 h-4 rounded border-gray-300 accent-[var(--color-primary)]"
              />
              <span className="text-sm text-[var(--color-text)]">Physician order / referral required</span>
            </label>
          </>
        )}

        <div className="flex justify-end gap-2">
          <button className="btn-secondary btn-sm" onClick={() => setEditing(false)}>Cancel</button>
          <button className="btn-primary btn-sm" onClick={handleSave}>Save Settings</button>
        </div>
      </div>
    );
  }

  // No compliance data or not enabled
  if (!compliance || !compliance.tracking_enabled) {
    // When rendering a single card in split mode, show nothing if disabled
    if (card) return null;
    return (
      <div className="card p-6 text-center">
        <Shield size={32} className="mx-auto text-[var(--color-text-secondary)] mb-3 opacity-40" />
        <p className="text-sm text-[var(--color-text-secondary)] mb-3">
          Compliance tracking is not enabled for this client.
        </p>
        <button className="btn-primary btn-sm" onClick={() => setEditing(true)}>
          Enable Compliance Tracking
        </button>
      </div>
    );
  }

  // Progress status
  const progressDue = compliance.next_progress_due ? new Date(compliance.next_progress_due) : null;
  const recertDue = compliance.next_recert_due ? new Date(compliance.next_recert_due.slice(0, 10) + 'T00:00:00') : null;
  const now = new Date();
  const progressOverdue = progressDue && progressDue < now;
  const recertOverdue = recertDue && recertDue < now;

  // ── Single-card mode: render just one card inline ──
  if (card === 'progress') {
    return (
      <div className={`card p-3 border-l-4 ${progressOverdue ? 'border-l-red-400 bg-red-50/50' : 'border-l-green-400 bg-green-50/50'}`}>
        <div className="flex items-center justify-between mb-1">
          <h4 className="text-xs font-semibold text-[var(--color-text)] flex items-center gap-1.5">
            {progressOverdue ? <AlertTriangle size={12} className="text-red-500" /> : <CheckCircle size={12} className="text-green-500" />}
            Progress Report
          </h4>
          <button className="btn-ghost p-1" onClick={handleResetProgressCounter} title="Reset counter">
            <RotateCcw size={11} />
          </button>
        </div>
        <div className="space-y-0.5 text-xs">
          <p className="text-[var(--color-text)]">
            Visits since last:{' '}
            {editingVisitCount ? (
              <input
                ref={visitInputRef}
                type="number"
                min={0}
                className="inline-block w-10 px-1 py-0 text-xs font-bold border border-[var(--color-border)] rounded text-center"
                value={visitCountInput}
                onChange={(e) => setVisitCountInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') commitVisitCount(); if (e.key === 'Escape') setEditingVisitCount(false); }}
                onBlur={commitVisitCount}
              />
            ) : (
              <strong
                className="cursor-pointer hover:underline hover:text-blue-600"
                onClick={startEditVisitCount}
                title="Click to adjust visit count"
              >{compliance.visits_since_last_progress}</strong>
            )} / {compliance.progress_visit_threshold}
          </p>
          {progressDue && (
            <p className={progressOverdue ? 'text-red-600 font-medium' : 'text-[var(--color-text-secondary)]'}>
              {progressOverdue ? 'OVERDUE' : 'Due'}: {progressDue.toLocaleDateString()}
            </p>
          )}
        </div>
      </div>
    );
  }

  if (card === 'recert') {
    // Nothing to track yet: no signed eval, no re-eval started, no due date.
    if (!governingEval && !draftReEval && !compliance.next_recert_due) {
      return (
        <p className="text-xs text-[var(--color-text-secondary)]">
          Recert tracking starts when an evaluation is signed.{' '}
          <button type="button" className="text-teal-600 hover:underline font-medium" onClick={() => setEditing(true)}>Recert settings</button>
        </p>
      );
    }
    return (
      <>
        <RecertTrack
          compliance={compliance}
          governing={governingEval}
          draft={draftReEval}
          physicianName={referringPhysicianName}
          fax={governingFax}
          onStart={onStartRecert}
          onOpenDraft={onOpenEval}
          onFax={handleOpenFax}
          onOpenDoc={onOpenEval}
          onEmail={onEmailEval}
          onPdf={onPdfEval}
          onAdvanceStatus={handleUpdateSignatureStatus}
          onResetRecert={handleResetRecertCounter}
          onSetDueDate={handleSetRecertDue}
          onEditSettings={() => setEditing(true)}
        />
        <FaxSendModal
          isOpen={faxModalOpen}
          onClose={() => setFaxModalOpen(false)}
          clientId={clientId}
          documentId={faxEvalId ?? undefined}
          docType="eval"
          referringPhysicianId={referringPhysicianId}
          referringPhysicianName={referringPhysicianName}
          referringFax={referringFax}
          onSent={handleFaxSent}
        />
      </>
    );
  }

  // ── Default: both cards in a grid with settings bar ──
  return (
    <div className="space-y-4">
      {/* Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Progress Report Status */}
        <div className={`card p-4 border-l-4 ${progressOverdue ? 'border-l-red-400 bg-red-50/50' : 'border-l-green-400 bg-green-50/50'}`}>
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-sm font-semibold text-[var(--color-text)] flex items-center gap-1.5">
              {progressOverdue ? <AlertTriangle size={14} className="text-red-500" /> : <CheckCircle size={14} className="text-green-500" />}
              Progress Report
            </h4>
            <button className="btn-ghost btn-sm" onClick={handleResetProgressCounter} title="Reset counter">
              <RotateCcw size={12} />
            </button>
          </div>
          <div className="space-y-1 text-xs">
            <p className="text-[var(--color-text)]">
              Visits since last:{' '}
              {editingVisitCount ? (
                <input
                  ref={visitInputRef}
                  type="number"
                  min={0}
                  className="inline-block w-12 px-1 py-0 text-xs font-bold border border-[var(--color-border)] rounded text-center"
                  value={visitCountInput}
                  onChange={(e) => setVisitCountInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') commitVisitCount(); if (e.key === 'Escape') setEditingVisitCount(false); }}
                  onBlur={commitVisitCount}
                />
              ) : (
                <strong
                  className="cursor-pointer hover:underline hover:text-blue-600"
                  onClick={startEditVisitCount}
                  title="Click to adjust visit count"
                >{compliance.visits_since_last_progress}</strong>
              )} / {compliance.progress_visit_threshold}
            </p>
            {compliance.last_progress_date && (
              <p className="text-[var(--color-text-secondary)]">
                Last progress: {new Date(compliance.last_progress_date).toLocaleDateString()}
              </p>
            )}
            {progressDue && (
              <p className={progressOverdue ? 'text-red-600 font-medium' : 'text-[var(--color-text-secondary)]'}>
                {progressOverdue ? 'OVERDUE' : 'Due'}: {progressDue.toLocaleDateString()}
              </p>
            )}
          </div>
        </div>

        {/* Recertification Status */}
        <RecertStepper
          compliance={compliance}
          hasEval={hasEval}
          onAdvanceStatus={handleUpdateSignatureStatus}
          onClearEvalGate={handleClearEvalGate}
          onResetRecert={handleResetRecertCounter}
          onSetDueDate={handleSetRecertDue}
          onEditSettings={() => setEditing(true)}
          onFax={handleOpenFax}
        />
      </div>

      <FaxSendModal
        isOpen={faxModalOpen}
        onClose={() => setFaxModalOpen(false)}
        clientId={clientId}
        documentId={latestEvalId ?? undefined}
        docType="eval"
        referringPhysicianId={referringPhysicianId}
        referringPhysicianName={referringPhysicianName}
        referringFax={referringFax}
        onSent={handleFaxSent}
      />

      {/* Info bar */}
      <div className="flex items-center justify-between">
        <p className="text-xs text-[var(--color-text-secondary)]">
          Preset: {PRESET_LABELS[compliance.compliance_preset]}
          {compliance.physician_order_required && ' · Physician order required'}
        </p>
        <button className="btn-ghost btn-sm text-xs" onClick={() => setEditing(true)}>
          <Settings size={12} className="mr-1" /> Edit Settings
        </button>
      </div>
    </div>
  );
}
