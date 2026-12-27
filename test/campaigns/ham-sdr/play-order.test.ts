import { CampaignManager } from '@app/campaigns/campaign-manager';
import type { CampaignData } from '@app/campaigns/campaign-types';
import { hamSdrCampaignData as campaignData } from '@app/campaigns/ham-sdr/campaign-data';
import { hamTechScenarios } from '@app/campaigns/ham-sdr/tech';
import { campaignScores } from '@app/campaigns/mission-progress';
import { findContinueMission } from '@app/game-menu/continue-mission';
import { selectionPhases } from '@app/pages/selection-phases';
import { campaignEpilogue, campaignFinale } from '@app/presentation/campaign-epilogue';
import { buildMissionDebrief } from '@app/scoring/mission-debrief';
import type { Checkpoint, ScenarioProgress } from '@app/user-account/types';
import { describe, expect, it } from 'vitest';
import { harness } from '../../ham/manager/harness';

const PREVIOUS_ORDER = ['s01', 'o02', 'o03', 'o04', 'o05', 'o06', 's05', 's02', 's03', 's04', 's06', 's07', 's08', 's09', 's11', 's10', 's12'];
const NEW_ORDER = ['s01', 'o02', 'o03', 'o04', 'o05', 'o06', 's05', 's02', 's08', 's03', 's04', 's06', 's07', 's09', 's11', 's10', 's12'];
/** What each mission asked for before version 2: first S1 to S12 by number, later with O2 and O3 beside them */
const OLD: Readonly<Record<string, string | null>> = {
  s01: null,
  o02: 's01',
  o03: 'o02',
  s02: 's01',
  s03: 's02',
  s04: 's03',
  s05: 's04',
  s06: 's05',
  s07: 's06',
  s08: 's07',
  s09: 's08',
  s10: 's09',
  s11: 's10',
  s12: 's11',
};

const short = (id: string): string => id.slice(-3);
const row = (name: string) =>
  ({
    scenarioId: hamTechScenarios.find((m) => short(m.id) === name)?.id,
    score: 100,
    completedAt: '2026-12-01T00:00:00Z',
    completedObjectives: [],
  }) as ScenarioProgress;
const openNow = (done: readonly string[]): string[] =>
  hamTechScenarios.filter((s) => (s.prerequisiteScenarioIds ?? []).every((id) => done.includes(short(id)))).map((s) => short(s.id));
const openBefore = (done: readonly string[]): string[] => Object.keys(OLD).filter((id) => OLD[id] === null || done.includes(OLD[id] ?? ''));

/** Every save the old order could make: some missions by number, and none, one or both of O2 and O3 */
const oldSaves = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].flatMap((n) => {
  const byNumber = Array.from({ length: n }, (_, i) => `s${String(i + 1).padStart(2, '0')}`);

  return (n === 0 ? [[]] : [[], ['o02'], ['o02', 'o03']]).map((opening) => [...byNumber, ...opening]);
});

