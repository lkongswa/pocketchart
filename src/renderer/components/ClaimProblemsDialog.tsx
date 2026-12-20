import React, { useEffect, useState } from 'react';
import { X, XCircle, AlertTriangle } from 'lucide-react';
import type { CMS1500ReadinessCheck } from '../../shared/types';

export interface ClaimProblemGroup {
  clientId: number;
  clientName: string;
  problems: CMS1500ReadinessCheck[];
}

interface ClaimProblemsDialogProps {
  isOpen: boolean;
  groups: ClaimProblemGroup[];
  onClose: () => void;
  /** Called only after the "make it anyway" box has been ticked. */
  onProceed: () => void;
}

/**
 * Stops a batch of claim forms that still has problems (Billing > Claim Preview).
 * Same problems and wording as the chart's Claim Pre-Flight Check. Going on anyway
 * takes a tick and a second button, so it is never the default.
 */
export default function ClaimProblemsDialog({ isOpen, groups, onClose, onProceed }: ClaimProblemsDialogProps) {
  const [anyway, setAnyway] = useState(false);
  useEffect(() => { if (isOpen) setAnyway(false); }, [isOpen]);
  if (!isOpen) return null;
  const count = groups.reduce((sum, g) => sum + g.problems.length, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" data-testid="claim-problems-dialog">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative bg-white rounded-xl shadow-xl w-full max-w-lg mx-4 max-h-[80vh] overflow-hidden">
        <div className="card-head modal-head flex items-center justify-between px-6 py-4 border-b border-[var(--color-border)]">
          <h3 className="text-lg font-semibold text-[var(--color-text)] flex items-center gap-2">
            <AlertTriangle size={20} className="text-red-500" />
            Fix Before Sending
          </h3>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-gray-100">
            <X size={20} className="text-[var(--color-text-secondary)]" />
          </button>
        </div>

        <div className="px-6 py-4 overflow-y-auto max-h-[50vh] space-y-4">
          <p className="text-sm text-[var(--color-text)]">
            {count === 1 ? '1 thing is' : `${count} things are`} likely to get {groups.length === 1 ? 'this claim' : 'these claims'} sent back.
          </p>
          {groups.map((group) => (
            <div key={group.clientId}>
              <p className="text-sm font-semibold text-[var(--color-text)] mb-1.5">{group.clientName}</p>
              <div className="space-y-1.5">
                {group.problems.map((check) => (
                  <div key={check.field} className="flex items-start gap-2.5 p-2.5 rounded-lg bg-red-50">
                    <XCircle className="w-4 h-4 text-red-500 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-[var(--color-text)]">{check.label}</p>
                      {check.message && <p className="text-xs text-red-600 mt-0.5">{check.message}</p>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="px-6 py-4 border-t border-[var(--color-border)] space-y-3">
          <label className="flex items-start gap-2 text-xs text-[var(--color-text-secondary)] cursor-pointer">
            <input type="checkbox" className="mt-0.5" checked={anyway} onChange={(e) => setAnyway(e.target.checked)} data-testid="claim-anyway" />
            <span>I have checked these and want to make the claim anyway.</span>
          </label>
          <div className="flex items-center justify-end gap-3">
            {anyway && (
              <button className="btn-secondary" onClick={onProceed}>
                Make It Anyway
              </button>
            )}
            <button className="btn-primary" onClick={onClose}>
              Go Back and Fix
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
