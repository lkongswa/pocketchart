import React, { useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle, Circle, X, XCircle } from 'lucide-react';
import type { ValidationIssue, ValidationFixes } from '../../shared/types/validation';
import { ISSUE_TO_FIELD_MAP, ISSUE_TO_CLIENT_FIELD_MAP } from '../../shared/types/validation';
import {
  TextareaEditor,
  SelectEditor,
  DateEditor,
  FreqDurationEditor,
  GoalStatusEditor,
  GoalPerfEditor,
  GoalDateEditor,
  ICD10SearchEditor,
} from './fix-it-editors';

interface SignConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (fixes: ValidationFixes) => void;
  /** Keep what was filled in without signing (also used when leaving the dialog). */
  onSaveAndClose?: (fixes: ValidationFixes) => void;
  issues: ValidationIssue[];
  onClientUpdate?: (updates: Record<string, any>) => Promise<void>;
  clientName?: string;
  /** Jump to the part of the form an issue names (its scrollTarget). */
  onGoTo?: (scrollTarget: string) => void;
  /** A form's own editor for an issue, by issue id, in place of the plain one. */
  editors?: Record<string, (value: string, onChange: (value: string) => void) => React.ReactNode>;
  /** Signing an amendment of an already signed document: changes the wording. */
  amending?: boolean;
}

const localDay = (daysAgo = 0): string => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** A complete date, not a half-typed year like 0002-11-06. */
const isFullDate = (d: unknown): d is string => typeof d === 'string' && /^(19|20)\d{2}-\d{2}-\d{2}$/.test(d);

/** "Treatment Plan is required" heads its own field as "Treatment Plan". */
const heading = (issue: ValidationIssue): string =>
  issue.fixable ? issue.message.replace(/ (is )?(empty|required|missing)$/, '') : issue.message;

const GOAL_FIELD: Record<string, string> = {
  goal_status: 'status_at_report',
  goal_perf: 'performance_data',
  goal_dates: 'target_date',
};

/** Whether this item has everything it needs. */
function isFilled(issue: ValidationIssue, fix: any): boolean {
  if (!issue.fixable || fix == null) return false;
  switch (issue.fieldType) {
    case 'goal_status':
    case 'goal_perf':
      return (issue.goalContext || []).every((g) => !!fix[g.goalId]?.trim());
    case 'goal_dates':
      return (issue.goalContext || []).every((g) => isFullDate(fix[g.goalId]));
    case 'date': // visit, evaluation and birth dates: never in the future
      return isFullDate(fix) && fix <= localDay();
    case 'freq_duration':
      return /^\d+x\/week for \d+ weeks$/.test(fix);
    case 'icd10_search':
      return !!fix.code?.trim();
    default:
      return typeof fix === 'string' && fix.trim().length > 0;
  }
}

/** Turn the entries into updates. Blank or half-typed entries are left out, so they never erase anything. */
function buildFixes(issues: ValidationIssue[], entries: Record<string, any>): ValidationFixes {
  const out: ValidationFixes = { documentFixes: {}, clientFixes: {}, goalFixes: {} };
  for (const issue of issues) {
    const fix = entries[issue.id];
    if (!issue.fixable || fix == null) continue;

    const goalField = GOAL_FIELD[issue.fieldType];
    if (goalField) {
      for (const [goalId, value] of Object.entries(fix as Record<string, string>)) {
        if (!value?.trim() || (goalField === 'target_date' && !isFullDate(value))) continue;
        out.goalFixes[Number(goalId)] = { ...out.goalFixes[Number(goalId)], [goalField]: value };
      }
      continue;
    }

    if (issue.fieldType === 'freq_duration' ? !String(fix).trim() : !isFilled(issue, fix)) continue;
    if (issue.target === 'document') {
      const field = ISSUE_TO_FIELD_MAP[issue.id];
      if (field) out.documentFixes[field] = fix;
    } else if (issue.target === 'client') {
      if (issue.fieldType === 'icd10_search') {
        out.clientFixes.primary_dx_code = fix.code;
        out.clientFixes.primary_dx_description = fix.description;
      } else {
        const field = ISSUE_TO_CLIENT_FIELD_MAP[issue.id];
        if (field) out.clientFixes[field] = fix;
      }
    }
  }
  return out;
}

