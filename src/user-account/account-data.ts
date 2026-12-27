/**
 * @file account-data - "Download my data" and "Delete my SignalRange data" (#336)
 * One list of tables drives both. Everything runs with the player's own sign-in, so the database's row level security
 * decides what can be reached. The shared sign-in account (`users`) is never read, changed or deleted here.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export type AccountDataClient = Pick<SupabaseClient, 'from' | 'rpc'>;

interface AccountTable {
  /** Name as the schema document writes it, with its schema */
  name: string;
  /** `rows`: read and deleted directly. `feedback`: a schema closed to the browser, reached through two functions */
  via: 'rows' | 'feedback';
  /** Set when the rows stay after "Delete my SignalRange data": the reason */
  keptBecause?: string;
  /** Has no player policy until supabase/pending/signalrange_account_data.sql is applied; without one it reads as empty */
  needsMigration?: boolean;
}

/** Every table with rows about a SignalRange player */
export const ACCOUNT_TABLES: readonly AccountTable[] = [
  { name: 'signalrange_private.qa_feedback', via: 'feedback', needsMigration: true },
  { name: 'signalrange_private.feedback_developers', via: 'feedback', needsMigration: true, keptBecause: 'Developer access, managed by the site owner.' },
  { name: 'signalrange_private.feedback_rate', via: 'feedback', needsMigration: true, keptBecause: 'Limits how often reports can be sent. Cleared after about two days.' },
  { name: 'public.user_achievements', via: 'rows', needsMigration: true },
  { name: 'public.checkpoints', via: 'rows' },
  { name: 'public.scenario_progress', via: 'rows' },
  { name: 'public.app_preferences', via: 'rows' },
  { name: 'public.user_app_summary', via: 'rows' },
];

/** Tables in the schema document that this feature must not touch, and why */
export const OTHER_TABLES: Readonly<Record<string, string>> = {
  'public.apps': 'List of apps, no player rows',
  'public.achievements': 'List of achievements, no player rows',
  'public.users': 'Sign-in profile shared with KeepTrack',
  'signalrange_private.client_errors': 'Crash reports, no player id on the rows',
  'signalrange_private.client_error_rate': 'Random id of one visit, no player id, cleared after two days',
  'public.user_preferences': 'Old table shared with KeepTrack, rows do not say which app they belong to',
  'public.user_progress': 'Old table shared with KeepTrack, rows do not say which app they belong to',
  'public.user_data': 'Old table shared with KeepTrack, rows do not say which app they belong to',
};

const APP_ID = 'signalrange';
/** Checkpoints are large, so pages are small */
const PAGE = 25;
const READ_FEEDBACK = 'signalrange_my_feedback';
const DELETE_FEEDBACK = 'signalrange_delete_my_feedback';

/** The database does not have the functions of the pending migration yet */
export class AccountDataNotReadyError extends Error {}

type Row = Record<string, unknown>;

const bare = (name: string): string => name.slice(name.indexOf('.') + 1);

/** The feedback rows by table, or null when the migration is not applied */
async function readFeedback(client: AccountDataClient): Promise<Record<string, Row[]> | null> {
  const { data, error } = await client.rpc(READ_FEEDBACK);
  if (error?.code === 'PGRST202') return null;
  if (error) throw error;
  return data as Record<string, Row[]>;
}

async function readRows(client: AccountDataClient, table: string, userId: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await client
      .from(bare(table))
      .select('*')
      .eq('user_id', userId)
      .eq('app_id', APP_ID)
      .order('id')
      .range(rows.length, rows.length + PAGE - 1);
    if (error) throw error;
    rows.push(...(data as Row[]));
    if (data.length < PAGE) return rows;
  }
}

export interface AccountExport {
  app: string;
  exportedAt: string;
  userId: string;
  tables: Record<string, Row[]>;
  /** What SignalRange saved in this browser only */
  browser: Record<string, string>;
  /** Tables that could not be read; empty in a complete file */
  notIncluded: string[];
}

/** Reads every table of the list. A read that fails stops the export: a file with silent gaps is worse than none. */
export async function exportAccountData(client: AccountDataClient, userId: string): Promise<AccountExport> {
  const feedback = await readFeedback(client);
  const tables: Record<string, Row[]> = {};
  const notIncluded: string[] = [];
  for (const { name, via, needsMigration } of ACCOUNT_TABLES) {
    if (needsMigration && !feedback) notIncluded.push(name);
    else tables[name] = via === 'feedback' ? (feedback?.[bare(name)] ?? []) : await readRows(client, name, userId);
  }
  const browser = Object.fromEntries(browserKeys(userId).map((key) => [key, localStorage.getItem(key) ?? '']));
  return { app: APP_ID, exportedAt: new Date().toISOString(), userId, tables, browser, notIncluded };
}

/**
 * Deletes the player's rows, then reads each table again: a missing policy makes a delete do nothing without an error.
 * Safe to run again after a failure. The browser's copies go last, so a failed run loses nothing that is only here.
 */
export async function deleteAccountData(client: AccountDataClient, userId: string): Promise<void> {
  if (!(await readFeedback(client))) throw new AccountDataNotReadyError('The account data migration is not applied.');
  const { error } = await client.rpc(DELETE_FEEDBACK);
  if (error) throw error;

  const removed = ACCOUNT_TABLES.filter((t) => !t.keptBecause);
  const rowTables = removed.filter((t) => t.via === 'rows');
  for (const { name } of rowTables) {
    const result = await client.from(bare(name)).delete().eq('user_id', userId).eq('app_id', APP_ID);
    if (result.error) throw result.error;
  }

  const left: string[] = [];
  for (const { name } of rowTables) {
    const { count, error: countError } = await client.from(bare(name)).select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('app_id', APP_ID);
    if (countError) throw countError;
    if (count !== 0) left.push(name);
  }
  const feedback = await readFeedback(client);
  for (const { name } of removed.filter((t) => t.via === 'feedback')) if (feedback?.[bare(name)]?.length !== 0) left.push(name);
  if (left.length) throw new Error(`Rows are still there after the delete: ${left.join(', ')}`);

  clearBrowserData(userId);
}

/** Saves that name an account: another player's saves in the same browser are not ours to touch */
const ACCOUNT_PREFIXES = ['signalrange.checkpoint.v1:', 'signalrange.records.v1:'];
/** The sign-in (`sb-auth`) is not in this list, so the player stays signed in */
const PREFIXES = ['__APP_STORE__', '__SR_', 'signalrange.', 'signalrange:', 'signal-range:'];

/** What SignalRange keeps in this browser's local storage for this player and for the device */
export function browserKeys(userId: string): string[] {
  const own = `${encodeURIComponent(userId)}:`;

  return Object.keys(localStorage).filter((key) => {
    const account = ACCOUNT_PREFIXES.find((p) => key.startsWith(p));

    return account ? key.startsWith(own, account.length) : PREFIXES.some((p) => key.startsWith(p));
  });
}

export function clearBrowserData(userId: string): void {
  for (const key of browserKeys(userId)) localStorage.removeItem(key);
}
