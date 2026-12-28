// @vitest-environment jsdom
import { SCENARIOS } from '@app/campaigns/scenario-list';
import { fillDialogTokens } from '@app/modal/dialog-tokens';
import { CampaignDocumentStore, canonicalEntriesOf } from '@app/scenarios/campaign-document-store';
import { beforeEach, describe, expect, it } from 'vitest';
import '../helpers/all-campaigns';

const EXPORT = '{{rec:nats-eu-scenario17/HH:MM svc-legacy: full station|02:26}}';

describe('times taken from an earlier record', () => {
  beforeEach(() => localStorage.clear());

  it('gives the time the player filed, and the sealed time without a record', () => {
    expect(fillDialogTokens(EXPORT)).toBe('02:26');
    CampaignDocumentStore.upsertRecord('nats-eu', {
      scenarioId: 'nats-eu-scenario17',
      number: 17,
      title: '',
      documentTitle: '',
      completedAt: '2027-04-12T03:00:00Z',
      entries: [{ section: 'Indicators', line: 'At 01:58 failed logins. 02:31 svc-legacy: full station configuration exported, flagged 02:34.' }],
      destroyedEvidence: [],
    });
    expect(fillDialogTokens(EXPORT)).toBe('02:31');
  });

  it('every time asked of an earlier record stands in that sealed record, with the same time', () => {
    let asked = 0;
    for (const scenario of SCENARIOS) {
      for (const [, id, pattern, fallback] of JSON.stringify(scenario).matchAll(/\{\{rec:([^/]+)\/([^}|]*)\|([^}]*)\}\}/gu)) {
        asked++;
        const lines = canonicalEntriesOf(SCENARIOS.find((s) => s.id === id) as never).map((e) => e.line);
        expect(
          lines.some((l) => l.includes(pattern.replace('HH:MM', fallback))),
          `${scenario.id}: ${pattern}`
        ).toBe(true);
      }
    }
    expect(asked).toBeGreaterThan(4);
  });

  it('a sealed record shows no unfilled token', () => {
    for (const scenario of SCENARIOS) for (const { line } of canonicalEntriesOf(scenario)) expect(line, scenario.id).not.toContain('{{');
  });
});