/** Mounted fresh each time it opens, so it never carries over entries or a stuck button from last time. */
export default function SignConfirmDialog(props: SignConfirmDialogProps) {
  return props.isOpen ? <SignDialog {...props} /> : null;
}

function SignDialog({
  onClose,
  onConfirm,
  onSaveAndClose,
  issues,
  onClientUpdate,
  clientName,
  onGoTo,
  editors = {},
  amending = false,
}: SignConfirmDialogProps) {
  const [entries, setEntries] = useState<Record<string, any>>({});
  const [processing, setProcessing] = useState(false);
  const [failed, setFailed] = useState(false);

  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  const left = errors.filter((i) => !isFilled(i, entries[i.id])).length;
  const goBackItems = errors.filter((i) => !i.fixable).length;
  const firstTextId = [...errors, ...warnings].find((i) => i.fixable)?.id;

  const fixes = buildFixes(issues, entries);
  const anyFixes =
    Object.keys(fixes.documentFixes).length + Object.keys(fixes.clientFixes).length + Object.keys(fixes.goalFixes).length > 0;

  const run = async (then: (f: ValidationFixes) => void) => {
    if (processing) return;
    setProcessing(true);
    setFailed(false);
    try {
      if (Object.keys(fixes.clientFixes).length > 0 && onClientUpdate) await onClientUpdate(fixes.clientFixes);
      then(fixes);
    } catch (err) {
      console.error('Sign dialog: saving the client details failed:', err);
      setFailed(true);
      setProcessing(false);
    }
  };

  const sign = () => run(onConfirm);
  /** Leave without signing. Anything filled in is kept. */
  const goBack = (scrollTarget?: string) => {
    const after = () => { if (scrollTarget) onGoTo?.(scrollTarget); };
    if (anyFixes && onSaveAndClose) return run((f) => { onSaveAndClose(f); after(); });
    onClose();
    after();
  };

  const renderEditor = (issue: ValidationIssue) => {
    const entry = entries[issue.id];
    const set = (value: any) => setEntries((prev) => ({ ...prev, [issue.id]: value }));
    const text: string = entry ?? issue.currentValue ?? '';
    const own = editors[issue.id];
    if (own) return own(text, set);

    switch (issue.fieldType) {
      case 'textarea':
        return (
          <TextareaEditor
            value={text}
            placeholder={issue.hint}
            chips={issue.chipOptions}
            autoFocus={issue.id === firstTextId}
            onChange={set}
          />
        );
      case 'select':
      case 'select_gender':
        return <SelectEditor value={text} options={issue.options || []} onChange={set} />;
      case 'date':
        return (
          <DateEditor
            value={text}
            max={localDay()}
            quickPicks={issue.target === 'document'
              ? [{ label: 'Today', date: localDay() }, { label: 'Yesterday', date: localDay(1) }]
              : []}
            onChange={set}
          />
        );
      case 'freq_duration':
        return <FreqDurationEditor onChange={set} />;
      case 'icd10_search':
        return <ICD10SearchEditor value={entry} common={issue.options} onChange={set} />;
      case 'goal_status':
        return <GoalStatusEditor goals={issue.goalContext || []} values={entry || {}} onChange={set} />;
      case 'goal_perf':
        return <GoalPerfEditor goals={issue.goalContext || []} values={entry || {}} onChange={set} />;
      case 'goal_dates':
        return (
          <GoalDateEditor
            goals={issue.goalContext || []}
            values={entry || {}}
            fromDate={issue.currentValue || ''}
            onChange={set}
          />
        );
      default:
        return null;
    }
  };

  const renderItem = (issue: ValidationIssue) => {
    const filled = isFilled(issue, entries[issue.id]);
    const isError = issue.severity === 'error';
    return (
      <div
        key={issue.id}
        data-issue={issue.id}
        className={`rounded-lg border p-3 ${
          filled ? 'border-green-300 bg-green-50/40'
            : !issue.fixable ? (isError ? 'border-red-200 bg-red-50/50' : 'border-amber-200 bg-amber-50/50')
            : 'border-[var(--color-border)]'
        }`}
      >
        <div className="flex items-start gap-2">
          {filled ? <CheckCircle className="w-4 h-4 text-green-600 shrink-0 mt-0.5" />
            : !issue.fixable ? (isError
              ? <XCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              : <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />)
            : <Circle className={`w-4 h-4 shrink-0 mt-0.5 ${isError ? 'text-red-400' : 'text-gray-300'}`} />}
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-[var(--color-text)]">{heading(issue)}</p>
            {issue.guidance && <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">{issue.guidance}</p>}
          </div>
          {!issue.fixable && issue.scrollTarget && onGoTo && (
            <button
              type="button"
              disabled={processing}
              onClick={() => goBack(issue.scrollTarget)}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline shrink-0"
            >
              Take me there <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        {issue.fixable && <div className="mt-2.5">{renderEditor(issue)}</div>}
      </div>
    );
  };

  const forName = clientName ? ` for ${clientName}` : '';
  const title = amending ? `Sign the Amendment${forName}?`
    : issues.length === 0 ? (clientName ? `Sign & Finalize${forName}?` : 'Sign & Finalize This Document?')
    : left > 0 ? `Almost Ready to Sign${forName}`
    : `Ready to Sign${forName}`;
  const canSign = left === 0 && !processing;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className={`bg-[var(--color-surface)] rounded-xl shadow-xl w-full mx-4 overflow-hidden max-h-[90vh] flex flex-col ${
        issues.length === 0 ? 'max-w-md' : 'max-w-2xl'
      }`}>
        <div className="flex items-center justify-between px-6 pt-5 pb-2 shrink-0">
          <h2 className="text-lg font-semibold text-[var(--color-text)]">{title}</h2>
          <button onClick={() => goBack()} aria-label="Close" className="p-1 rounded hover:bg-gray-100 text-[var(--color-text-secondary)]">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 py-3 space-y-3 overflow-y-auto flex-1">
          {amending ? (
            <p className="text-sm text-[var(--color-text-secondary)]">
              Signing saves your changes and adds a note at the bottom of the document saying it was amended,
              when, by whom, why and what changed. The version signed before stays on file.
            </p>
          ) : issues.length === 0 && (
            <p className="text-sm text-[var(--color-text-secondary)]">
              Once signed, this document becomes part of the official medical record
              and cannot be edited. You can add amendments later if needed.
            </p>
          )}
          {errors.map(renderItem)}
          {warnings.length > 0 && (
            <>
              <p className="text-xs font-medium text-[var(--color-text-secondary)] pt-1">
                {errors.length > 0 ? 'Optional. These do not stop you from signing.' : 'Nothing is missing. These are reminders only, so you can sign as it is.'}
              </p>
              {warnings.map(renderItem)}
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-4 px-6 py-4 border-t border-[var(--color-border)] shrink-0">
          <p className={`text-xs ${failed ? 'text-red-600' : 'text-[var(--color-text-secondary)]'}`}>
            {failed ? 'The client details could not be saved. Please try again.'
              : left > 0 ? `${left} left${goBackItems > 0 ? `, ${goBackItems} on the form itself` : ''}`
              : amending ? ''
              : issues.length > 0 ? 'Once signed, this cannot be edited. You can add amendments later.' : ''}
          </p>
          <div className="flex items-center gap-3 shrink-0">
            <button onClick={() => goBack()} className="btn-secondary" disabled={processing}>
              {anyFixes && onSaveAndClose ? 'Save & Go Back' : 'Go Back'}
            </button>
            <button
              onClick={sign}
              disabled={!canSign}
              className={`px-4 py-2 text-sm font-medium rounded-lg border-2 transition-colors ${
                canSign
                  ? 'border-green-500 text-green-700 bg-white hover:bg-green-50'
                  : 'border-gray-300 text-gray-400 bg-gray-50 cursor-not-allowed'
              }`}
            >
              {processing ? 'Saving…' : amending ? 'Sign amendment' : 'Sign & Finalize'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
