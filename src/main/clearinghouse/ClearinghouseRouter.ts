/**
 * Holds the clearinghouse the practice has connected. Its login is kept in the settings table,
 * encrypted by Windows for this user, and never goes back to the screen.
 */
import Database from 'better-sqlite3';
import type { ClearinghouseProvider, ClearinghouseProviderType, ConnectionTestResult } from './ClearinghouseProvider';
import { ClaimMDProvider } from './providers/ClaimMDProvider';

const PROVIDER_KEY = 'clearinghouse_provider';
const credsKey = (type: string) => `secure_clearinghouse_creds_${type}`;
const lastAnswerKey = (type: string) => `clearinghouse_last_answer_${type}`;
const lastReportKey = (type: string) => `clearinghouse_last_report_${type}`;

export class ClearinghouseRouter {
  private provider: ClearinghouseProvider | null = null;
  private type: ClearinghouseProviderType | null = null;

  private create(type: string, credentials: Record<string, string>): ClearinghouseProvider {
    if (type === 'claimmd') return new ClaimMDProvider(credentials);
    throw new Error('PocketChart can’t connect to that clearinghouse yet.');
  }

  /** Reads the saved connection when the app starts. */
  initialize(db: Database.Database, decryptSecure: (encrypted: string) => string): void {
    this.provider = null;
    this.type = null;
    const read = (key: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as any)?.value as string | undefined;
    const type = read(PROVIDER_KEY);
    const saved = type && read(credsKey(type));
    if (!type || !saved) return;
    try {
      const credentials = JSON.parse(decryptSecure(saved));
      // A login saved by the first version of this screen has no account number, so it can't send.
      if (!credentials.accountKey || !credentials.accountNumber) return;
      this.provider = this.create(type, credentials);
      this.type = type as ClearinghouseProviderType;
    } catch {
      console.error('[Clearinghouse] The saved connection could not be read. Connect again in Settings.');
    }
  }

  getProvider(): ClearinghouseProvider {
    if (!this.provider) throw new Error('PocketChart isn’t connected to a clearinghouse yet. Connect it in Settings > Electronic Claims.');
    return this.provider;
  }

  getProviderType(): ClearinghouseProviderType | null {
    return this.type;
  }

  isConfigured(): boolean {
    return this.provider !== null;
  }

  /** Tries the login, and saves it only when it works. */
  async connect(type: string, credentials: Record<string, string>, db: Database.Database, encryptSecure: (plaintext: string) => string): Promise<ConnectionTestResult> {
    const provider = this.create(type, credentials);
    const result = await provider.testConnection();
    if (!result.success) return result;
    const save = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    db.transaction(() => {
      save.run(PROVIDER_KEY, type);
      save.run(credsKey(type), encryptSecure(JSON.stringify(credentials)));
      // Another account counts its answers from the start.
      db.prepare('DELETE FROM settings WHERE key IN (?, ?)').run(lastAnswerKey(type), lastReportKey(type));
    })();
    this.provider = provider;
    this.type = type as ClearinghouseProviderType;
    return result;
  }

  disconnect(db: Database.Database): void {
    if (this.type) db.prepare('DELETE FROM settings WHERE key IN (?, ?, ?)').run(credsKey(this.type), lastAnswerKey(this.type), lastReportKey(this.type));
    db.prepare('DELETE FROM settings WHERE key = ?').run(PROVIDER_KEY);
    this.provider = null;
    this.type = null;
  }

  /** Gets what is new, hands it to `apply`, and only then remembers how far it read. */
  async collectAnswers<T>(db: Database.Database, apply: (news: Awaited<ReturnType<ClearinghouseProvider['getAnswers']>>) => T): Promise<T> {
    const provider = this.getProvider();
    const key = lastAnswerKey(this.type!);
    const after = (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as any)?.value || '0';
    const news = await provider.getAnswers(after);
    if (this.provider !== provider) throw new Error('The clearinghouse was changed. Check again.');
    return db.transaction(() => {
      const result = apply(news);
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, news.lastId);
      return result;
    })();
  }

  /** The same for payment reports: fetch what is new, apply it, then remember how far it read. */
  async collectPaymentReports<T>(db: Database.Database, apply: (news: Awaited<ReturnType<ClearinghouseProvider['getPaymentReports']>>) => T): Promise<T> {
    const provider = this.getProvider();
    const key = lastReportKey(this.type!);
    const after = (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as any)?.value || '0';
    const news = await provider.getPaymentReports(after);
    if (this.provider !== provider) throw new Error('The clearinghouse was changed. Check again.');
    return db.transaction(() => {
      const result = apply(news);
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, news.lastId);
      return result;
    })();
  }
}
