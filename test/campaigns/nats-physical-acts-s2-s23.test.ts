import { describe, expect, it } from 'vitest';
import { scenario2Data } from '../../src/campaigns/nats/scenario2';
import { scenario23Data } from '../../src/campaigns/nats/scenario23';
import { needsRoom, roomControls } from '../../src/site3d/station/room-controls';

const step = (data: typeof scenario2Data, id: string) => data.objectives!.find((o) => o.id === id)!;
const rows = (data: typeof scenario2Data, id: string) => step(data, id).conditions.map((c) => [c.type, c.params?.part ?? c.params?.control ?? null]);

describe('NATS S2 and S23, the steps at the rack', () => {
  it('S2 makes the amplifier safe at the rack and gives control back before it is powered again', () => {
    expect(rows(scenario2Data, 'verify-rf-chain-shutdown-quiz')).toEqual([
      ['status-check', null],
      ['unit-read', 'hpa.A'],
      ['hpa-control-set', 'local'],
      ['status-check', null],
    ]);
    expect(rows(scenario2Data, 'power-on-hpa')[0]).toEqual(['hpa-control-set', 'remote']);
    expect(needsRoom(scenario2Data.objectives!)).toBe(true);
  });

  it('S23 reads the ACU between the feasibility question and the repair', () => {
    const read = step(scenario23Data, 'read-the-acu-panel');
    expect(read.prerequisiteObjectiveIds).toEqual(['geo-feasibility-quiz']);
    expect(step(scenario23Data, 'it-coordination-quiz').prerequisiteObjectiveIds).toEqual(['read-the-acu-panel']);
    expect(rows(scenario23Data, 'read-the-acu-panel')[0]).toEqual(['unit-read', 'acu']);
    expect(read.failWhen).toMatchObject({ type: 'equipment-not-powered', params: { equipment: 'antenna' } });
  });

  it('the ACU switch works during that step only', () => {
    let toggled = 0;
    const station = { antennas: [{ state: { isPowered: true }, handlePowerToggle: () => toggled++ }], rfFrontEnds: [] };
    const read = step(scenario23Data, 'read-the-acu-panel');
    const at = (objective: typeof read) => roomControls(station as never, () => [{ objective, isActive: true, isCompleted: false, isFailed: false }] as never);
    at(step(scenario23Data, 'it-coordination-quiz')).press('acu-power');
    expect(toggled).toBe(0);
    at(read).press('acu-power');
    expect(toggled).toBe(1);
  });
});
