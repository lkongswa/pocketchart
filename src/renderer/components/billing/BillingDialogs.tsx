/** The small windows behind the buttons on the Billing screens. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FIX_FIELD_LABEL, explainDenial } from '../../../shared/denialCodes';
import type { ClaimAnswer, ClaimMethod } from '../../../shared/billingOverview';
import type { CMS1500ReadinessCheck, Client, PaymentMethod } from '../../../shared/types';
import { openPdf } from '../pdf/openPdf';
import { errorText, money, plural, shortDay, when, type BillingRow } from './billingView';
import { CodeBadges, CodeMeaning, SentBack } from './DenialCodeText';

// ── Shared pieces ──

/** Opens a note, chart or setting. A note comes back to this Billing screen when it is done. */
function useOpenFromBilling(): (to: string) => void {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  return (to) => navigate(to, { state: { returnTo: `${pathname}${search}` } });
}

function Dialog({ title, onClose, children, footer, onSubmit, onEdit }: {
  title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode; onSubmit?: () => void; onEdit?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} className="bv-dialog" aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <form onChange={onEdit} onSubmit={(e) => { e.preventDefault(); onSubmit?.(); }}>
        <h2>{title}</h2>
        <div className="body">{children}</div>
        <div className="foot">{footer}</div>
      </form>
    </dialog>
  );
}

const Cancel = ({ onClose, label = 'Cancel' }: { onClose: () => void; label?: string }) => (
  <button type="button" className="bv-btn" onClick={onClose}>{label}</button>
);
const Problem = ({ text }: { text: string | null }) => (text ? <p className="bv-err" role="alert">{text}</p> : null);
const MethodSelect = ({ value, onChange, label }: { value: ClaimMethod; onChange: (m: ClaimMethod) => void; label: string }) => (
  <select value={value} onChange={(e) => onChange(e.target.value as ClaimMethod)} aria-label={label}>
    <option value="edi">Electronic (EDI)</option>
    <option value="paper">Paper (CMS-1500)</option>
  </select>
);

/** Digits only, so $1,204.50 and 1204.50 both work. NaN when it isn't an amount. */
const parseAmount = (text: string): number => {
  const t = text.replace(/[$,\s]/g, '');
  return /^\d*\.?\d{0,2}$/.test(t) && t !== '' && t !== '.' ? Number(t) : NaN;
};

// ── Sending claims ──

interface Outgoing { id: number; method: ClaimMethod; who: string }

/** Sends claims each in their own way. Whatever can't be sent stays in Ready to send, with the reason. */
async function sendClaims(list: Outgoing[], connected: boolean): Promise<{ sent: number; left: string[] }> {
  let sent = 0;
  const left: string[] = [];
  const edi = list.filter((c) => c.method === 'edi');
  const paper = list.filter((c) => c.method === 'paper');
  if (edi.length > 0 && connected) {
    for (const c of edi) {
      try {
        const r = await window.api.claims.submitElectronic(c.id);
        if (r.success) sent += 1; else left.push(`${c.who}: ${r.message || 'the clearinghouse didn’t take it.'}`);
      } catch (err) { left.push(`${c.who}: ${errorText(err)}`); }
    }
  } else if (edi.length > 0) {
    try {
      const saved = await window.api.claims.saveFiles(edi.map((c) => c.id));
      if (saved.length > 0) await window.api.claims.markSent(saved, 'edi');
      else left.push('The claim file wasn’t saved.');
      sent += saved.length;
    } catch (err) { left.push(errorText(err)); }
  }
  if (paper.length > 0) {
    try {
      const pdf = await window.api.claims.printForms(paper.map((c) => c.id));
      await window.api.claims.markSent(paper.map((c) => c.id), 'paper');
      sent += paper.length;
      openPdf({ base64: pdf.base64Pdf, name: pdf.filename });
    } catch (err) { left.push(errorText(err)); }
  }
  return { sent, left };
}

