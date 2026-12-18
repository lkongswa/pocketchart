import React from 'react';

/** One visible choice. Every option in the sign dialog is one of these, so nothing hides in a menu. */
export function PickButton({ active, onClick, children, small }: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  small?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`${small ? 'px-2.5 py-1 text-xs rounded-full' : 'px-3.5 py-2 text-sm rounded-lg'} font-medium border transition-colors ${
        active
          ? 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]'
          : 'bg-white text-[var(--color-text)] border-[var(--color-border)] hover:bg-gray-50'
      }`}
    >
      {children}
    </button>
  );
}

export const fieldClass =
  'text-sm px-3 py-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] focus:outline-none focus:ring-2 focus:ring-blue-400';
