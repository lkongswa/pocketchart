import React, { useState, useEffect } from 'react';
import { Trash2, Plus, Check } from 'lucide-react';
import type { FeeScheduleEntry } from '../../shared/types';
import { CPT_PRESETS } from './FeeScheduleModal';
import PriceInput from './PriceInput';

interface FeeScheduleTableProps {
  fees: FeeScheduleEntry[];
  onChange: (fees: FeeScheduleEntry[]) => void;
}

type Draft = { cpt_code: string; description: string; default_units: string; amount: string };

const toDraft = (f: FeeScheduleEntry): Draft => ({
  cpt_code: f.cpt_code,
  description: f.description || '',
  default_units: String(f.default_units ?? 1),
  amount: f.amount != null ? String(f.amount) : '',
});

const cellInput =
  'w-full bg-transparent rounded px-2 py-1 border border-transparent hover:border-[var(--color-border)] focus:border-teal-400 focus:bg-white outline-none';

/** Fee schedule with spreadsheet-style editing — click a cell, type, it saves on Enter / leaving the cell. */
export default function FeeScheduleTable({ fees, onChange }: FeeScheduleTableProps) {
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [savedId, setSavedId] = useState<number | null>(null);
  const [newRow, setNewRow] = useState<Draft>({ cpt_code: '', description: '', default_units: '1', amount: '' });
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const next: Record<number, Draft> = {};
    for (const f of fees) next[f.id] = toDraft(f);
    setDrafts(next);
  }, [fees]);

  const setField = (id: number, key: keyof Draft, value: string) =>
    setDrafts((d) => ({ ...d, [id]: { ...d[id], [key]: value } }));

  const commit = async (fee: FeeScheduleEntry) => {
    const d = drafts[fee.id];
    if (!d) return;
    const amount = parseFloat(d.amount);
    const units = parseInt(d.default_units, 10);
    const code = d.cpt_code.trim();
    // Invalid input → put the saved value back
    if (!code || isNaN(amount) || amount < 0) {
      setDrafts((all) => ({ ...all, [fee.id]: toDraft(fee) }));
      return;
    }
    const data = {
      cpt_code: code,
      description: d.description.trim(),
      default_units: isNaN(units) || units < 1 ? 1 : units,
      amount: Math.round(amount * 100) / 100,
      effective_date: fee.effective_date,
    };
    if (
      data.cpt_code === fee.cpt_code && data.description === (fee.description || '') &&
      data.default_units === fee.default_units && data.amount === fee.amount
    ) {
      setDrafts((all) => ({ ...all, [fee.id]: toDraft(fee) })); // normalize e.g. "175.0"
      return;
    }
    try {
      const updated = await window.api.feeSchedule.update(fee.id, data);
      onChange(fees.map((f) => (f.id === fee.id ? { ...f, ...data, ...(updated || {}) } : f)));
      setSavedId(fee.id);
      setTimeout(() => setSavedId((s) => (s === fee.id ? null : s)), 1500);
    } catch (err) {
      console.error('Failed to update fee:', err);
      setDrafts((all) => ({ ...all, [fee.id]: toDraft(fee) }));
    }
  };

  const addFee = async () => {
    const code = newRow.cpt_code.trim();
    const amount = parseFloat(newRow.amount);
    if (!code || isNaN(amount) || adding) return;
    setAdding(true);
    try {
      await window.api.feeSchedule.create({
        cpt_code: code,
        description: newRow.description.trim(),
        default_units: parseInt(newRow.default_units, 10) || 1,
        amount: Math.round(amount * 100) / 100,
        effective_date: new Date().toISOString().slice(0, 10),
      });
      onChange(await window.api.feeSchedule.list());
      setNewRow({ cpt_code: '', description: '', default_units: '1', amount: '' });
    } catch (err) {
      console.error('Failed to add fee:', err);
    } finally {
      setAdding(false);
    }
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
  };

  const th = 'text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider px-4 py-2.5';
  const canAdd = !!newRow.cpt_code.trim() && !isNaN(parseFloat(newRow.amount));

  return (
    <div className="border border-[var(--color-border)] rounded-lg overflow-hidden">
      <table className="w-full">
        <thead>
          <tr className="border-b border-[var(--color-border)] bg-gray-50">
            <th className={`text-left w-28 ${th}`}>CPT Code</th>
            <th className={`text-left ${th}`}>Description</th>
            <th className={`text-center w-20 ${th}`}>Units</th>
            <th className={`text-right w-32 ${th}`}>Amount</th>
            <th className="w-12"></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--color-border)]">
          {fees.map((fee) => {
            const d = drafts[fee.id] || toDraft(fee);
            const blur = () => void commit(fee);
            return (
              <tr key={fee.id} className="group hover:bg-gray-50/60">
                <td className="px-2 py-1">
                  <input className={`${cellInput} font-mono font-medium text-sm`} value={d.cpt_code}
                    onChange={(e) => setField(fee.id, 'cpt_code', e.target.value)} onBlur={blur} onKeyDown={onKey} />
                </td>
                <td className="px-2 py-1">
                  <input className={`${cellInput} text-sm`} value={d.description} placeholder="Description"
                    onChange={(e) => setField(fee.id, 'description', e.target.value)} onBlur={blur} onKeyDown={onKey} />
                </td>
                <td className="px-2 py-1">
                  <input className={`${cellInput} text-sm text-center`} type="number" min={1} value={d.default_units}
                    onChange={(e) => setField(fee.id, 'default_units', e.target.value)} onBlur={blur} onKeyDown={onKey} />
                </td>
                <td className="px-2 py-1">
                  <PriceInput value={d.amount} onChange={(v) => setField(fee.id, 'amount', v)}
                    onBlur={blur} onCommit={blur} onKeyDown={onKey} />
                </td>
                <td className="px-2 py-1 text-right">
                  {savedId === fee.id ? (
                    <Check className="w-4 h-4 text-teal-600 inline" aria-label="Saved" />
                  ) : (
                    <button
                      className="p-1 rounded hover:bg-red-50 text-red-500"
                      title="Delete fee"
                      onClick={async () => {
                        await window.api.feeSchedule.delete(fee.id);
                        onChange(fees.filter((f) => f.id !== fee.id));
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}

          {/* Add row */}
          <tr className="bg-teal-50/30">
            <td className="px-2 py-1.5">
              <input
                className={`${cellInput} font-mono text-sm border-dashed !border-[var(--color-border)]`}
                placeholder="+ Code"
                list="fee-cpt-presets"
                value={newRow.cpt_code}
                onChange={(e) => {
                  const code = e.target.value;
                  const preset = CPT_PRESETS.find((p) => p.code === code.trim());
                  setNewRow((r) => ({
                    ...r,
                    cpt_code: code,
                    description: preset && !r.description ? preset.description : r.description,
                  }));
                }}
                onKeyDown={(e) => { if (e.key === 'Enter') void addFee(); }}
              />
              <datalist id="fee-cpt-presets">
                {CPT_PRESETS.filter((p) => !fees.some((f) => f.cpt_code === p.code)).map((p) => (
                  <option key={p.code} value={p.code}>{p.description}</option>
                ))}
              </datalist>
            </td>
            <td className="px-2 py-1.5">
              <input className={`${cellInput} text-sm`} placeholder="Description" value={newRow.description}
                onChange={(e) => setNewRow((r) => ({ ...r, description: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') void addFee(); }} />
            </td>
            <td className="px-2 py-1.5">
              <input className={`${cellInput} text-sm text-center`} type="number" min={1} value={newRow.default_units}
                onChange={(e) => setNewRow((r) => ({ ...r, default_units: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') void addFee(); }} />
            </td>
            <td className="px-2 py-1.5">
              <PriceInput value={newRow.amount} onChange={(v) => setNewRow((r) => ({ ...r, amount: v }))}
                onKeyDown={(e) => { if (e.key === 'Enter') void addFee(); }} />
            </td>
            <td className="px-2 py-1.5 text-right">
              <button
                className={`p-1 rounded ${canAdd ? 'text-teal-600 hover:bg-teal-50' : 'text-gray-300'}`}
                disabled={!canAdd || adding}
                title="Add fee"
                onClick={() => void addFee()}
              >
                <Plus className="w-4 h-4" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
