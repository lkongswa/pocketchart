/**
 * Claim.MD. Claims go straight from this computer to Claim.MD; nothing passes through a
 * PocketChart server. Written against https://api.claim.md (version 1.19) and docs.claim.md:
 * - every call is a POST to https://svc.claim.md/services/<name>/ with the AccountKey in the form
 * - a test account uses the same addresses and differs only in its key
 * - answers are read as XML, the only shape their reference shows in full
 * Never log what is sent or received: it holds patient details and the key.
 */
import type { Claim837Envelope } from '../../edi837Generator';
import type { ClaimAnswerNews, ClaimSubmissionResult, ClearinghouseProvider, ConnectionTestResult, CoverageAnswer, PayerInfo, PaymentReportNews } from '../ClearinghouseProvider';
import { parseXml, XmlNode } from '../xml';

const HOST = 'https://svc.claim.md/services';
const TIMEOUT_MS = 60_000;
const MAX_REPORTS = 25;
const NEVER_LEFT = ['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'];

type Answer = { ok: true; root: XmlNode } | { ok: false; message: string; /** It may have arrived anyway. */ unsure?: boolean; /** Claim.MD answered with an <error>. */ said?: boolean };

const named = (node: XmlNode, name: string) => node.children.filter((c) => c.name === name);

/** The words in an <error>. Their reference doesn't say where they are, so attributes and text are both read. */
function errorText(node: XmlNode): string {
  const said = Object.entries(node.attrs).filter(([k]) => /mes|text|desc/i.test(k)).map(([, v]) => v);
  return [...said, node.text].filter(Boolean).join(' ').trim() || Object.values(node.attrs).join(' ').trim() || 'no reason given';
}

export class ClaimMDProvider implements ClearinghouseProvider {
  private readonly accountKey: string;
  private readonly accountNumber: string;
  readonly testAccount: boolean;

  constructor(credentials: Record<string, string>) {
    this.accountKey = String(credentials.accountKey || '').trim();
    this.accountNumber = String(credentials.accountNumber || '').trim();
    this.testAccount = credentials.testAccount === 'yes';
  }

  get envelope(): Claim837Envelope {
    return { senderId: this.accountNumber, receiverId: 'CLAIMMD', receiverName: 'CLAIM.MD' };
  }