function sendLabel(methods: ClaimMethod[], connected: boolean): string {
  const edi = methods.filter((m) => m === 'edi').length;
  const paper = methods.length - edi;
  if (methods.length === 1) return paper ? 'Print CMS-1500' : connected ? 'Submit Electronically' : 'Save Claim File';
  if (!edi) return `Print ${paper} CMS-1500s`;
  const first = connected ? `Submit ${edi}` : `Save ${plural(edi, 'Claim File')}`;
  return paper ? `${first}, Print ${paper}` : connected ? `${first} Electronically` : first;
}

function SendHints({ methods, connected, test }: { methods: ClaimMethod[]; connected: boolean; test: boolean }) {
  return (
    <div className="bv-sub" style={{ paddingTop: 8 }}>
      {methods.includes('paper') && <p>Paper: the form opens so you can print and mail it. It moves to Sent.</p>}
      {methods.includes('edi') && connected && test && <p>Electronic: goes to your Claim.MD <strong>test account. Only send made-up patients.</strong> Nothing reaches an insurance.</p>}
      {methods.includes('edi') && connected && !test && <p>Electronic: goes to Claim.MD. <strong>Electronic claims are still being tested. Use Paper for real claims.</strong></p>}
      {methods.includes('edi') && !connected && (
        <p>Electronic: no clearinghouse is connected, so this saves an 837 claim file for you to upload. It moves to Sent once the file is saved. <strong>These files are still being tested. Use Paper for real claims.</strong></p>
      )}
    </div>
  );
}

const sentMessage = (sent: number, left: string[]) => {
  const ok = sent > 0 ? `${plural(sent, 'claim')} sent. Now under Sent.` : '';
  return left.length > 0 ? `${ok} ${left.join(' ')} Still under Ready to send.`.trim() : ok;
};

/** Make claims, send them now or later. With rows that are already claims, it only sends. */
export function ClaimDialog({ rows, lastMethod, connected, test, onClose, onDone }: {
  rows: BillingRow[]; lastMethod: Record<string, ClaimMethod>; connected: boolean; test: boolean; onClose: () => void; onDone: (message: string, bad?: boolean) => void;
}) {
  const saved = rows[0].first.stage === 'send';
  const [methods, setMethods] = useState<ClaimMethod[]>(() => rows.map((r) => (
    r.first.method || lastMethod[r.first.org.trim().toLowerCase()] || (connected ? 'edi' : 'paper')
  )));
  const [busy, setBusy] = useState(false);

  const go = async (send: boolean) => {
    setBusy(true);
    const made: Outgoing[] = [];
    const failed: string[] = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i].first;
      try {
        const id = saved ? r.claim_id!
          : (await window.api.claims.createFromNotes(r.client_id!, rows[i].items.map((x) => x.note_id!), methods[i])).id;
        made.push({ id, method: methods[i], who: r.who });
      } catch (err) { failed.push(`${r.who}: ${errorText(err)}`); }
    }
    if (!send) {
      onDone([made.length > 0 ? `${plural(made.length, 'claim')} saved under Ready to send.` : '', ...failed].filter(Boolean).join(' '), failed.length > 0);
      return;
    }
    const { sent, left } = made.length > 0 ? await sendClaims(made, connected) : { sent: 0, left: [] };
    onDone([sentMessage(sent, left), ...failed].filter(Boolean).join(' '), left.length + failed.length > 0);
  };

  const title = saved ? (rows.length > 1 ? `Send ${rows.length} Claims` : 'Send Claim') : rows.length > 1 ? `Create ${rows.length} Claims` : 'Create Claim';
  return (
    <Dialog
      title={title} onClose={onClose} onSubmit={() => go(true)}
      footer={<>
        <Cancel onClose={onClose} />
        {!saved && <button type="button" className="bv-btn" disabled={busy} onClick={() => go(false)}>Save for Later</button>}
        <button type="submit" className="bv-btn pri" disabled={busy}>{sendLabel(methods, connected)}</button>
      </>}
    >
      {rows.map((r, i) => (
        <div className="bv-cl" key={r.id}>
          <div>
            <strong>{r.first.who}</strong>
            <div className="bv-sub">{r.first.org || 'No insurance on file'} · {r.items.length === 1 ? shortDay(r.first.date) : plural(r.items.length, 'visit')} · {money(r.amount)}</div>
            {r.items.filter((x) => x.earlyForm).slice(0, 1).map((x) => (
              <div className="bv-sub bv-late" key={x.key} data-early-form>
                A claim form was already made {when(x.earlyForm!, new Date().toLocaleDateString('en-CA'))}, before the note was signed. If you mailed it, click Cancel, then Already Sent on the Insurance tab.
              </div>
            ))}
          </div>
          <MethodSelect value={methods[i]} label={`How to send ${r.first.who}’s claim`} onChange={(m) => setMethods(methods.map((x, j) => (j === i ? m : x)))} />
        </div>
      ))}
      {!saved && <div className="bv-sub" style={{ paddingTop: 8 }}>Starts on what you used last time for that insurance.</div>}
      <SendHints methods={methods} connected={connected} test={test} />
    </Dialog>
  );
}

