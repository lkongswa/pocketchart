import React, { useState } from 'react';
import { PickButton, fieldClass } from './PickButton';

interface FreqDurationEditorProps {
  onChange: (value: string) => void;
}

const FREQ = [1, 2, 3];
const WEEKS = [4, 8, 12];

/** Times a week and number of weeks, as the same one-tap choices the eval form has. */
export function FreqDurationEditor({ onChange }: FreqDurationEditorProps) {
  const [freq, setFreq] = useState(0);
  const [weeks, setWeeks] = useState(0);

  const set = (f: number, w: number) => {
    setFreq(f);
    setWeeks(w);
    onChange(f > 0 && w > 0 ? `${f}x/week for ${w} weeks` : f > 0 ? `${f}x/week` : w > 0 ? `${w} weeks` : '');
  };

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <div className="flex items-center gap-2">
        {FREQ.map((f) => (
          <PickButton key={f} active={freq === f} onClick={() => set(f, weeks)}>{f}x</PickButton>
        ))}
        <input
          type="number" min={1} max={7} placeholder="Other" aria-label="Other times per week"
          className={`w-20 text-center ${fieldClass}`}
          value={freq > 0 && !FREQ.includes(freq) ? freq : ''}
          onChange={(e) => set(parseInt(e.target.value, 10) || 0, weeks)}
        />
        <span className="text-xs text-[var(--color-text-secondary)]">a week</span>
      </div>
      <div className="flex items-center gap-2">
        {WEEKS.map((w) => (
          <PickButton key={w} active={weeks === w} onClick={() => set(freq, w)}>{w} wks</PickButton>
        ))}
        <input
          type="number" min={1} max={52} placeholder="Other" aria-label="Other number of weeks"
          className={`w-20 text-center ${fieldClass}`}
          value={weeks > 0 && !WEEKS.includes(weeks) ? weeks : ''}
          onChange={(e) => set(freq, parseInt(e.target.value, 10) || 0)}
        />
        <span className="text-xs text-[var(--color-text-secondary)]">weeks</span>
      </div>
    </div>
  );
}
