import type { AccountDataClient } from '@app/user-account/account-data';

type Row = Record<string, unknown>;

/** A small stand-in for the database client: rows by bare table name, no network */
export class FakeDatabase {
  readonly rows = new Map<string, Row[]>();
  /** Tables whose missing policy makes a delete do nothing without an error */
  readonly undeletable = new Set<string>();
  readonly failing = new Set<string>();
  isMigrated = true;
  /** Every table named by a query, in order */
  readonly asked: string[] = [];

  constructor(readonly signedInAs: string) {}

  readonly client = {
    from: (table: string) => this.query_(table),
    rpc: async (name: string) => {
      if (!this.isMigrated) return { data: null, error: { code: 'PGRST202' } };
      const own = (table: string): Row[] => (this.rows.get(table) ?? []).filter((r) => r.user_id === this.signedInAs);
      if (name === 'signalrange_my_feedback')
        return {
          data: { qa_feedback: own('qa_feedback'), feedback_developers: own('feedback_developers'), feedback_rate: own('feedback_rate') },
          error: null,
        };
      if (name !== 'signalrange_delete_my_feedback') throw new Error(`Unknown function ${name}`);
      this.rows.set(
        'qa_feedback',
        (this.rows.get('qa_feedback') ?? []).filter((r) => r.user_id !== this.signedInAs)
      );
      return { data: 1, error: null };
    },
  } as unknown as AccountDataClient;

  private query_(table: string) {
    this.asked.push(table);
    const filters: [string, unknown][] = [];
    let range: [number, number] = [0, 999];
    let mode: 'rows' | 'count' | 'delete' = 'rows';
    const matches = (r: Row): boolean => filters.every(([key, value]) => r[key] === value);
    const run = () => {
      if (this.failing.has(table)) return { data: null, count: null, error: new Error('offline') };
      const all = this.rows.get(table) ?? [];
      if (mode === 'delete') {
        if (!this.undeletable.has(table))
          this.rows.set(
            table,
            all.filter((r) => !matches(r))
          );
        return { data: null, error: null };
      }
      const found = all.filter(matches);
      return mode === 'count' ? { data: null, count: found.length, error: null } : { data: found.slice(range[0], range[1] + 1), error: null };
    };
    const query = {
      select: (_columns: string, options?: { head?: boolean }) => {
        if (options?.head) mode = 'count';
        return query;
      },
      delete: () => {
        mode = 'delete';
        return query;
      },
      eq: (key: string, value: unknown) => {
        filters.push([key, value]);
        return query;
      },
      order: () => query,
      range: (from: number, to: number) => {
        range = [from, to];
        return query;
      },
      // biome-ignore lint/suspicious/noThenProperty: the real query builder is awaited the same way
      then: (resolve: (value: unknown) => void) => resolve(run()),
    };
    return query;
  }
}