// ── Denied claims ──

export function FixDenialDialog({ row, connected, test, onClose, onDone }: {
  row: BillingRow; connected: boolean; test: boolean; onClose: () => void; onDone: (message: string, bad?: boolean) => void;
}) {
  const navigate = useOpenFromBilling();
  const i = row.first;
  const field = explainDenial(i.codes)?.main?.info?.field;
  // The visit and the diagnosis are fixed where they live: both are part of the chart.
  const typed = field && field !== 'visit' && field !== 'primary_dx_code' ? field : null;
  const [value, setValue] = useState('');
  const [onFile, setOnFile] = useState('');
  const [method, setMethod] = useState<ClaimMethod>(i.method || (connected ? 'edi' : 'paper'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!typed || !i.client_id) return;
    window.api.clients.get(i.client_id).then((c: any) => { setValue(c?.[typed] || ''); setOnFile(c?.[typed] || ''); }).catch(() => { /* starts empty */ });
  }, [typed, i.client_id]);

  const go = async () => {
    if (typed && !value.trim()) { setError(`Type the ${FIX_FIELD_LABEL[typed].toLowerCase()}.`); return; }
    setBusy(true);
    setError(null);
    try {
      await window.api.claims.fixDenied(i.claim_id!, typed ? { field: typed, value } : {});
    } catch (err) { setError(errorText(err)); setBusy(false); return; }
    const { sent, left } = await sendClaims([{ id: i.claim_id!, method, who: i.who }], connected);
    onDone(sent ? 'Fixed and resent. Now under Sent.' : sentMessage(0, left), !sent);
  };

  return (
    <Dialog
      title={`${i.who}: Denied Claim`} onClose={onClose} onSubmit={go} onEdit={() => setError(null)}
      footer={<>
        <Cancel onClose={onClose} />
        <button type="submit" className="bv-btn pri" disabled={busy}>
          {method === 'paper' ? 'Resend on Paper' : connected ? 'Resend Electronically' : 'Save Claim File'}
        </button>
      </>}
    >
      <CodeBadges text={i.codes} />
      <CodeMeaning text={i.codes} />
      {i.reason && <><SentBack reason={i.reason} /><p style={{ marginTop: 10 }}><button type="button" className="bv-lnk" onClick={() => navigate(`/clients/${i.client_id}`)}>Open the chart</button> to fix it, then come back here to resend.</p></>}
      {typed && (
        <>
          <label className="f">{FIX_FIELD_LABEL[typed]}<input value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" autoFocus /></label>
          <p className="bv-sub">{onFile ? 'This is what the chart has now. Saving updates the chart too.' : 'Nothing is on file. Saving adds it to the chart.'}</p>
        </>
      )}
      {field === 'visit' && i.note_id && (
        <p style={{ marginTop: 10 }}><button type="button" className="bv-lnk" onClick={() => navigate(`/clients/${i.client_id}/note/${i.note_id}`)}>Open the visit</button> to change it, then come back here to resend.</p>
      )}
      {field === 'primary_dx_code' && (
        <p style={{ marginTop: 10 }}><button type="button" className="bv-lnk" onClick={() => navigate(`/clients/${i.client_id}`)}>Open the chart</button> to change the diagnosis, then come back here to resend.</p>
      )}
      <label className="f">How to resend it<MethodSelect value={method} onChange={setMethod} label="How to resend it" /></label>
      <SendHints methods={[method]} connected={connected} test={test} />
      <Problem text={error} />
    </Dialog>
  );
}

