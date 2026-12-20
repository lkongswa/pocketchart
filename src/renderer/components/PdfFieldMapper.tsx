import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle, ListChecks, X } from 'lucide-react';
import type { IntakeFormTemplate } from '../../shared/types';
import { CHART_FIELDS, humanizeFieldName, type PdfFieldMap } from '../../shared/intakeAutofill';

const GROUPS = ['Patient', 'Address', 'Insurance', 'Medical'] as const;

const cleanError = (err: any) => String(err?.message || err || 'Something went wrong').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/**
 * The fill-in boxes of an uploaded intake PDF, inside the form's panel on Intake Forms.
 * Shows whether boxes are filled from the chart and opens the screen to check the guesses.
 */
export default function PdfFieldMapper({ template, onChanged }: { template: IntakeFormTemplate; onChanged: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Forms uploaded before PocketChart could fill boxes haven't been looked at yet.
  useEffect(() => {
    if (template.pdf_fields == null) {
      window.api.intakeForms.scanPdfFields(template.id).then(() => onChanged()).catch((err) => setError(cleanError(err)));
    }
  }, [template.id, template.pdf_fields]); // eslint-disable-line react-hooks/exhaustive-deps

  const fields = template.pdf_fields || [];
  const textBoxes = fields.filter((f) => f.kind === 'text');
  const mapped = Object.values(template.pdf_field_map || {}).filter(Boolean).length;

  if (template.pdf_fields == null) {
    return error ? <p className="text-xs text-red-600">{error}</p> : <p className="text-xs text-[var(--color-text-secondary)]">Looking for fill-in boxes…</p>;
  }
  if (textBoxes.length === 0) {
    return (
      <p className="text-xs text-[var(--color-text-secondary)]" data-testid="pdf-fields-none">
        This PDF has no fill-in boxes, so for a client each page gets a small "Patient / DOB" line at the top.
      </p>
    );
  }

  return (
    <div className="rounded-lg border p-2.5 space-y-2" data-testid="pdf-fields-summary">
      {template.pdf_map_confirmed ? (
        <p className="text-xs text-[var(--color-text)] flex items-start gap-1.5">
          <CheckCircle size={14} className="text-teal-600 shrink-0 mt-px" />
          <span>{mapped} of {textBoxes.length} fill-in boxes are filled from the client's chart when you fax, email or print a packet. The rest stay blank for the patient.</span>
        </p>
      ) : (
        <p className="text-xs text-[var(--color-text)]">
          This PDF has {textBoxes.length} fill-in boxes. PocketChart can fill some of them from the client's chart.
          Check its guesses once; until then, nothing is filled in.
        </p>
      )}
      <button type="button" className="btn-secondary btn-sm gap-1.5" onClick={() => setOpen(true)} data-testid="pdf-fields-open">
        <ListChecks size={13} /> {template.pdf_map_confirmed ? 'Change which boxes are filled' : 'Check the fill-in boxes'}
      </button>
      {open && <MapperDialog template={template} onClose={() => setOpen(false)} onSaved={async () => { setOpen(false); await onChanged(); }} />}
    </div>
  );
}

function MapperDialog({ template, onClose, onSaved }: { template: IntakeFormTemplate; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const fields = template.pdf_fields || [];
  const [map, setMap] = useState<PdfFieldMap>(() => ({ ...(template.pdf_field_map || {}) }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const multiPage = useMemo(() => new Set(fields.map((f) => f.page)).size > 1, [fields]);
  const hints = useMemo(() => Object.fromEntries(CHART_FIELDS.map((f) => [f.key, f.hint])), []);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await window.api.intakeForms.saveFieldMap(template.id, map as Record<string, string>);
      await onSaved();
    } catch (err) {
      setError(cleanError(err));
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" data-testid="pdf-fields-dialog">
      <div className="absolute inset-0 bg-black/40" onClick={() => !saving && onClose()} />
      <div className="relative bg-white rounded-xl shadow-xl w-full max-w-2xl mx-4 max-h-[88vh] flex flex-col">
        <div className="card-head modal-head flex items-center justify-between px-6 py-4 border-b">
          <h2 className="text-lg font-semibold text-[var(--color-text)]">Fill-in boxes: {template.name}</h2>
          <button onClick={onClose} disabled={saving} className="p-2 hover:bg-gray-100 rounded-lg"><X size={18} /></button>
        </div>
        <div className="px-6 pt-4 pb-2 text-sm text-[var(--color-text-secondary)] space-y-1">
          <p>For each box, pick what PocketChart puts in it from the client's chart, or leave it blank for the patient. The guesses come from the box names, so check each one.</p>
          <p>Signatures and dates are never filled in.</p>
        </div>
        <div className="flex-1 overflow-y-auto px-6 pb-4">
          <table className="w-full text-sm" data-testid="pdf-fields-table">
            <thead>
              <tr className="text-left text-xs text-[var(--color-text-secondary)] border-b">
                <th className="py-2 pr-3 font-medium">Box in your PDF</th>
                {multiPage && <th className="py-2 pr-3 font-medium">Page</th>}
                <th className="py-2 font-medium">Fill with</th>
              </tr>
            </thead>
            <tbody>
              {fields.map((f) => {
                const value = map[f.name] || '';
                return (
                  <tr key={f.name} className="border-b last:border-0 align-top">
                    <td className="py-2 pr-3">
                      <div className="text-[var(--color-text)]">{humanizeFieldName(f.name) || f.name}</div>
                      {humanizeFieldName(f.name) !== f.name && <div className="text-[11px] text-[var(--color-text-secondary)]">{f.name}</div>}
                    </td>
                    {multiPage && <td className="py-2 pr-3 text-[var(--color-text-secondary)]">{f.page || '–'}</td>}
                    <td className="py-2">
                      {f.kind === 'text' ? (
                        <>
                          <select
                            className="input py-1 text-sm w-full"
                            value={value}
                            onChange={(e) => setMap((m) => ({ ...m, [f.name]: e.target.value as any }))}
                            aria-label={`Fill ${f.name} with`}
                            data-testid={`pdf-field-${f.name}`}
                          >
                            <option value="">Leave blank for the patient</option>
                            {GROUPS.map((g) => (
                              <optgroup key={g} label={g}>
                                {CHART_FIELDS.filter((c) => c.group === g).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                              </optgroup>
                            ))}
                          </select>
                          {value && hints[value] && <p className="text-[11px] text-[var(--color-text-secondary)] mt-1">{hints[value]}</p>}
                        </>
                      ) : (
                        <span className="text-xs text-[var(--color-text-secondary)]">Checkbox or signature box: left for the patient</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {error && <p className="px-6 pb-2 text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 px-6 py-4 border-t">
          <button className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="btn-primary" onClick={save} disabled={saving} data-testid="pdf-fields-save">{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}
