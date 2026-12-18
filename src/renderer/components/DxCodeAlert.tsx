import React, { useState } from 'react';
import { AlertTriangle, CheckCircle } from 'lucide-react';
import type { Client } from '../../shared/types';
import { lookupICD10 } from '../../shared/icd10Data';
import { dxProblems, replaceDx, type DxProblem } from '../../shared/dxCheck';
import { ICD10SearchEditor } from './fix-it-editors';

interface DxCodeAlertProps {
  client: Client;
  onUpdated: (client: Client) => void;
}

type DxSnapshot = Pick<Client, 'primary_dx_code' | 'primary_dx_description' | 'secondary_dx'>;

/** On the chart: a saved diagnosis code that needs replacing, with the current codes one click away. */
export default function DxCodeAlert({ client, onUpdated }: DxCodeAlertProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [changed, setChanged] = useState<{ clientId: number; text: string; before: DxSnapshot } | null>(null);

  const problems = client.status === 'discharged' ? [] : dxProblems(client);
  const done = changed?.clientId === client.id ? changed : null;
  if (problems.length === 0 && !done) return null;

  const save = async (fields: Partial<Client>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError(false);
    try {
      // clients:update replaces the whole record, so send the latest one with only the diagnosis changed.
      const latest = await window.api.clients.get(client.id);
      await window.api.clients.update(client.id, { ...latest, ...fields });
      onUpdated(await window.api.clients.get(client.id));
      return true;
    } catch (err) {
      console.error('Failed to update the diagnosis code:', err);
      setError(true);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const pick = async (problem: DxProblem, next: { code: string; description: string }) => {
    if (!next.code) return;
    const before: DxSnapshot = {
      primary_dx_code: client.primary_dx_code,
      primary_dx_description: client.primary_dx_description,
      secondary_dx: client.secondary_dx,
    };
    if (await save(replaceDx(client, problem.index, next) as Partial<Client>)) {
      const text = next.code === problem.code
        ? `${next.code} now reads "${next.description}".`
        : `Changed ${problem.code} to ${next.code}, ${next.description}.`;
      setChanged({ clientId: client.id, text, before });
    }
  };

  const undo = async () => {
    if (done && (await save(done.before as Partial<Client>))) setChanged(null);
  };

  return (
    <div className="space-y-2 mb-4" data-dx-alert>
      {done && (
        <div className="flex items-center gap-2 px-4 py-2 rounded-lg border border-green-200 bg-green-50 text-sm text-green-800">
          <CheckCircle className="w-4 h-4 shrink-0" />
          <span className="flex-1">{done.text}</span>
          <button type="button" className="text-xs font-medium hover:underline" onClick={undo} disabled={busy}>Undo</button>
          <button type="button" className="text-xs font-medium hover:underline" onClick={() => setChanged(null)}>Dismiss</button>
        </div>
      )}
      {problems.map((p) => (
        <div key={`${p.index}-${p.code}`} className="px-4 py-3 rounded-lg border border-amber-300 bg-amber-50">
          <div className="flex items-start gap-2 mb-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="font-semibold text-amber-900">
                {p.index < 0 ? 'Primary' : 'Secondary'} diagnosis {p.code}{p.description ? ` (${p.description})` : ''}{' '}
                {p.kind === 'outdated' ? 'needs a current code' : 'has the wrong description'}
              </p>
              <p className="text-xs text-amber-800 mt-0.5">
                {p.kind === 'outdated'
                  ? 'A claim with this code could be denied. Pick the one that fits:'
                  : `${p.code} really means "${lookupICD10(p.code)?.description}". Pick the one that fits:`}
              </p>
            </div>
          </div>
          <ICD10SearchEditor
            common={p.options.map((o) => ({ value: o.code, label: o.description }))}
            onChange={(next) => pick(p, next)}
          />
        </div>
      ))}
      {error && <p className="text-xs text-red-600">That could not be saved. Please try again.</p>}
    </div>
  );
}