export function LookUpCodeDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  return (
    <Dialog title="Look Up a Code" onClose={onClose} footer={<Cancel onClose={onClose} label="Close" />}>
      <label className="f">Code from the insurance<input value={text} onChange={(e) => setText(e.target.value)} placeholder="CO-197" autoComplete="off" autoFocus /></label>
      {text.trim() && <div className="bv-box"><CodeBadges text={text} /><CodeMeaning text={text} /></div>}
    </Dialog>
  );
}

// ── What the insurance said ──

type AnswerChoice = 'ready' | 'processing' | 'pending' | 'paid' | 'denied' | 'sent';

export function ClaimStatusDialog({ row, patientOwes, onClose, onDone }: {
  row: BillingRow; patientOwes?: boolean; onClose: () => void; onDone: (message: string, bad?: boolean) => void;
}) {
  const i = row.first;
  const start: AnswerChoice | null = patientOwes || i.stage === 'paid' ? 'paid' : i.stage === 'deny' ? 'denied'
    : i.claimStatus === 'Processing' ? 'processing' : i.claimStatus === 'Pending' ? 'pending' : null;
  const [choice, setChoice] = useState<AnswerChoice | null>(start);
  const [paid, setPaid] = useState(patientOwes ? '0' : '');
  const [owes, setOwes] = useState(patientOwes ? String(row.amount) : '');
  const [codes, setCodes] = useState(i.stage === 'deny' ? i.codes || '' : '');
  const [claimTotal, setClaimTotal] = useState(row.amount);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A paid claim's row shows what was paid, so the full charge and the old answers come from the claim.
  useEffect(() => {
    if (i.stage !== 'paid' || !i.claim_id) return;
    window.api.claims.get(i.claim_id).then((c) => {
      setClaimTotal(c.total_charge);
      setPaid(String(c.paid_amount || 0));
      setOwes(String(c.patient_responsibility || 0));
    }).catch(() => { /* typed again below */ });
  }, [i.stage, i.claim_id]);

  const got = parseAmount(paid);
  const share = owes.trim() === '' ? 0 : parseAmount(owes);
  const rest = Math.round((claimTotal - got - share) * 100) / 100;

  const save = async () => {
    if (!choice) { setError('Pick what they said.'); return; }
    if (choice === 'paid' && (Number.isNaN(got) || Number.isNaN(share))) { setError('Type the amount, like 76.00.'); return; }
    if (choice === 'paid' && rest < 0) { setError(`That adds up to more than the claim (${money(claimTotal)}).`); return; }
    setBusy(true);
    setError(null);
    const answer: ClaimAnswer = { status: choice };
    if (choice === 'paid') { answer.paidAmount = got; answer.patientAmount = share; }
    if (choice === 'denied') answer.codes = codes;
    try {
      const id = i.untracked ? (await window.api.claims.trackForm(row.items.map((x) => x.note_id!))).id : i.claim_id!;
      await window.api.claims.answer(id, answer);
      onDone(choice === 'paid'
        ? share > 0 ? `Payment recorded. ${i.who}’s ${money(share)} share is in Private Pay.` : 'Payment recorded.'
        : choice === 'denied' ? 'Now under Denied, with how to fix it.'
          : choice === 'ready' ? 'Moved back to Ready to send.' : 'Status saved.');
    } catch (err) { setError(errorText(err)); setBusy(false); }
  };

  const options: Array<[AnswerChoice, string]> = [
    ['processing', 'Still processing'],
    ['pending', 'Pending, they need more time or information'],
    ['paid', 'Paid'],
    ['denied', 'Denied'],
    ...(i.stage === 'wait' ? [['ready', 'I haven’t sent it yet'] as [AnswerChoice, string]] : []),
  ];
  return (
    <Dialog
      title={`What did ${i.org || 'the insurance'} say?`} onClose={onClose} onSubmit={save} onEdit={() => setError(null)}
      footer={<><Cancel onClose={onClose} /><button type="submit" className="bv-btn pri" disabled={busy}>Save</button></>}
    >
      <div className="bv-sub">{i.who} · {plural(row.items.length, 'visit')} · {money(claimTotal)} billed</div>
      {options.map(([v, label]) => (
        <label className="opt" key={v}><input type="radio" name="answer" checked={choice === v} onChange={() => setChoice(v)} />{label}</label>
      ))}
      {choice === 'paid' && (
        <>
          <div className="bv-two">
            <label className="f">How much did they pay?<input inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} placeholder="0.00" autoFocus /></label>
            <label className="f">How much does the patient owe?<input inputMode="decimal" value={owes} onChange={(e) => setOwes(e.target.value)} placeholder="0.00" /></label>
          </div>
          <p className="bv-sub">
            {!Number.isNaN(got) && !Number.isNaN(share) && rest > 0 ? `The other ${money(rest)} is written off. ` : ''}
            Both amounts are on the letter from the insurance.{share > 0 ? ' The patient’s part goes to Private Pay to invoice.' : ''}
          </p>
        </>
      )}
      {choice === 'denied' && (
        <>
          <label className="f">Code from the insurance<input value={codes} onChange={(e) => setCodes(e.target.value)} placeholder="CO-197" autoComplete="off" autoFocus /></label>
          {codes.trim() && <div className="bv-box"><CodeMeaning text={codes} /></div>}
        </>
      )}
      <Problem text={error} />
    </Dialog>
  );
}

