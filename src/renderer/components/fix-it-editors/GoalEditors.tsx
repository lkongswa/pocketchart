import React from 'react';
import type { GoalIssueContext } from '../../../shared/types/validation';
import { addDays } from '../../../shared/recert';
import { PickButton, fieldClass } from './PickButton';

interface GoalEditorProps {
  goals: GoalIssueContext[];
  values: Record<number, string>;
  onChange: (values: Record<number, string>) => void;
}

const STATUS_OPTIONS = [
  { value: 'progressing', label: 'Progressing' },
  { value: 'met', label: 'Met' },
  { value: 'regressed', label: 'Regressed' },
  { value: 'plateau', label: 'Plateau' },
  { value: 'discontinued', label: 'Discontinued' },
  { value: 'modified', label: 'Modified' },
];

function GoalLine({ goal }: { goal: GoalIssueContext }) {
  return (
    <div className="flex items-start gap-2 mb-1.5">
      <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 font-medium shrink-0">{goal.goalType}</span>
      <span className="text-xs text-[var(--color-text)] leading-5">{goal.goalText}</span>
    </div>
  );
}

export function GoalStatusEditor({ goals, values, onChange }: GoalEditorProps) {
  return (
    <div className="space-y-3">
      {goals.map((goal) => (
        <div key={goal.goalId}>
          <GoalLine goal={goal} />
          <div className="flex flex-wrap gap-1.5">
            {STATUS_OPTIONS.map((opt) => (
              <PickButton
                key={opt.value} small
                active={values[goal.goalId] === opt.value}
                onClick={() => onChange({ ...values, [goal.goalId]: opt.value })}
              >
                {opt.label}
              </PickButton>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function GoalPerfEditor({ goals, values, onChange }: GoalEditorProps) {
  return (
    <div className="space-y-3">
      {goals.map((goal) => (
        <div key={goal.goalId}>
          <GoalLine goal={goal} />
          <textarea
            className={`w-full resize-y ${fieldClass}`}
            rows={2}
            placeholder="Performance data, e.g. 70% with min cues"
            value={values[goal.goalId] || ''}
            onChange={(e) => onChange({ ...values, [goal.goalId]: e.target.value })}
          />
        </div>
      ))}
    </div>
  );
}

/** Target dates: 4 / 8 / 12 weeks from the document's date, or any date; one tap can set them all. */
export function GoalDateEditor({ goals, values, onChange, fromDate }: GoalEditorProps & { fromDate: string }) {
  const picks = fromDate ? [4, 8, 12].map((w) => ({ label: `${w} wks`, date: addDays(fromDate, w * 7) })) : [];
  return (
    <div className="space-y-3">
      {goals.length > 1 && picks.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-[var(--color-text-secondary)] mr-1">All goals:</span>
          {picks.map((p) => (
            <PickButton
              key={p.label} small
              active={goals.every((g) => values[g.goalId] === p.date)}
              onClick={() => onChange(Object.fromEntries(goals.map((g) => [g.goalId, p.date])))}
            >
              {p.label}
            </PickButton>
          ))}
        </div>
      )}
      {goals.map((goal) => (
        <div key={goal.goalId}>
          <GoalLine goal={goal} />
          <div className="flex flex-wrap items-center gap-1.5">
            {picks.map((p) => (
              <PickButton
                key={p.label} small
                active={values[goal.goalId] === p.date}
                onClick={() => onChange({ ...values, [goal.goalId]: p.date })}
              >
                {p.label}
              </PickButton>
            ))}
            <input
              type="date"
              className={`w-44 ${fieldClass}`}
              value={values[goal.goalId] || ''}
              onChange={(e) => onChange({ ...values, [goal.goalId]: e.target.value })}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
