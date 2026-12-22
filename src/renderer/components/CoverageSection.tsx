import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ShieldCheck, Check, AlertTriangle, XCircle, HelpCircle, ChevronRight, X, Phone } from 'lucide-react';
import type { Authorization, Client, CommunicationLogEntry, EligibilityCheck } from '@shared/types';
import { KX_THRESHOLD, type CoverageEpisode, type CoverageSummary } from '@shared/coverage';
import StoryBar, { type StatTone } from './StoryBar';

/** Sent on window when a check, call or authorization is saved, so the chart header can update. */
export const COVERAGE_CHANGED = 'pc:coverage-changed';
const announce = () => window.dispatchEvent(new Event(COVERAGE_CHANGED));

const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const day = (iso: string) => {
  if (!iso) return '';
  const d = new Date(/T/.test(iso) ? iso : `${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};
const when = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const today = new Date();
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === today.toDateString() ? `today at ${time}` : `${day(iso)} at ${time}`;
};
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function readSummary(check: EligibilityCheck | null): CoverageSummary | null {
  if (!check?.summary) return null;
  try { return JSON.parse(check.summary) as CoverageSummary; } catch { return null; }
}

/** The prior authorization in effect today (or the next one to start). */
export function currentAuth(auths: Authorization[]): Authorization | null {
  const today = todayIso();
  return auths
    .filter((a) => a.status === 'active' && !a.deleted_at && (!a.end_date || a.end_date >= today))
    .sort((a, b) => (a.start_date || '').localeCompare(b.start_date || ''))[0] || null;
}

function threshold(check: EligibilityCheck, s: CoverageSummary) {
  if (s.planKind !== 'original' || s.therapyUsed == null) return null;
  const year = Number((check.service_date || check.check_date || '').slice(0, 4)) || new Date().getFullYear();
  return { year, max: KX_THRESHOLD[year] ?? null, used: s.therapyUsed };
}

/** The one-line status for the chart header and the Coverage bar. */
export function coverageChip(check: EligibilityCheck | null, auths: Authorization[]): { label: string; tone: StatTone } | null {
  const s = readSummary(check);
  if (!check || !s) return null;
  if (s.status === 'refused') return { label: 'Couldn’t check coverage', tone: 'red' };
  if (s.status === 'inactive') return { label: 'Coverage not active', tone: 'red' };
  if (s.status === 'unknown') return { label: 'Coverage unclear', tone: 'amber' };
  if (s.planKind === 'advantage_elsewhere') return { label: 'Bill the Advantage plan', tone: 'orange' };
  if (s.hospice || s.homeHealth) return { label: s.hospice ? 'Hospice on file' : 'Home health on file', tone: 'orange' };
  const t = threshold(check, s);
  if (t?.max != null && t.used >= t.max) return { label: 'Coverage active, needs KX', tone: 'amber' };
  if (s.mentionsAuth && !currentAuth(auths)) return { label: 'Needs prior auth', tone: 'orange' };
  return { label: 'Coverage active', tone: 'green' };
}

interface Props {
  client: Client;
  /** Opens the chart's Edit form, to change the insurance. */
  onEditInsurance: () => void;
}

export default function CoverageSection({ client, onEditInsurance }: Props) {
  const first = client.first_name || 'the patient';
  const [connected, setConnected] = useState<boolean | null>(null);
  const [checks, setChecks] = useState<EligibilityCheck[]>([]);
  const [auths, setAuths] = useState<Authorization[]>([]);
  const [calls, setCalls] = useState<CommunicationLogEntry[]>([]);
  const [shownId, setShownId] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [showLog, setShowLog] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [callOpen, setCallOpen] = useState(false);

  const load = useCallback(async () => {
    const [status, list, authList, log] = await Promise.all([
      window.api.clearinghouse.getStatus().catch(() => ({ connected: false })),
      window.api.eligibilityChecks.listByClient(client.id).catch(() => []),
      window.api.authorizations.listByClient(client.id).catch(() => []),
      window.api.communicationLog.list(client.id).catch(() => []),
    ]);
    setConnected(!!status.connected);
    setChecks(list);
    setAuths(authList);
    setCalls((log as CommunicationLogEntry[]).filter((e) => e.about === 'insurance'));
  }, [client.id]);
  useEffect(() => { load(); }, [load]);

  const run = async () => {
    setRunning(true);
    setError('');
    try {
      await window.api.eligibilityChecks.run(client.id);
      setShownId(null);
      await load();
      announce();
    } catch (err: any) {
      setError(String(err?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally {
      setRunning(false);
    }
  };

  const latest = checks[0] || null;
  const check = (shownId != null && checks.find((c) => c.id === shownId)) || latest;
  const s = readSummary(check);
  const auth = currentAuth(auths);
  const chip = coverageChip(latest, auths);
  const needsAuth = !!s && s.status === 'active' && s.planKind !== 'original' && s.mentionsAuth && !auth;

  const actions = (
    <div className="flex items-center gap-2">
      {auth ? (
        <button type="button" className="text-[11px] font-semibold px-2 py-0.5 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100" onClick={() => setAuthOpen(true)} data-testid="coverage-auth-pill">
          Auth: {auth.units_approved ? `${auth.units_approved} visits` : auth.auth_number}{auth.end_date ? ` to ${day(auth.end_date).replace(/, \d{4}$/, '')}` : ''}
        </button>
      ) : needsAuth ? (
        <button type="button" className="text-[11px] font-semibold px-2 py-0.5 rounded-full border border-orange-300 bg-orange-50 text-orange-700 hover:bg-orange-100" onClick={() => setAuthOpen(true)} data-testid="coverage-auth-pill">
          Needs prior auth
        </button>
      ) : null}
      {connected && latest && (
        <button className="head-link" onClick={run} disabled={running} data-testid="coverage-check-again">{running ? 'Checking…' : 'Check again'}</button>
      )}
    </div>
  );

  return (
    <StoryBar
      icon={<ShieldCheck size={16} />}
      title="Coverage"
      stats={chip ? [{ label: chip.label.replace(/^Coverage active, /, 'Active, ').replace(/^Coverage active$/, 'Active'), tone: chip.tone }] : latest ? [] : [{ label: 'Not checked' }]}
      action={actions}
      defaultExpanded
    >
      <div className="p-4 space-y-3" data-testid="coverage-section">
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        {connected === false && (
          <p className="text-sm text-[var(--color-text-secondary)]">
            Check {first}’s insurance from here once Claim.MD is connected, in Settings &gt; Electronic Claims.
          </p>
        )}
        {connected && !latest && (
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <p className="text-sm text-[var(--color-text)]">
              Ask {client.insurance_payer || 'the insurance'} whether {first} is covered today, and what it pays.
              <span className="block text-xs text-[var(--color-text-secondary)] mt-0.5">Claim.MD may charge a small fee for each check.</span>
            </p>
            <button className="btn-primary btn-sm" onClick={run} disabled={running} data-testid="coverage-check">{running ? 'Checking…' : 'Check Coverage'}</button>
          </div>
        )}
        {check && s && (
          <Result
            check={check} s={s} first={first} payer={client.insurance_payer || 'the insurance'} auth={auth} needsAuth={needsAuth}
            onAuth={() => setAuthOpen(true)} onEditInsurance={onEditInsurance} onCheck={run} running={running}
          />
        )}
        {check && !s && <p className="text-sm text-[var(--color-text-secondary)]">This check was saved before PocketChart could read coverage answers.</p>}

        {(latest || calls.length > 0) && (
          <Calls calls={calls} open={callOpen} setOpen={setCallOpen} clientId={client.id} onSaved={() => { load(); announce(); }} />
        )}

        {check && s && s.details.length > 0 && (
          <div>
            <button className="text-xs font-semibold text-[var(--color-primary)] inline-flex items-center gap-1" onClick={() => setShowDetails(!showDetails)}>
              <ChevronRight size={12} className={showDetails ? 'rotate-90' : ''} /> Everything the plan said ({s.details.length})
            </button>
            {showDetails && (
              <div className="mt-2 border border-[var(--color-border)] rounded-lg overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[var(--color-bg)] text-[var(--color-text-secondary)]">
                    <tr>{['Benefit', 'What it says', 'Amount', 'Period', 'Network', 'Notes'].map((h) => <th key={h} className="text-left font-semibold px-2.5 py-1.5">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {s.details.map((d, i) => (
                      <tr key={i} className="border-t border-[var(--color-border)] align-top">
                        <td className="px-2.5 py-1.5">{d.what}</td><td className="px-2.5 py-1.5">{d.said}</td><td className="px-2.5 py-1.5">{d.amount}</td>
                        <td className="px-2.5 py-1.5">{d.period}</td><td className="px-2.5 py-1.5">{d.network}</td><td className="px-2.5 py-1.5">{d.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {check && (
          <div className="flex items-center justify-between gap-3 flex-wrap text-xs text-[var(--color-text-secondary)]">
            <span>
              {check === latest ? 'Checked' : <><b className="text-[var(--color-text)]">Showing an older check</b> from</>} {when(check.check_date)}. Coverage can change, and this isn’t a promise to pay.
              {check !== latest && <button className="ml-1 font-semibold text-[var(--color-primary)]" onClick={() => setShownId(null)}>Show the latest</button>}
            </span>
            <button className="font-semibold text-[var(--color-primary)] inline-flex items-center gap-1" onClick={() => setShowLog(!showLog)} data-testid="coverage-log-toggle">
              <ChevronRight size={12} className={showLog ? 'rotate-90' : ''} /> Coverage log ({checks.length})
            </button>
          </div>
        )}
        {showLog && <Log checks={checks} shown={check} onShow={(id) => setShownId(id)} />}
      </div>
      {authOpen && (
        <AuthorizationDialog
          client={client} existing={auth}
          onClose={() => setAuthOpen(false)}
          onSaved={() => { setAuthOpen(false); load(); announce(); }}
        />
      )}
    </StoryBar>
  );
}

function Pills({ advantage }: { advantage: boolean }) {
  const pill = (on: boolean, label: string) => (
    <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-full border ${on ? 'bg-[var(--color-primary)] border-[var(--color-primary)] text-white' : 'border-[var(--color-border)] text-[var(--color-text-secondary)]'}`}>
      {on && <Check size={12} />}{label}
    </span>
  );
  return <div className="flex gap-1.5 mt-1.5">{pill(!advantage, 'Original Medicare')}{pill(advantage, 'Medicare Advantage')}</div>;
}