// ── Payments ──

const METHODS: Array<[PaymentMethod, string]> = [['check', 'Check'], ['cash', 'Cash'], ['card', 'Card'], ['other', 'Other']];

export function RecordPaymentDialog({ row, today, onClose, onDone }: {
  row: BillingRow; today: string; onClose: () => void; onDone: (message: string, bad?: boolean) => void;
}) {
  const i = row.first;
  const [amount, setAmount] = useState(row.amount.toFixed(2));
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState<PaymentMethod>('check');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const n = parseAmount(amount);
    if (Number.isNaN(n) || n <= 0) { setError('Type the amount, like 150.00.'); return; }
    if (n > row.amount + 0.004) { setError(`Only ${money(row.amount)} is left on this invoice.`); return; }
    if (!date) { setError('Pick the date it arrived.'); return; }
    setBusy(true);
    try {
      await window.api.payments.create({
        client_id: i.client_id as any, invoice_id: i.invoice_id!, payment_date: date, amount: n, payment_method: method, reference_number: reference.trim(), notes: '',
      });
      onDone(n < row.amount - 0.004 ? `Payment recorded. ${money(row.amount - n)} is still owed.` : 'Payment recorded.');
    } catch (err) { setError(errorText(err)); setBusy(false); }
  };
  return (
    <Dialog
      title="Record Payment" onClose={onClose} onSubmit={save} onEdit={() => setError(null)}
      footer={<><Cancel onClose={onClose} /><button type="submit" className="bv-btn pri" disabled={busy}>Save Payment</button></>}
    >
      <div className="bv-sub">{i.who || i.org} · Invoice {i.invoice_number} · {money(row.amount)} owed</div>
      <div className="bv-two">
        <label className="f">Amount<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></label>
        <label className="f">Date<input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="f">Paid by<select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="f">Check or reference number<input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Optional" /></label>
      </div>
      <Problem text={error} />
    </Dialog>
  );
}

