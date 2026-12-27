import { frontlineScenario7Data } from '@app/campaigns/frontline/scenario7';
import { frontlineScenario10Data } from '@app/campaigns/frontline/scenario10';
import { frontlineScenario12Data } from '@app/campaigns/frontline/scenario12';
import { frontlineScenario15Data } from '@app/campaigns/frontline/scenario15';
import { EventBus } from '@app/events/event-bus';
import { PhysicalPlantService } from '@app/physical/physical-plant-service';
import { Rng } from '@app/simulation/rng';
import { SimClock } from '@app/simulation/sim-clock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootScenario, tick } from './frontline-completion-support';

vi.mock('@app/simulation/simulation-manager', () => ({
  SimulationManager: {
    hasInstance: () => true,
    getInstance: () => ({ objectivesManager: { getObjectiveState: () => ({ isActive: true, isCompleted: false }) } }),
    destroy: () => undefined,
  },
}));

beforeEach(() => {
  SimClock.reset();
  Rng.setSeed(5);
});

afterEach(() => {
  PhysicalPlantService.destroy();
  EventBus.destroy();
});

describe.each([frontlineScenario7Data, frontlineScenario10Data, frontlineScenario12Data, frontlineScenario15Data])('$id request timing', (data) => {
  it('waits for filing, resumes the remaining delay and records exactly one later reply', () => {
    const svc = bootScenario(data);
    const ledger = svc.records!.equipment!;
    const { id, responseEventId, replyNotice, unitId } = ledger.requestConfigs()[0];
    const replies = (s: PhysicalPlantService) => s.evidence!.entries().filter((e) => e.source.eventId === responseEventId);
    tick(90);
    expect(replies(svc)).toHaveLength(0);
    expect(svc.events?.hasFired(responseEventId)).toBe(false);
    expect(ledger.noticeVersion(replyNotice!)).toBeNull();
    const original = ledger.getRecord(unitId);
    expect(ledger.submitCorrection(id).ok).toBe(true);
    const filed = ledger.getRequest(id)!.submittedAtS;
    tick(7);
    const saved = JSON.parse(JSON.stringify(svc.getState()));
    PhysicalPlantService.destroy();
    const again = bootScenario(data);
    again.restoreState(saved);
    const restored = again.records!.equipment!;
    const epoch = again.services?.getEpochs().event;
    tick(12);
    expect(restored.getRequest(id)?.status).toBe('pending');
    expect(restored.noticeVersion(replyNotice!)).toBeNull();
    expect(replies(again)).toHaveLength(0);
    tick(1);
    expect(restored.getRequest(id)).toMatchObject({ status: 'approved', decidedAtS: filed + 20 });
    expect(restored.noticeVersion(replyNotice!)).toBe(1);
    if (data.number !== 7) {
      expect(restored.getRecord(unitId)).toEqual(original);
      expect(again.services?.getEpochs().event).toBe(epoch);
    }
    expect(restored.isRead(replyNotice!)).toBe(false);
    restored.markRead(`${replyNotice}@1`);
    again.restoreState(JSON.parse(JSON.stringify(again.getState())));
    expect(restored.isRead(replyNotice!)).toBe(true);
    tick(3);
    expect(replies(again).map((e) => e.tS)).toEqual([filed + 20]);
  });

  it('honors a reply held before filing in an old save', () => {
    const svc = bootScenario(data);
    const ledger = svc.records!.equipment!;
    const { id, responseEventId, replyNotice } = ledger.requestConfigs()[0];
    const saved = JSON.parse(JSON.stringify(svc.getState()));
    saved.events.fired.push([responseEventId, 0]);
    saved.records.equipment.decisions.push([id, 'approved']);
    svc.restoreState(saved);
    expect(ledger.submitCorrection(id).ok).toBe(true);
    expect(ledger.getRequest(id)?.status).toBe('approved');
    expect(ledger.noticeVersion(replyNotice!)).toBe(1);
  });
});