  private async call(name: string, body: URLSearchParams | FormData): Promise<Answer> {
    let response: Response;
    let xml: string;
    try {
      response = await fetch(`${HOST}/${name}/`, {
        method: 'POST', headers: { Accept: 'application/xml' }, body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      xml = await response.text();
    } catch (err: any) {
      if (NEVER_LEFT.includes(err?.cause?.code || err?.code)) return { ok: false, message: 'PocketChart couldn’t reach Claim.MD. Check your internet connection.' };
      return { ok: false, unsure: true, message: 'Claim.MD didn’t answer.' };
    }
    const root = parseXml(xml);
    const errors = root ? (root.name === 'error' ? [root] : named(root, 'error')) : [];
    if (errors.length > 0) return { ok: false, said: true, message: `Claim.MD said: ${errors.map(errorText).join(' ')}` };
    if (response.status === 401 || response.status === 403) return { ok: false, message: 'Claim.MD refused the request. Check the account key, or wait a minute and try again.' };
    if (!response.ok) return { ok: false, unsure: response.status >= 500, message: `Claim.MD had a problem (error ${response.status}).` };
    if (!root) return { ok: false, unsure: true, message: 'PocketChart couldn’t read Claim.MD’s answer.' };
    return { ok: true, root };
  }

  private form(fields: Record<string, string>): URLSearchParams {
    return new URLSearchParams({ AccountKey: this.accountKey, ...fields });
  }

  /** Asks for one payer. It changes nothing in the account, and only a good key gets an answer. */
  async testConnection(): Promise<ConnectionTestResult> {
    if (!this.accountKey) return { success: false, message: 'Type your Claim.MD account key.' };
    if (!/^[0-9A-Za-z]{1,15}$/.test(this.accountNumber)) return { success: false, message: 'Type your Claim.MD account number.' };
    const answer = await this.call('payerlist', this.form({ payer_name: 'medicare' }));
    if (!answer.ok) return { success: false, message: answer.message };
    if (named(answer.root, 'payer').length === 0) return { success: false, message: 'Claim.MD answered, but not in a way PocketChart expected.' };
    return { success: true, message: 'Connected to Claim.MD.' };
  }

  async findPayers(name: string): Promise<PayerInfo[]> {
    const answer = await this.call('payerlist', this.form({ payer_name: name }));
    if (!answer.ok) throw new Error(answer.message);
    return named(answer.root, 'payer').slice(0, 50).map(({ attrs }) => ({
      payerId: attrs.payerid || '', payerName: attrs.payer_name || '', state: attrs.payer_state || '',
      claims: attrs['1500_claims'] || '', payments: attrs.era || '',
    })).filter((p) => p.payerId);
  }

  async submitClaim(file: string, claimNumber: string): Promise<ClaimSubmissionResult> {
    const body = new FormData();
    body.append('AccountKey', this.accountKey);
    body.append('File', new Blob([file], { type: 'text/plain' }), `${claimNumber}.837`);
    const answer = await this.call('upload', body);
    if (!answer.ok) {
      return { success: false, message: answer.unsure ? `${answer.message} The claim may or may not have arrived. Look for ${claimNumber} in Claim.MD before you send it again.` : answer.message };
    }
    const claims = named(answer.root, 'claim');
    const claim = claims.find((c) => c.attrs.remote_claimid === claimNumber || c.attrs.pcn === claimNumber) || (claims.length === 1 ? claims[0] : undefined);
    if (!claim) return { success: false, message: `Claim.MD took the file but listed no claim. ${answer.root.attrs.messages || ''} Look for ${claimNumber} in Claim.MD before you send it again.`.replace(/\s+/g, ' ') };
    const messages = named(claim, 'messages');
    const refused = messages.filter((m) => m.attrs.status === 'R');
    if (claim.attrs.status === 'R' || refused.length > 0) {
      const why = (refused.length > 0 ? refused : messages).map((m) => m.attrs.message).filter(Boolean).join(' ');
      return { success: false, message: `Claim.MD sent it back. ${why}`.trim() };
    }
    return { success: true, clearinghouseClaimId: claim.attrs.claimmd_id || undefined, message: 'Claim.MD has the claim.' };
  }

  /** One coverage check (eligdata). An <error> is the plan's or Claim.MD's answer too, so it is kept. */
  async checkCoverage(fields: Record<string, string>): Promise<CoverageAnswer> {
    const answer = await this.call('eligdata', this.form(fields));
    if (answer.ok) return { answered: true, root: answer.root };
    return { answered: false, refused: !!answer.said, message: answer.message };
  }

  /**
   * Payment reports newer than `after` (eralist), each fetched as its 835 file (era835). At most
   * MAX_REPORTS a time, oldest first, so a long backlog comes in over a few checks and nothing is skipped.
   */
  async getPaymentReports(after: string): Promise<PaymentReportNews> {
    const list = await this.call('eralist', this.form({ ERAID: after || '0' }));
    if (!list.ok) {
      // An empty list can come back as an <error>: that is "nothing new", not a failure.
      if (list.said && /no (new |matching )?(era|result|record|remit)|not found|none found/i.test(list.message)) return { lastId: after || '0', reports: [] };
      throw new Error(list.message);
    }
    const ids = named(list.root, 'era').map((e) => e.attrs.eraid || '').filter((id) => /^\d+$/.test(id))
      .sort((a, b) => Number(a) - Number(b)).filter((id) => Number(id) > Number(after || '0'));
    const reports: PaymentReportNews['reports'] = [];
    for (const id of ids.slice(0, MAX_REPORTS)) {
      const one = await this.call('era835', this.form({ eraid: id }));
      if (!one.ok) throw new Error(one.message);
      const data = named(one.root, 'data')[0];
      const file = ((data ? data.text : one.root.text) || '').trim();
      // Reading on past an empty one would lose it for good.
      if (!file) throw new Error(`Claim.MD sent payment report ${id} with nothing in it. Try again later.`);
      reports.push({ id, file });
    }
    return { lastId: reports.length > 0 ? reports[reports.length - 1].id : after || '0', reports };
  }

  /** Everything Claim.MD has said about claims since the last time. `after` is the lastId it gave then. */
  async getAnswers(after: string): Promise<ClaimAnswerNews> {
    const answer = await this.call('response', this.form({ ResponseID: after || '0' }));
    if (!answer.ok) throw new Error(answer.message);
    return {
      lastId: answer.root.attrs.last_responseid || after || '0',
      claims: named(answer.root, 'claim').map((c) => ({
        claimNumber: c.attrs.remote_claimid || c.attrs.pcn || '',
        clearinghouseClaimId: c.attrs.claimmd_id || '',
        messages: named(c, 'messages').map((m) => ({ id: Number(m.attrs.responseid) || 0, rejected: (m.attrs.status || c.attrs.status) === 'R', accepted: (m.attrs.status || c.attrs.status) === 'A', text: m.attrs.message || '' })),
      })),
    };
  }
}