// ── Problems that would get a claim sent back ──

const EDITABLE: Record<string, string> = {
  insurance_member_id: 'Member ID',
  referring_physician: 'Referring doctor’s name',
  referring_npi: 'Referring doctor’s NPI',
};

export function FixClaimDialog({ row, problems, onClose, onDone, onAnyway }: {
  row: BillingRow; problems: CMS1500ReadinessCheck[]; onClose: () => void; onDone: (message: string, bad?: boolean) => void; onAnyway: () => void;
}) {
  const navigate = useOpenFromBilling();
  const i = row.first;
  const typed = useMemo(() => problems.filter((p) => EDITABLE[p.field]), [problems]);
  const others = problems.filter((p) => !EDITABLE[p.field]);
  const [client, setClient] = useState<Client | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [anyway, setAnyway] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    window.api.clients.get(i.client_id!).then((c) => {
      setClient(c);
      setValues(Object.fromEntries(typed.map((p) => [p.field, String((c as any)[p.field] || '')])));
    }).catch((err) => setError(errorText(err)));
  }, [i.client_id, typed]);

  const where = (field: string): [string, string] => {
    const visit = field.match(/^visit_(\d+)_/);
    if (visit) return ['Open Visit', `/clients/${i.client_id}/note/${visit[1]}`];
    if (field.startsWith('practice_')) return ['Open Settings', '/settings?section=practice-info'];
    if (field === 'signer') return ['Open Settings', '/settings?section=signature'];
    return ['Open Chart', `/clients/${i.client_id}`];
  };
  const save = async () => {
    const changes = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
    if (Object.keys(changes).length === 0) { setError('Type what’s missing first.'); return; }
    if (changes.referring_npi && !/^\d{10}$/.test(changes.referring_npi)) { setError('An NPI is 10 digits.'); return; }
    if (!client) return;
    setBusy(true);
    try {
      await window.api.clients.update(client.id, { ...client, ...changes });
      const left = problems.length - Object.keys(changes).length;
      onDone(left > 0 ? `Saved. ${plural(left, 'thing')} left to fix.` : 'Fixed. Ready for a claim.');
    } catch (err) { setError(errorText(err)); setBusy(false); }
  };

  return (
    <Dialog
      title={`${i.who}: Fix Before Sending`} onClose={onClose} onSubmit={typed.length > 0 ? save : undefined} onEdit={() => setError(null)}
      footer={<>
        <Cancel onClose={onClose} label={typed.length > 0 ? 'Cancel' : 'Close'} />
        {anyway && <button type="button" className="bv-btn" onClick={onAnyway}>Create Claim Anyway</button>}
        {typed.length > 0 && <button type="submit" className="bv-btn pri" disabled={busy || !client}>Save</button>}
      </>}
    >
      <p>{problems.length === 1 ? 'This is' : 'These are'} likely to get the claim sent back.</p>
      {typed.map((p) => (
        <label className="f" key={p.field}>{EDITABLE[p.field]}
          <input value={values[p.field] ?? ''} onChange={(e) => setValues({ ...values, [p.field]: e.target.value })} autoComplete="off" />
          {p.message && <span className="bv-sub" style={{ fontWeight: 400 }}>{p.message}</span>}
        </label>
      ))}
      {others.map((p) => {
        const [label, to] = where(p.field);
        return (
          <div className="bv-cl" key={p.field}>
            <div><strong>{p.label.replace(/\d{4}-\d{2}-\d{2}/g, shortDay)}</strong>{p.message && <div className="bv-sub">{p.message}</div>}</div>
            <button type="button" className="bv-btn sm" onClick={() => navigate(to)}>{label}</button>
          </div>
        );
      })}
      <label className="bv-anyway"><input type="checkbox" checked={anyway} onChange={(e) => setAnyway(e.target.checked)} /> I’ve checked this and want to make the claim anyway.</label>
      <Problem text={error} />
    </Dialog>
  );
}
