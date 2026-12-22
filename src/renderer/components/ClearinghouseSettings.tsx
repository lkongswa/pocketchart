import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle, ExternalLink, Loader2 } from 'lucide-react';
import type { ClearinghousePayer } from '../../shared/types';

type Status = Awaited<ReturnType<typeof window.api.clearinghouse.getStatus>>;
const says = (err: unknown) => String((err as Error)?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
// What each insurance asks of every Claim.MD customer, from Claim.MD's payer list.
// It says nothing about whether this practice has signed up yet.
const NEEDS: Record<string, string> = { yes: 'No sign-up needed', enrollment: 'Sign up in Claim.MD', no: 'Not offered' };
const CLAIMMD_LOGIN = 'https://www.claim.md/login';

/** Settings > Electronic Claims: connects the practice's own Claim.MD account. */
export default function ClearinghouseSettings({ onStatus, onToast }: { onStatus: (status: Status) => void; onToast: (message: string) => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [accountNumber, setAccountNumber] = useState('');
  const [accountKey, setAccountKey] = useState('');
  const [testAccount, setTestAccount] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [name, setName] = useState('');
  const [payers, setPayers] = useState<ClearinghousePayer[] | null>(null);

  const load = async () => {
    const s = await window.api.clearinghouse.getStatus();
    setStatus(s);
    onStatus(s);
  };
  useEffect(() => { load().catch((err) => setProblem(says(err))); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const attempt = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try { await work(); } catch (err) { setProblem(says(err)); } finally { setBusy(false); }
  };
  const connect = (e: React.FormEvent) => {
    e.preventDefault();
    attempt(async () => {
      const r = await window.api.clearinghouse.connect('claimmd', { accountNumber: accountNumber.trim(), accountKey: accountKey.trim(), testAccount: testAccount ? 'yes' : 'no' });
      if (!r.success) { setProblem(r.message); return; }
      setAccountKey('');
      await load();
      onToast(r.message);
    });
  };
  const find = (e: React.FormEvent) => {
    e.preventDefault();
    attempt(async () => setPayers(await window.api.clearinghouse.findPayers(name)));
  };

  if (!status) return <p className="text-sm text-[var(--color-text-secondary)]">{problem || 'Loading...'}</p>;
  const alert = problem && <p className="flex items-start gap-2 text-sm text-red-700" role="alert"><AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />{problem}</p>;

  if (!status.connected) {
    return (
      <form className="space-y-4" onSubmit={connect} data-testid="clearinghouse-connect">
        <p className="text-sm rounded-lg border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2" data-testid="clearinghouse-testing">
          <strong>Electronic claims are still being tested.</strong> Use Paper for real claims.
        </p>
        <p className="text-sm text-[var(--color-text-secondary)]">
          Claim.MD passes your claims to the insurance. The account is yours, and claims go straight from this computer to them. Sign their privacy agreement (BAA) before you send a real patient’s claim.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor="claimmd-number">Claim.MD Account Number</label>
            <input id="claimmd-number" className="input" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} autoComplete="off" />
          </div>
          <div>
            <label className="label" htmlFor="claimmd-key">Account Key</label>
            <input id="claimmd-key" type="password" className="input" value={accountKey} onChange={(e) => setAccountKey(e.target.value)} autoComplete="off" />
            <p className="text-xs text-[var(--color-text-tertiary)] mt-1">In Claim.MD: Settings, then Account Settings, then API Key.</p>
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={testAccount} onChange={(e) => setTestAccount(e.target.checked)} />
          This is a test account
        </label>
        {testAccount && <p className="text-sm text-amber-700">Only send made-up patients to a test account. Claims sent there never reach an insurance.</p>}
        {alert}
        <button type="submit" className="btn-primary text-sm gap-1.5" disabled={busy || !accountNumber.trim() || !accountKey.trim()}>
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}{busy ? 'Connecting...' : 'Connect'}
        </button>
      </form>
    );
  }

  return (
    <div className="space-y-4" data-testid="clearinghouse-connected">
      <p className="text-sm rounded-lg border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2" data-testid="clearinghouse-testing">
        <strong>Electronic claims are still being tested.</strong> Use Paper for real claims.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <CheckCircle className="w-4 h-4 text-green-600" />
          Connected to Claim.MD{status.testAccount ? ' test' : ''} account {status.accountNumber}
        </p>
        <button type="button" className="btn-ghost text-sm" disabled={busy} onClick={() => attempt(async () => { await window.api.clearinghouse.disconnect(); setPayers(null); await load(); onToast('Claim.MD disconnected.'); })}>Disconnect</button>
      </div>
      {status.testAccount
        ? <p className="text-sm text-amber-700">This is a test account. Only send made-up patients. Nothing reaches an insurance.</p>
        : <p className="text-sm text-[var(--color-text-secondary)]">A new Claim.MD account holds each claim until you approve it on their Manage Claims page.</p>}
      <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-3 space-y-2" data-testid="clearinghouse-finish-setup">
        <p className="text-sm font-semibold">Finish your setup in Claim.MD</p>
        <p className="text-sm text-[var(--color-text-secondary)]">
          PocketChart only sends the claims. Choosing which insurances you bill happens in your Claim.MD account, and many insurances want you to sign up with them first. In Claim.MD, open <strong>Prov. Enrollment</strong>, click your practice, search for the insurance and follow its steps. Medicare is signed up through your Medicare office’s website. Claim.MD shows you how.
        </p>
        <button type="button" className="btn-secondary text-sm gap-1.5" onClick={() => window.api.shell.openExternal(CLAIMMD_LOGIN)}>
          <ExternalLink className="w-4 h-4" />Open Claim.MD
        </button>
      </div>
      <form onSubmit={find}>
        <label className="label" htmlFor="payer-name">Look up a Payer ID for a patient’s chart</label>
        <div className="flex gap-2">
          <input id="payer-name" className="input" placeholder="Insurance name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          <button type="submit" className="btn-secondary text-sm" disabled={busy || name.trim().length < 2}>Find</button>
        </div>
        <p className="text-xs text-[var(--color-text-tertiary)] mt-1">Type the ID into the Payer ID box in the patient’s chart.</p>
      </form>
      {alert}
      {payers && (payers.length === 0 ? <p className="text-sm">No insurance by that name.</p> : (
        <div className="space-y-1.5">
        <p className="text-xs text-[var(--color-text-tertiary)]">What each insurance asks of every Claim.MD customer. Whether you’ve signed up shows in Claim.MD, under Prov. Enrollment.</p>
        <div className="overflow-auto max-h-72">
          <table className="w-full text-sm text-left">
            <thead><tr><th className="py-1.5 pr-3">Insurance</th><th className="py-1.5 pr-3">Payer ID</th><th className="py-1.5 pr-3">For claims</th><th className="py-1.5">For payment reports</th></tr></thead>
            <tbody>
              {payers.map((p, i) => (
                <tr key={`${p.payerId}-${i}`} className="border-t border-[var(--color-border)]">
                  <td className="py-1.5 pr-3">{p.payerName}{p.state && ` (${p.state})`}</td>
                  <td className="py-1.5 pr-3 font-semibold">{p.payerId}</td>
                  <td className="py-1.5 pr-3">{NEEDS[p.claims] || p.claims}</td>
                  <td className="py-1.5">{NEEDS[p.payments] || p.payments}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </div>
      ))}
    </div>
  );
}
