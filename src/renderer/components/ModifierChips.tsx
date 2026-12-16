import React from 'react';
import { MODIFIER_OPTIONS, MODIFIER_CONFLICTS, toggleModifier } from '../../shared/billingOptions';

interface ModifierChipsProps {
  value: string[];
  onChange: (next: string[]) => void;
  hint?: boolean;
}

/** One-click toggle chips for CPT modifiers (no dropdown). Hover a chip for its meaning. */
export default function ModifierChips({ value, onChange, hint = true }: ModifierChipsProps) {
  const selected = value.filter((m) => m && m.trim());
  // Keep any saved modifier that isn't in the standard list visible so it can be removed
  const extras = selected
    .filter((m) => !MODIFIER_OPTIONS.some((o) => o.value === m))
    .map((m) => ({ value: m, label: m, tooltip: 'Custom modifier' }));

  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {[...MODIFIER_OPTIONS, ...extras].map((opt) => {
          const on = selected.includes(opt.value);
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={on}
              title={`${opt.label} — ${opt.tooltip}`}
              // Picking a modifier un-picks one it cannot share a claim line with (KX and GA).
              onClick={() => onChange(toggleModifier(selected, opt.value))}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                on
                  ? 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]'
                  : 'bg-white text-[var(--color-text-secondary)] border-[var(--color-border)] hover:border-[var(--color-primary)]'
              }`}
            >
              {opt.value}
            </button>
          );
        })}
      </div>
      {hint && <p className="text-xs text-[var(--color-text-tertiary)] mt-1">Click to toggle · hover for meaning</p>}
      {selected.some((m) => MODIFIER_CONFLICTS[m]) && (
        <p className="text-xs text-[var(--color-text-tertiary)] mt-0.5">KX and GA cannot go on the same claim line, so picking one un-picks the other.</p>
      )}
    </div>
  );
}
