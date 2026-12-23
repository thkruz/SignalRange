import { vi } from 'vitest';
import { EventBus } from '../../src/events/event-bus';
import { Events } from '../../src/events/events';
import type { Condition, Objective, ObjectiveState } from '../../src/objectives/objective-types';
import { ObjectivesManager } from '../../src/objectives/objectives-manager';
import { resetMissionClock } from '../../src/simulation/mission-clock';
import { RoomLog } from '../../src/site3d/station/room-log';

const frontEnd = { isHpaLocal: false };

vi.mock('../../src/simulation/simulation-manager', () => ({
  SimulationManager: { getInstance: () => ({ groundStations: [{ state: { id: 'VT-01' }, rfFrontEnds: [frontEnd] }], satellites: [] }) },
}));

const objective = (conditions: Condition[], rest: Partial<Objective> = {}): Objective => ({
  id: 'step',
  title: 'Step',
  description: '',
  groundStation: 'VT-01',
  conditions,
  ...rest,
});
const read = (params: Condition['params'] = {}, mustMaintain = false): Condition => ({
  type: 'unit-read',
  description: 'GPSDO A Read',
  mustMaintain,
  params: { part: 'gpsdo.A', ...params },
});
const control = (place?: 'local' | 'remote'): Condition => ({ type: 'hpa-control-set', description: 'HPA control', mustMaintain: true, params: { control: place } });
/** Never true, so the step stays open */
const never: Condition = { type: 'custom', description: 'never', mustMaintain: false, params: { evaluator: () => false } };

const wait = (seconds: number): void => {
  EventBus.getInstance().emit(Events.UPDATE, (seconds * 1000) as never);
};
const isTicked = (id = 'step', row = 0): boolean => ObjectivesManager.getInstance().getObjectiveState(id)?.conditionStates[row].isSatisfied ?? false;
const save = (): ObjectiveState[] => JSON.parse(JSON.stringify(ObjectivesManager.getInstance().getObjectiveStates()));

function reset(): void {
  ObjectivesManager.destroy();
  EventBus.destroy();
  resetMissionClock();
}

beforeEach(() => {
  reset();
  frontEnd.isHpaLocal = false;
});
afterEach(reset);

describe('unit-read', () => {
  it('counts after the default 3 seconds at the unit, not before', () => {
    ObjectivesManager.initialize([objective([read(), never])]);
    wait(10);
    expect(isTicked()).toBe(false);

    RoomLog.arrive('gpsdo.A');
    wait(2);
    expect(isTicked()).toBe(false);
    wait(1);
    expect(isTicked()).toBe(true);
  });

  it('starts over for a player who only passes by, and ignores other units', () => {
    ObjectivesManager.initialize([objective([read(), never])]);
    RoomLog.arrive('gpsdo.A');
    wait(2);
    RoomLog.arrive('hpa.A');
    wait(5);
    RoomLog.arrive('gpsdo.A');
    wait(2);
    RoomLog.leave();
    wait(5);

    expect(isTicked()).toBe(false);
  });

  it('uses the dwell the mission asks for', () => {
    ObjectivesManager.initialize([objective([read({ dwellSeconds: 6 }), never])]);
    RoomLog.arrive('gpsdo.A');
    wait(5);
    expect(isTicked()).toBe(false);
    wait(1);
    expect(isTicked()).toBe(true);
  });

  it('is not ticked by a visit from before the step', () => {
    ObjectivesManager.initialize([
      objective([{ ...never, params: { evaluator: () => frontEnd.isHpaLocal } }], { id: 'first' }),
      objective([read(), never], { prerequisiteObjectiveIds: ['first'] }),
    ]);
    RoomLog.arrive('gpsdo.A');
    wait(10);
    frontEnd.isHpaLocal = true;
    wait(1);
    expect(ObjectivesManager.getInstance().getObjectiveState('step')?.isActive).toBe(true);
    expect(isTicked()).toBe(false);

    wait(3);
    expect(isTicked()).toBe(true);
  });

  it('stays read after the player leaves, also on a mustMaintain row and after a checkpoint', () => {
    const objectives = [objective([read({}, true), never])];
    ObjectivesManager.initialize(objectives);
    RoomLog.arrive('gpsdo.A');
    wait(3);
    RoomLog.leave();
    wait(1);
    expect(isTicked()).toBe(true);

    const saved = save();
    ObjectivesManager.destroy();
    ObjectivesManager.initialize(objectives).restoreState(saved);
    wait(1);
    expect(isTicked()).toBe(true);
  });

  it('does not carry the player position into the next mission', () => {
    ObjectivesManager.initialize([objective([read(), never])]);
    RoomLog.arrive('gpsdo.A');
    ObjectivesManager.destroy();
    ObjectivesManager.initialize([objective([read(), never])]);
    wait(10);

    expect(isTicked()).toBe(false);
  });

  it('is never true without a part', () => {
    ObjectivesManager.initialize([objective([read({ part: undefined }), never])]);
    wait(10);
    expect(isTicked()).toBe(false);
  });
});

describe('hpa-control-set', () => {
  it.each([
    ['local', true],
    ['remote', false],
  ] as const)('ticks when the player sets %s and unticks when it is changed back', (place, isLocal) => {
    frontEnd.isHpaLocal = !isLocal;
    ObjectivesManager.initialize([objective([control(place), never])]);
    wait(1);
    expect(isTicked()).toBe(false);

    frontEnd.isHpaLocal = isLocal;
    wait(1);
    expect(isTicked()).toBe(true);

    frontEnd.isHpaLocal = !isLocal;
    wait(1);
    expect(isTicked()).toBe(false);
  });

  it.each(['local', 'remote'] as const)('%s is not true at the start of a mission that already stands that way', (place) => {
    frontEnd.isHpaLocal = place === 'local';
    ObjectivesManager.initialize([objective([control(place), never])]);
    wait(5);

    expect(isTicked()).toBe(false);
  });

  it('is never true without a control place', () => {
    ObjectivesManager.initialize([objective([control(), never])]);
    wait(1);
    frontEnd.isHpaLocal = true;
    wait(1);
    expect(isTicked()).toBe(false);
  });
});