describe('campaign 3 play order', () => {
  it('is receive, transmit, space, HF, with places numbered from 1', () => {
    expect(hamTechScenarios.map((s) => short(s.id))).toEqual(NEW_ORDER);
    expect(hamTechScenarios.map((s) => s.number)).toEqual(NEW_ORDER.map((_, i) => i + 1));
  });

  it('asks only for missions that come earlier', () => {
    for (const [i, s] of hamTechScenarios.entries()) {
      for (const id of s.prerequisiteScenarioIds ?? []) expect(NEW_ORDER.slice(0, i), s.id).toContain(short(id));
    }
  });

  it('opens the next mission when each one is finished in order', () => {
    for (const [i, id] of NEW_ORDER.entries()) expect(openNow(NEW_ORDER.slice(0, i))).toContain(id);
  });

  it.each(oldSaves.map((done) => [done.join(' ') || 'a new game', done] as const))('keeps open what was open with %s', (_, done) => {
    const open = openNow(done);
    for (const id of [...openBefore(done), ...done]) expect(open).toContain(id);
  });

  // Version 2 grew: first without O4 to O6, then with one more of them at a time
  it.each([3, 4, 5, 6])('keeps open what was open in version 2 with the opening missions up to O%i', (last) => {
    const order = PREVIOUS_ORDER.filter((id) => !id.startsWith('o') || Number(id.slice(1)) <= last);
    const asked: Readonly<Record<string, string>> = { s05: 's01', s02: 's01', s10: 's09' };
    for (let n = 0; n <= order.length; n++) {
      const done = order.slice(0, n);
      const before = order.filter((id, i) => i === 0 || done.includes(asked[id] ?? order[i - 1]));
      expect(openNow(done), done.join(' ')).toEqual(expect.arrayContaining(before));
    }
  });

  it('refuses actual transmit attempts in all nine sessions before the first contact', () => {
    const beforeContact = hamTechScenarios.slice(
      0,
      hamTechScenarios.findIndex((s) => s.id === 'ham-tech-s03')
    );
    expect(beforeContact).toHaveLength(9);
    for (const mission of beforeContact) {
      const cfg = mission.settings.hamStation!;
      const h = harness(cfg);
      h.advance(2);
      const before = h.m.getState().emSeq;
      for (const device of cfg.devices) {
        expect(h.actRefused({ type: 'ptt', deviceId: device.id, intent: { kind: 'test' } }).refusal, mission.id).toBe('receive-only');
      }
      expect(h.m.keyed()).toBeFalsy();
      expect(h.m.getState().emSeq).toBe(before);
    }
  });

  it('offers independent exercises without extending either completion track', () => {
    const rows = NEW_ORDER.map(row);
    for (const [parent, child] of [
      ['s03', 'ham-tech-contact'],
      ['s07', 'ham-tech-audio'],
    ]) {
      const parentRow = row(parent);
      const debrief = buildMissionDebrief([campaignData], 'ham-sdr', rows.slice(0, NEW_ORDER.indexOf(parent)), parentRow, null);
      expect(debrief.followUp?.id).toBe(child);
      const exercise = campaignData.scenarios.find((mission) => mission.id === child)!;
      expect(exercise.prerequisiteScenarioIds).toEqual([parentRow.scenarioId]);
      expect(exercise.objectives.reduce((total, obj) => total + obj.points, 0)).toBe(100);
      expect(campaignScores(campaignData, [...rows, { ...parentRow, scenarioId: child }])).toEqual(campaignScores(campaignData, rows));
    }
  });

  it.each(['ham-tech-contact', 'ham-tech-audio'])('resumes %s when it has the newest unfinished checkpoint', async (exercise) => {
    const saved = { savedAt: '2026-12-02', state: {} } as Checkpoint;
    const older = { ...saved, savedAt: '2026-12-01' };
    const next = await findContinueMission(
      NEW_ORDER.slice(0, 13).map(row),
      [campaignData],
      async (id) => id === exercise || id === 'ham-tech-s09',
      async (id) => (id === exercise ? saved : older)
    );
    expect(next?.mission.id).toBe(exercise);
    expect(next?.checkpoint).toBe(saved);
  });

  it('resumes a follow-up even after all 17 missions are complete', async () => {
    const next = await findContinueMission(
      NEW_ORDER.map(row),
      [campaignData],
      async (id) => id === 'ham-tech-contact',
      async () => ({ savedAt: '2026-12-02', state: {} }) as Checkpoint
    );
    expect(next?.mission.id).toBe('ham-tech-contact');
  });

  it('offers the main sequence even when shortcuts are open', async () => {
    expect(openNow(['s01'])).toEqual(expect.arrayContaining(['s05', 's02']));
    expect(openNow(['s01', 's02'])).toEqual(expect.arrayContaining(['s03', 's08']));
    for (let i = 0; i <= NEW_ORDER.length; i++) {
      const rows = NEW_ORDER.slice(0, i).map(row);
      const next = await findContinueMission(
        rows,
        [campaignData],
        async () => false,
        async () => null
      );
      expect(next?.mission.id).toBe(hamTechScenarios[i]?.id);
    }
  });

  it('guides an earlier S03 finisher to S08 and completes the main path in either order', async () => {
    const rows = [...NEW_ORDER.slice(0, 8), 's03'].map(row);
    const next = await findContinueMission(
      rows,
      [campaignData],
      async () => false,
      async () => null
    );
    expect(next?.mission.id).toBe('ham-tech-s08');
    expect(campaignEpilogue(campaignData, rows)).toBeUndefined();
    expect(buildMissionDebrief([campaignData], 'ham-sdr', rows, row('s08'), null).epilogue).toBeDefined();
  });

  it('names practice by picker title and keeps mission codes out of player text', () => {
    const ending = campaignEpilogue(
      campaignData,
      NEW_ORDER.map((id) => row(id))
    )!;
    for (const text of [campaignData.description, ending.record!.note]) {
      expect(text).toContain('Technician question pool');
      for (const mission of campaignData.scenarios.filter((s) => s.optionalPractice)) expect(text).toContain(mission.title);
    }
    for (const mission of hamTechScenarios.filter((s) => s.optionalPractice)) expect(ending.body).not.toContain(mission.title);
    // Ignore identifiers such as quiz keys S04-Q1, but check the text inside cards, dialogs and worksheets too.
    const codes: string[] = [];
    JSON.stringify([campaignData, ending], (_, value) => {
      if (typeof value === 'string' && /\b[SO]\d{2}\b(?!-)/u.test(value)) codes.push(value);
      return value;
    });
    expect(codes).toEqual([]);
  });

  it('counts each main ID once, keeps best scores and separates practice from completion', () => {
    const manager = CampaignManager.getInstance();
    if (!manager.getCampaign(campaignData.id)) manager.registerCampaign(campaignData);
    const rows = NEW_ORDER.map((name) => row(name));
    const main = rows.slice(0, 10);
    const ids = main.map((r) => r.scenarioId);
    expect(selectionPhases('ham-sdr', hamTechScenarios).map((p) => [p.title, p.scenarios.length])).toEqual([
      ['Main campaign', 10],
      ['Optional station practice', 7],
    ]);
    expect(campaignFinale(campaignData)?.id).toBe('ham-tech-s03');
    expect(campaignEpilogue(campaignData, [rows[9]])).toBeUndefined();

    expect(manager.getCampaignProgress('ham-sdr', [...ids.slice(0, 9), ids[0], rows[10].scenarioId])).toMatchObject({ isCompleted: false, completionPercentage: 90 });
    expect(manager.getCampaignProgress('ham-sdr', ids)).toMatchObject({ isCompleted: true, completionPercentage: 100, totalScenarios: 10 });
    expect(campaignScores(campaignData, main).practice.completed).toBe(0);
    const replay = buildMissionDebrief([campaignData], 'ham-sdr', main, { ...main[9], score: 10 }, { previous: 100, best: 150, completedAt: '2026-11-01' });
    expect(replay.epilogue?.facts).toContainEqual({ label: 'Main score', value: `${(1050).toLocaleString()} pts` });
    expect(campaignScores(campaignData, [...rows, { ...rows[0], score: 10 }])).toEqual({
      main: { completed: 10, total: 10, score: 1000 },
      practice: { completed: 7, total: 7, score: 700 },
    });
    for (let i = 0; i < rows.length; i++) {
      const debrief = buildMissionDebrief([campaignData], 'ham-sdr', rows.slice(0, i), rows[i], null);
      expect(debrief.nextMission?.id).toBe(rows[i + 1]?.scenarioId);
      expect(!!debrief.epilogue).toBe(i === 9);
    }
  });

  it.each(Object.keys(OLD))('offers to go on with %s, saved in the middle under the old order', async (id) => {
    const at = Object.keys(OLD).indexOf(id);
    const asked = id.startsWith('s') ? Object.keys(OLD).filter((s, i) => s.startsWith('s') && i < at) : Object.keys(OLD).slice(0, at);
    const mission = hamTechScenarios.find((s) => short(s.id) === id) as (typeof hamTechScenarios)[number];
    const idOf = (name: string): string => (hamTechScenarios.find((s) => short(s.id) === name) as typeof mission).id;
    const progress = asked.map((name) => ({ scenarioId: idOf(name), completedAt: '2026-11-01T00:00:00Z', score: 100 }) as unknown as ScenarioProgress);
    const campaign = { id: 'ham-sdr', scenarios: hamTechScenarios } as unknown as CampaignData;
    const checkpoint = { savedAt: '2026-11-02T00:00:00Z', state: { objectiveStates: [] } } as unknown as Checkpoint;
    const found = await findContinueMission(
      progress,
      [campaign],
      async (scenario) => scenario === mission.id,
      async () => checkpoint
    );

    expect(found?.mission.id).toBe(mission.id);
    expect(found?.checkpoint).toBe(checkpoint);
  });
});
