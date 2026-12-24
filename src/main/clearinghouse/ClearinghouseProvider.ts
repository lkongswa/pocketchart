/**
 * What PocketChart needs from a clearinghouse. Claim.MD is the only one built; Office Ally is next.
 * A provider only carries files and answers. The claim file itself is made by edi837Generator.ts.
 */
import type { Claim837Envelope } from '../edi837Generator';
import type { ClearinghousePayer } from '../../shared/types';
import type { XmlNode } from './xml';

export type ClearinghouseProviderType = 'claimmd';

export interface ConnectionTestResult {
  success: boolean;
  message: string;
}

export type PayerInfo = ClearinghousePayer;

export interface ClaimSubmissionResult {
  success: boolean;
  clearinghouseClaimId?: string;
  message: string;
}

/** What has been said about claims since `lastId`. */
export interface ClaimAnswerNews {
  lastId: string;
  claims: Array<{
    claimNumber: string;
    clearinghouseClaimId: string;
    messages: Array<{ id: number; accepted: boolean; rejected: boolean; text: string }>;
  }>;
}

/** Payment reports (835 files) that arrived after `lastId`, oldest first. */
export interface PaymentReportNews {
  lastId: string;
  reports: Array<{ id: string; file: string }>;
}

/** A coverage check: the answer, or why there is none. refused: the plan or clearinghouse said no (worth keeping in the log). */
export type CoverageAnswer = { answered: true; root: XmlNode } | { answered: false; refused: boolean; message: string };

export interface ClearinghouseProvider {
  /** The sender and receiver its claim files must carry. */
  readonly envelope: Claim837Envelope;
  /** A practice account: claims sent to it never reach an insurance. */
  readonly testAccount: boolean;
  testConnection(): Promise<ConnectionTestResult>;
  findPayers(name: string): Promise<PayerInfo[]>;
  submitClaim(file: string, claimNumber: string): Promise<ClaimSubmissionResult>;
  getAnswers(after: string): Promise<ClaimAnswerNews>;
  getPaymentReports(after: string): Promise<PaymentReportNews>;
  checkCoverage(fields: Record<string, string>): Promise<CoverageAnswer>;
}