/** Facts with shaded headings, side by side. */
function Facts({ items }: { items: Array<{ k: string; v: React.ReactNode; sub?: string }> }) {
  if (items.length === 0) return null;
  return (
    <div className="border border-[var(--color-border)] rounded-lg overflow-hidden grid" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map((it, i) => (
        <div key={it.k} className={i > 0 ? 'border-l border-[var(--color-border)]' : ''}>
          <div className="bg-[var(--color-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--color-text-secondary)] border-b border-[var(--color-border)]">{it.k}</div>
          <div className="px-3.5 pt-3.5 pb-4">
            <div className="text-lg font-bold text-[var(--color-text)] leading-tight">{it.v}</div>
            {it.sub && <div className="text-xs text-[var(--color-text-secondary)] mt-0.5">{it.sub}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

function Note({ tone, children }: { tone: 'amber' | 'green' | 'red'; children: React.ReactNode }) {
  const cls = { amber: 'bg-amber-50 border-amber-200', green: 'bg-emerald-50 border-emerald-200', red: 'bg-red-50 border-red-200' }[tone];
  return <div className={`border rounded-lg px-3.5 py-2.5 text-sm text-[var(--color-text)] ${cls}`}>{children}</div>;
}

function episodeText(e: CoverageEpisode) {
  const span = e.start ? (e.end ? `${day(e.start)} to ${day(e.end)}` : `since ${day(e.start)}`) : '';
  return [e.who, span].filter(Boolean).join(', ') || 'Found';
}

interface ResultProps {
  check: EligibilityCheck; s: CoverageSummary; first: string; payer: string; auth: Authorization | null; needsAuth: boolean;
  onAuth: () => void; onEditInsurance: () => void; onCheck: () => void; running: boolean;
}

function Result({ check, s, first, payer, auth, needsAuth, onAuth, onEditInsurance, onCheck, running }: ResultProps) {
  const medicare = s.planKind !== 'other';
  const t = threshold(check, s);
  let icon = <Check size={16} />, iconCls = 'bg-emerald-50 text-emerald-600', title = `${s.planName || payer} is active`;
  if (s.status === 'refused') { icon = <XCircle size={16} />; iconCls = 'bg-red-50 text-red-600'; title = 'Coverage couldn’t be checked'; }
  else if (s.status === 'inactive') { icon = <XCircle size={16} />; iconCls = 'bg-red-50 text-red-600'; title = `${payer} says ${first} isn’t covered`; }
  else if (s.status === 'unknown') { icon = <HelpCircle size={16} />; iconCls = 'bg-amber-50 text-amber-600'; title = `${payer} didn’t say whether ${first} is covered`; }
  else if (s.planKind === 'advantage_elsewhere') { icon = <AlertTriangle size={16} />; iconCls = 'bg-amber-50 text-amber-600'; title = `Bill ${s.otherPlan?.name || 'the Advantage plan'}, not Medicare`; }
  else if (s.planKind === 'original') title = 'Medicare Part B is active';

  const facts: Array<{ k: string; v: React.ReactNode; sub?: string }> = [];
  if (s.status === 'active' && s.planKind !== 'advantage_elsewhere') {
    if (s.planKind === 'original') {
      if (s.deductible) {
        const { total, left } = s.deductible;
        facts.push(left === 0 ? { k: 'Yearly deductible', v: 'Met', sub: 'Nothing left to pay' }
          : left != null ? { k: 'Yearly deductible', v: `${money(left)} left`, sub: total != null ? `Of ${money(total)}` : undefined }
            : { k: 'Yearly deductible', v: money(total!), sub: 'For the year' });
      }
      if (s.coinsurance != null) facts.push({ k: 'Patient pays', v: `${s.coinsurance}%`, sub: 'Of what Medicare allows' });
      if (s.planStart) facts.push({ k: 'Started', v: day(s.planStart), sub: 'Part B' });
    } else {
      if (s.copay != null) facts.push({ k: 'Copay', v: money(s.copay), sub: 'Each visit, in network' });
      if (s.coinsurance != null) facts.push({ k: 'Patient pays', v: `${s.coinsurance}%`, sub: 'After the deductible' });
      if (s.deductible) {
        const { total, left } = s.deductible;
        facts.push(left === 0 ? { k: 'Deductible', v: 'Met' } : left != null ? { k: 'Deductible', v: `${money(left)} left`, sub: total != null ? `Of ${money(total)}` : undefined } : { k: 'Deductible', v: money(total!) });
      }
      if (s.outOfNetwork) facts.push({ k: 'Out of network', v: s.outOfNetwork === 'not_covered' ? 'Not covered' : 'Covered', sub: s.outOfNetwork === 'not_covered' ? 'Pays only in network' : undefined });
      if (s.visits && (s.visits.left != null || s.visits.perYear != null)) {
        facts.push(s.visits.left != null ? { k: 'Visits left', v: String(s.visits.left), sub: s.visits.perYear != null ? `Of ${s.visits.perYear} this year` : undefined } : { k: 'Visits a year', v: String(s.visits.perYear) });
      }
    }
  }

  return (
    <div className="space-y-3" data-testid="coverage-result">
      <div className="flex items-start gap-3">
        <span className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${iconCls}`}>{icon}</span>
        <div className="min-w-0">
          <p className="text-base font-bold text-[var(--color-text)]" data-testid="coverage-title">{title}</p>
          {medicare && s.status === 'active' && <Pills advantage={s.planKind !== 'original'} />}
          {s.message && <p className="text-sm text-[var(--color-text-secondary)] mt-1">{s.message}</p>}
        </div>
      </div>

      {s.status === 'refused' && (
        <p className="text-sm text-[var(--color-text-secondary)]">Check the member ID, name and date of birth in {first}’s chart, then check again.</p>
      )}

      {s.planKind === 'advantage_elsewhere' && s.otherPlan && (
        <>
          <table className="w-full text-sm border border-[var(--color-border)] rounded-lg overflow-hidden" data-testid="coverage-advantage-table">
            <tbody>
              {([['Plan', s.otherPlan.name], ['Plan type', s.otherPlan.type], ['Started', day(s.planStart)], ['Plan phone', s.otherPlan.phone]] as const)
                .filter(([, v]) => v).map(([k, v]) => (
                  <tr key={k} className="border-b last:border-b-0 border-[var(--color-border)]">
                    <td className="px-3.5 py-2 w-36 text-[var(--color-text-secondary)] bg-[var(--color-bg)]">{k}</td>
                    <td className="px-3.5 py-2 font-medium text-[var(--color-text)]">{v}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          <div className="border border-[var(--color-border)] rounded-lg divide-y divide-[var(--color-border)]">
            <div className="flex items-center gap-3 px-3.5 py-3">
              <span className="w-6 h-6 rounded-full bg-[var(--color-bg)] text-xs font-bold flex items-center justify-center shrink-0">1</span>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-[var(--color-text)]">Change {first}’s insurance to {s.otherPlan.name}</p>
                <p className="text-xs text-[var(--color-text-secondary)]">Look up its Payer ID and type the member ID from {first}’s card.</p>
              </div>
              <button className="btn-primary btn-sm" onClick={onEditInsurance}>Edit Insurance</button>
            </div>
            <div className="flex items-center gap-3 px-3.5 py-3">
              <span className="w-6 h-6 rounded-full bg-[var(--color-bg)] text-xs font-bold flex items-center justify-center shrink-0">2</span>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-[var(--color-text)]">Check coverage with the plan</p>
                <p className="text-xs text-[var(--color-text-secondary)]">Shows the copay, visits and prior authorization.</p>
              </div>
              <button className="btn-secondary btn-sm" onClick={onCheck} disabled={running}>{running ? 'Checking…' : 'Check Coverage'}</button>
            </div>
          </div>
        </>
      )}

      <Facts items={facts} />

      {t && (
        <div className={`border rounded-lg overflow-hidden ${t.max != null && t.used > t.max ? 'border-amber-300' : 'border-[var(--color-border)]'}`} data-testid="coverage-threshold">
          <div className={`px-3.5 py-2 text-xs font-semibold border-b flex items-center gap-2 ${t.max != null && t.used > t.max ? 'bg-amber-100 border-amber-300 text-amber-900' : 'bg-[var(--color-bg)] border-[var(--color-border)] text-[var(--color-text-secondary)]'}`}>
            Therapy threshold (KX), {t.year}
            {t.max != null && t.used > t.max && <span className="text-[11px] px-1.5 py-0.5 rounded-md border border-amber-300 bg-amber-50 text-amber-800">Add KX to new visits</span>}
          </div>
          <div className={`px-3.5 pt-3.5 pb-4 ${t.max != null && t.used > t.max ? 'bg-amber-50' : ''}`}>
            {t.max == null ? (
              <p><b className="text-lg">{money(t.used)}</b> <span className="text-xs text-[var(--color-text-secondary)]">used this year</span></p>
            ) : (
              <>
                <p>
                  {t.used > t.max
                    ? <><b className="text-lg">{money(t.used - t.max)} over</b> <span className="text-xs text-[var(--color-text-secondary)]">the {money(t.max)} threshold</span></>
                    : <><b className="text-lg">{money(t.max - t.used)}</b> <span className="text-xs text-[var(--color-text-secondary)]">of {money(t.max)} left</span></>}
                </p>
                <div className="h-2 rounded-full bg-[var(--color-border)] mt-2 overflow-hidden" role="img" aria-label={`${money(t.used)} of ${money(t.max)} used`}>
                  <div className={`h-full rounded-full ${t.used > t.max ? 'bg-amber-500' : 'bg-[var(--color-primary)]'}`} style={{ width: `${Math.min(100, (t.used / t.max) * 100)}%` }} />
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {s.status === 'active' && (s.planKind === 'original' || s.planKind === 'advantage_elsewhere') && (
        <>
          <Facts items={[
            { k: 'Home health', v: s.homeHealth ? <span className="text-orange-700">{episodeText(s.homeHealth)}</span> : 'None found' },
            { k: 'Hospice', v: s.hospice ? <span className="text-orange-700">{episodeText(s.hospice)}</span> : 'None found' },
          ]} />
          {s.homeHealth && <Note tone="amber"><b>Home health:</b> while {first} is in a home health stay, Medicare pays the agency for therapy. Don’t bill Medicare for these visits until it ends.</Note>}
          {s.hospice && <Note tone="amber"><b>Hospice:</b> bill Medicare only for care not related to the hospice illness, with modifier GW.</Note>}
          {!s.homeHealth && <p className="text-xs text-[var(--color-text-secondary)]">Ask {first} about home health too. Medicare doesn’t always show it.</p>}
        </>
      )}

      {s.paysFirst.map((p, i) => (
        <Note key={i} tone="amber"><b>{p.name}</b>{p.type && p.type !== p.name ? ` (${p.type})` : ''} pays before {payer}. Bill it first.</Note>
      ))}

      {auth ? (
        <Note tone="green">
          <b>Prior authorization {auth.auth_number}:</b>{' '}
          {auth.units_approved ? `${auth.units_approved} visits, ` : ''}{auth.start_date ? `${day(auth.start_date)} to ${day(auth.end_date)}` : ''}
          {(() => { try { const c = JSON.parse(auth.cpt_codes || '[]'); return c.length ? `, for ${c.join(', ')}` : ''; } catch { return ''; } })()}.{' '}
          {auth.units_used ? `${auth.units_used} used.` : 'None used yet.'}{' '}
          <button className="font-semibold text-[var(--color-primary)]" onClick={onAuth}>Edit</button>
        </Note>
      ) : needsAuth ? (
        <div className="border border-amber-200 bg-amber-50 rounded-lg px-3.5 py-2.5 flex items-center gap-3">
          <p className="text-sm text-[var(--color-text)] flex-1"><b>Prior authorization needed.</b> The plan’s answer mentions it. Get it before the next visit, or the plan may not pay.</p>
          <button className="btn-primary btn-sm" onClick={onAuth}>Add Authorization</button>
        </div>
      ) : s.status === 'active' && s.planKind !== 'original' && s.planKind !== 'advantage_elsewhere' ? (
        <p className="text-xs text-[var(--color-text-secondary)]">Got a prior authorization from the plan? <button className="font-semibold text-[var(--color-primary)]" onClick={onAuth}>Add it</button></p>
      ) : null}

      {s.planKind === 'advantage' && s.status === 'active' && (
        <p className="text-xs text-[var(--color-text-secondary)]">Advantage plans set their own limits. Medicare’s threshold and KX usually don’t apply.</p>
      )}
    </div>
  );
}

function Calls({ calls, open, setOpen, clientId, onSaved }: { calls: CommunicationLogEntry[]; open: boolean; setOpen: (o: boolean) => void; clientId: number; onSaved: () => void }) {
  const [date, setDate] = useState(todayIso());
  const [who, setWho] = useState('');
  const [ref, setRef] = useState('');
  const [said, setSaid] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!said.trim()) return;
    setSaving(true);
    try {
      await window.api.communicationLog.create({ client_id: clientId, communication_date: date, type: 'phone', direction: 'outgoing', contact_name: who.trim(), reference_number: ref.trim(), summary: said.trim(), about: 'insurance' });
      setWho(''); setRef(''); setSaid(''); setDate(todayIso()); setOpen(false);
      onSaved();
    } finally { setSaving(false); }
  };
  return (
    <div className="border border-[var(--color-border)] rounded-lg overflow-hidden" data-testid="coverage-calls">
      <div className="bg-[var(--color-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--color-text-secondary)] border-b border-[var(--color-border)] flex items-center justify-between">
        Calls to the plan
        <button className="font-semibold text-[var(--color-primary)]" onClick={() => setOpen(!open)} data-testid="coverage-add-call">+ Add call</button>
      </div>
      {open && (
        <form onSubmit={save} className="p-3.5 space-y-2.5 border-b border-[var(--color-border)]" data-testid="coverage-call-form">
          <div className="grid grid-cols-3 gap-2.5">
            <label className="text-xs text-[var(--color-text-secondary)]">Date<input type="date" className="input w-full mt-1" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <label className="text-xs text-[var(--color-text-secondary)]">Spoke with<input className="input w-full mt-1" placeholder="Name at the plan" value={who} onChange={(e) => setWho(e.target.value)} /></label>
            <label className="text-xs text-[var(--color-text-secondary)]">Reference number<input className="input w-full mt-1" value={ref} onChange={(e) => setRef(e.target.value)} /></label>
          </div>
          <label className="block text-xs text-[var(--color-text-secondary)]">What they said<textarea className="textarea w-full mt-1" rows={2} placeholder="What’s covered, limits, prior authorization…" value={said} onChange={(e) => setSaid(e.target.value)} required /></label>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(false)}>Cancel</button>
            <button type="submit" className="btn-primary btn-sm" disabled={saving || !said.trim()}>Save Call</button>
          </div>
        </form>
      )}
      {calls.length === 0 ? (
        <p className="px-3.5 py-3 text-sm text-[var(--color-text-secondary)]">No calls yet. Write down who you spoke with and the reference number.</p>
      ) : (
        <ul className="divide-y divide-[var(--color-border)]">
          {calls.map((c) => (
            <li key={c.id} className="px-3.5 py-3" data-testid="coverage-call">
              <p className="text-sm font-semibold text-[var(--color-text)] flex items-center gap-2 flex-wrap">
                <Phone size={12} className="text-[var(--color-text-tertiary)]" />
                {day(String(c.communication_date).slice(0, 10))}{c.contact_name ? `, ${c.contact_name}` : ''}
                {c.reference_number && <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-md bg-[var(--color-bg)] border border-[var(--color-border)]">Ref {c.reference_number}</span>}
              </p>
              <p className="text-sm text-[var(--color-text)] mt-0.5 whitespace-pre-wrap">{c.summary}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const MEANS: Record<string, string> = {
  original: 'Bill Medicare',
  advantage_elsewhere: 'Bill the Advantage plan, not Medicare',
  advantage: 'Bill the Advantage plan',
  other: 'Bill this insurance',
};

function Log({ checks, shown, onShow }: { checks: EligibilityCheck[]; shown: EligibilityCheck | null; onShow: (id: number) => void }) {
  return (
    <div className="border border-[var(--color-border)] rounded-lg overflow-x-auto" data-testid="coverage-log">
      <table className="w-full text-sm">
        <thead className="bg-[var(--color-bg)] text-xs text-[var(--color-text-secondary)]">
          <tr><th className="text-left font-semibold px-3 py-2">Checked</th><th className="text-left font-semibold px-3 py-2">Insurance</th><th className="text-left font-semibold px-3 py-2">What it said</th><th className="text-left font-semibold px-3 py-2">What it means</th><th /></tr>
        </thead>
        <tbody>
          {checks.map((c) => {
            const s = readSummary(c);
            const t = s && threshold(c, s);
            const over = !!t && t.max != null && t.used > t.max;
            const said = !s ? '' : s.status === 'refused' ? 'Couldn’t check' : s.status === 'inactive' ? 'Not active' : s.status === 'unknown' ? 'Didn’t say'
              : s.planKind === 'advantage_elsewhere' ? `Active, in ${s.otherPlan?.name || 'an Advantage plan'}`
                : s.hospice ? 'Active, in hospice' : s.homeHealth ? 'Active, in home health' : over ? 'Active, past the KX threshold' : 'Active';
            const means = !s ? '' : s.status === 'refused' ? (s.message || 'Fix the chart and check again') : s.status === 'inactive' ? 'Don’t bill this insurance' : s.status === 'unknown' ? 'Call the plan'
              : s.homeHealth ? 'Don’t bill Medicare during the stay' : s.hospice ? 'Bill only care not related to hospice, with GW' : over ? 'Bill Medicare, with KX' : MEANS[s.planKind];
            return (
              <tr key={c.id} className={`border-t border-[var(--color-border)] ${shown?.id === c.id ? 'bg-[var(--color-primary)]/5' : ''}`}>
                <td className="px-3 py-2 whitespace-nowrap">{when(c.check_date)}</td>
                <td className="px-3 py-2">{c.payer_name}</td>
                <td className="px-3 py-2">{said}</td>
                <td className="px-3 py-2 text-[var(--color-text-secondary)]">{means}</td>
                <td className="px-3 py-2 text-right">{shown?.id !== c.id && s && <button className="text-xs font-semibold text-[var(--color-primary)]" onClick={() => onShow(c.id)}>Show</button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function AuthorizationDialog({ client, existing, onClose, onSaved }: { client: Client; existing: Authorization | null; onClose: () => void; onSaved: () => void }) {
  const codes = useMemo(() => { try { return (JSON.parse(existing?.cpt_codes || '[]') as string[]).join(', '); } catch { return ''; } }, [existing]);
  const [form, setForm] = useState({
    auth_number: existing?.auth_number || '', units_approved: existing?.units_approved ? String(existing.units_approved) : '',
    start_date: existing?.start_date || '', end_date: existing?.end_date || '', codes: codes || client.default_cpt_code || '',
    approved_by: existing?.approved_by || '', notes: existing?.notes || '',
  });
  const [error, setError] = useState('');
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.auth_number.trim()) { setError('Type the authorization number.'); return; }
    if (form.start_date && form.end_date && form.end_date < form.start_date) { setError('The end date is before the start date.'); return; }
    const data = {
      client_id: client.id, payer_name: client.insurance_payer || '', payer_id: client.insurance_payer_id || '',
      auth_number: form.auth_number.trim(), units_approved: Number(form.units_approved) || 0, start_date: form.start_date, end_date: form.end_date,
      cpt_codes: form.codes.split(/[\s,]+/).filter(Boolean) as any, approved_by: form.approved_by.trim(), notes: form.notes.trim(), status: 'active' as const,
    };
    try {
      if (existing) await window.api.authorizations.update(existing.id, data);
      else await window.api.authorizations.create(data);
      onSaved();
    } catch (err: any) { setError(String(err?.message || err)); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" data-testid="coverage-auth-dialog">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <form onSubmit={save} className="relative bg-white rounded-xl shadow-xl w-full max-w-lg mx-4 overflow-hidden">
        <div className="card-head modal-head flex items-center justify-between px-6 py-4 border-b border-[var(--color-border)]">
          <h3 className="text-lg font-semibold">Prior authorization for {client.first_name}</h3>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-gray-100" aria-label="Close"><X size={20} /></button>
        </div>
        <div className="px-6 py-4 grid grid-cols-2 gap-3">
          <label className="text-xs text-[var(--color-text-secondary)]">Authorization number<input className="input w-full mt-1" value={form.auth_number} onChange={set('auth_number')} autoFocus /></label>
          <label className="text-xs text-[var(--color-text-secondary)]">Visits approved<input className="input w-full mt-1" inputMode="numeric" value={form.units_approved} onChange={set('units_approved')} /></label>
          <label className="text-xs text-[var(--color-text-secondary)]">From<input type="date" className="input w-full mt-1" value={form.start_date} onChange={set('start_date')} /></label>
          <label className="text-xs text-[var(--color-text-secondary)]">To<input type="date" className="input w-full mt-1" value={form.end_date} onChange={set('end_date')} /></label>
          <label className="text-xs text-[var(--color-text-secondary)]">Codes<input className="input w-full mt-1" placeholder="92507" value={form.codes} onChange={set('codes')} /></label>
          <label className="text-xs text-[var(--color-text-secondary)]">Approved by<input className="input w-full mt-1" placeholder="Name at the plan" value={form.approved_by} onChange={set('approved_by')} /></label>
          <label className="col-span-2 text-xs text-[var(--color-text-secondary)]">Notes<textarea className="textarea w-full mt-1" rows={2} placeholder="Anything else they said" value={form.notes} onChange={set('notes')} /></label>
          {error && <p className="col-span-2 text-sm text-red-600" role="alert">{error}</p>}
        </div>
        <div className="px-6 py-3 border-t border-[var(--color-border)] flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary">Save</button>
        </div>
      </form>
    </div>
  );
}
