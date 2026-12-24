import type { ObjectiveState } from '@app/objectives/objective-types';
import { LEAVE_IT, needsRoom, type RoomStep, roomControls, testRoomSteps } from '@app/site3d/station/room-controls';
import { afterEach, describe, expect, it, vi } from 'vitest';

const step = (conditions: object[], failWhen?: object): RoomStep => ({ conditions, failWhen }) as unknown as RoomStep;
const hpaStep = step([{ type: 'hpa-control-set', params: { control: 'local' } }]);
const acuOff = { type: 'equipment-not-powered', params: { equipment: 'antenna' } };
const acuStep = step([{ type: 'unit-read', params: { part: 'acu' } }], acuOff);
const active = (objective: RoomStep, more: object = {}): ObjectiveState => ({ objective, isActive: true, isCompleted: false, ...more }) as unknown as ObjectiveState;

describe('the working controls of the rooms', () => {
  const hpaModule = { isLocal: false, handleControlPlaceChange: vi.fn() };
  const antenna = { state: { isPowered: true }, handlePowerToggle: vi.fn() };
  const station = { antennas: [antenna], rfFrontEnds: [{ hpaModule }] } as unknown as Parameters<typeof roomControls>[0];
  let steps: ObjectiveState[] = [];
  const controls = roomControls(station, () => steps);

  afterEach(() => {
    vi.clearAllMocks();
    testRoomSteps.length = 0;
    steps = [];
  });

  it('are left alone unless an active step lists them', () => {
    for (const list of [[], [active(hpaStep, { isActive: false })], [active(hpaStep, { isCompleted: true })], [active(acuStep, { isFailed: true })]]) {
      steps = list;
      expect(controls.press('hpa-local')).toBe(LEAVE_IT);
      expect(controls.press('acu-power')).toBe(LEAVE_IT);
    }
    expect(hpaModule.handleControlPlaceChange).not.toHaveBeenCalled();
    expect(antenna.handlePowerToggle).not.toHaveBeenCalled();
  });

  it('call the simulation for the step that lists them', () => {
    steps = [active(hpaStep)];
    controls.press('hpa-local');
    controls.press('hpa-remote');
    expect(hpaModule.handleControlPlaceChange.mock.calls).toEqual([[true], [false]]);
    expect(controls.press('acu-power')).toBe(LEAVE_IT);
    steps = [active(acuStep)];
    controls.press('acu-power');
    expect(antenna.handlePowerToggle).toHaveBeenCalledTimes(1);
  });

  it('keep the ACU switch dead in a step that only asks for the antenna to be off', () => {
    steps = [active(step([acuOff])), active(step([], acuOff))];
    expect(controls.press('acu-power')).toBe(LEAVE_IT);
  });

  it('show as pressed what the equipment says', () => {
    expect([controls.isOn('hpa-local'), controls.isOn('hpa-remote'), controls.isOn('acu-power')]).toEqual([false, true, true]);
  });

  it('can be listed by a browser test', () => {
    testRoomSteps.push(hpaStep);
    expect(controls.press('hpa-local')).toBe('Amplifier control is Local.');
  });

  it('say whether a mission needs the rooms', () => {
    expect(needsRoom([step([{ type: 'antenna-locked' }])])).toBe(false);
    expect(needsRoom([acuStep])).toBe(true);
    expect(needsRoom([hpaStep])).toBe(true);
  });
});
