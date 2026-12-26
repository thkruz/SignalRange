import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { ACCOUNT_TABLES, AccountDataNotReadyError, browserKeys, deleteAccountData, exportAccountData, OTHER_TABLES } from '@app/user-account/account-data';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeDatabase } from './account-data-fake';

const ME = 'player-a';
const OTHER = 'player-b';
const bare = (name: string): string => name.split('.')[1];

function filled(): FakeDatabase {
  const db = new FakeDatabase(ME);
  for (const { name } of ACCOUNT_TABLES) {
    db.rows.set(bare(name), [
      { id: 1, user_id: ME, app_id: 'signalrange' },
      { id: 2, user_id: ME, app_id: 'keeptrack' },
      { id: 3, user_id: OTHER, app_id: 'signalrange' },
    ]);
  }
  db.rows.set('qa_feedback', [
    { id: 1, user_id: ME },
    { id: 3, user_id: OTHER },
  ]);
  return db;
}

describe('the list of tables', () => {
  const documented = [...readFileSync('docs/supabase-schema.md', 'utf8').matchAll(/^### `((?:public|signalrange_private)\.\w+)`/gmu)].map((m) => m[1]);

  it('names every table of the schema document, or says why not', () => {
    const known = [...ACCOUNT_TABLES.map((t) => t.name), ...Object.keys(OTHER_TABLES)];
    expect(documented.length).toBeGreaterThan(10);
    expect(documented.filter((name) => !known.includes(name))).toEqual([]);
    expect(known.filter((name) => !documented.includes(name))).toEqual([]);
  });

  it('never holds the shared account', () => {
    expect(ACCOUNT_TABLES.map((t) => t.name)).not.toContain('public.users');
  });

  it('the schema document names every table that a migration creates', () => {
    const files = execFileSync('git', ['ls-files', 'supabase', 'docs/*.sql'], { encoding: 'utf8' })
      .split('\n')
      .filter((f) => f.endsWith('.sql'));
    const created = files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/^create table (?:if not exists )?([\w.]+)/gimu)].map((m) => m[1]));
    expect(created.length).toBeGreaterThan(5);
    expect(created.filter((name) => !documented.includes(name))).toEqual([]);
  });
});

describe('download my data', () => {
  beforeEach(() => localStorage.clear());

  it('holds the SignalRange rows of this player from every table', async () => {
    const db = filled();
    localStorage.setItem('signalrange.c3.quizHistory.v1', '[1]');
    localStorage.setItem('sb-auth', 'secret');
    const file = await exportAccountData(db.client, ME);

    expect(Object.keys(file.tables)).toEqual(ACCOUNT_TABLES.map((t) => t.name));
    for (const rows of Object.values(file.tables)) for (const row of rows) expect(row.user_id).toBe(ME);
    for (const { name, via } of ACCOUNT_TABLES) if (via === 'rows') expect(file.tables[name].map((r) => r.id)).toEqual([1]);
    expect(file.notIncluded).toEqual([]);
    expect(file.browser).toEqual({ 'signalrange.c3.quizHistory.v1': '[1]' });
    expect(JSON.stringify(file)).not.toContain('secret');
  });

  it('reads more than one page', async () => {
    const db = filled();
    db.rows.set(
      'checkpoints',
      Array.from({ length: 60 }, (_, id) => ({ id, user_id: ME, app_id: 'signalrange' }))
    );
    expect((await exportAccountData(db.client, ME)).tables['public.checkpoints']).toHaveLength(60);
  });

  it('names what is missing while the migration is not applied', async () => {
    const db = filled();
    db.isMigrated = false;
    const file = await exportAccountData(db.client, ME);
    expect(file.notIncluded).toEqual(ACCOUNT_TABLES.filter((t) => t.needsMigration).map((t) => t.name));
    expect(file.tables['public.user_achievements']).toBeUndefined();
    expect(file.tables['public.checkpoints']).toHaveLength(1);
  });

  it('makes no file when a table cannot be read', async () => {
    const db = filled();
    db.failing.add('scenario_progress');
    await expect(exportAccountData(db.client, ME)).rejects.toThrow('offline');
  });
});

describe('delete my SignalRange data', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('__APP_STORE__', '{}');
  });

  it('removes only the SignalRange rows of this player, and asks only for listed tables', async () => {
    const db = filled();
    await deleteAccountData(db.client, ME);
    for (const { name, via, keptBecause } of ACCOUNT_TABLES) {
      const ids = db.rows.get(bare(name))!.map((r) => r.id);
      const left = via === 'rows' ? [2, 3] : [3];
      expect(ids, name).toEqual(keptBecause ? [1, 2, 3] : left);
    }
    expect(db.asked.every((table) => ACCOUNT_TABLES.some((t) => bare(t.name) === table))).toBe(true);
    expect(localStorage.length).toBe(0);
  });

  it('changes nothing while the migration is not applied', async () => {
    const db = filled();
    db.isMigrated = false;
    await expect(deleteAccountData(db.client, ME)).rejects.toBeInstanceOf(AccountDataNotReadyError);
    expect(db.rows.get('checkpoints')).toHaveLength(3);
    expect(localStorage.length).toBe(1);
  });

  it('reports a table that kept its rows without an error, and keeps the copies in the browser', async () => {
    const db = filled();
    db.undeletable.add('user_app_summary');
    await expect(deleteAccountData(db.client, ME)).rejects.toThrow('public.user_app_summary');
    expect(localStorage.length).toBe(1);
  });
});

describe('what is saved in the browser', () => {
  it('is found for this player and this device, without the sign-in or the saves of another player', () => {
    localStorage.clear();
    const mine = [
      '__APP_STORE__',
      '__SR_AUDIO__',
      '__SR_DISPLAY__',
      '__SR_ACHIEVEMENT_STYLE__',
      'signalrange.c3.quizHistory.v1',
      'signalrange.partMenuHint',
      'signalrange:campaign-document:nats',
      'signalrange:campaign-referral:1',
      'signal-range:level-editor:copied',
      `signalrange.checkpoint.v1:${ME}:nats-1`,
      `signalrange.records.v1:${ME}:nats-1`,
    ];
    const others = ['sb-auth', 'sb-auth-token', 'keeptrack-settings', `signalrange.checkpoint.v1:${OTHER}:nats-1`, `signalrange.records.v1:${ME}2:nats-1`];
    for (const key of [...mine, ...others]) localStorage.setItem(key, '1');
    expect(browserKeys(ME).sort()).toEqual(mine.sort());
  });

  it('comes from known files: check the key of a new one against browserKeys, then add the file here', () => {
    const files = execFileSync('git', ['grep', '-l', 'localStorage.setItem(', '--', 'src/*.ts'], { encoding: 'utf8' }).trim().split('\n');
    expect(files.sort()).toEqual([
      'src/game-menu/display-preferences.ts',
      'src/graphics/auto-quality.ts',
      'src/ham/quiz/quiz-history.ts',
      'src/logging/error-reporter.ts',
      'src/onboarding/first-run.ts',
      'src/release-notes/whats-new.ts',
      'src/scenarios/campaign-document-store.ts',
      'src/scoring/mission-records.ts',
      'src/site3d/editor/editor.ts',
      'src/site3d/interaction/menu.ts',
      'src/sound/audio-preferences.ts',
      'src/sync/local-storage-provider.ts',
      'src/user-account/achievement-toast.ts',
      'src/user-account/checkpoint-recovery.ts',
      'src/user-account/supabase-client.ts',
    ]);
  });
});
