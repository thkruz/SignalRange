import { RfFrontEnd } from '@klgs/equipment';
import type { Milliseconds } from 'ootk';
import { vi } from 'vitest';
import { createRFFrontEnd } from '../../../src/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '../../../src/events/event-bus';
import { Events } from '../../../src/events/events';
import { FIXED_STEP_MS } from '../../../src/simulation/sim-clock';

describe('RF front end module update order', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="test-root"></div>';
    EventBus.getInstance().clear(Events.UPDATE);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    EventBus.getInstance().clear(Events.UPDATE);
    document.body.innerHTML = '';
  });

  it('steps the klgs front end once per UPDATE event, then lets every module react once', () => {
    const calls: string[] = [];
    const update = RfFrontEnd.prototype.update;
    vi.spyOn(RfFrontEnd.prototype, 'update').mockImplementation(function (this: RfFrontEnd, input) {
      calls.push('klgs');
      return update.call(this, input);
    });
    const rfFrontEnd = createRFFrontEnd('test-root');
    const modules = ['omt', 'buc', 'hpa', 'lnb', 'filter', 'notchFilter', 'agc', 'coupler', 'gpsdo'] as const;
    for (const name of modules) {
      vi.spyOn(rfFrontEnd[`${name}Module`], 'afterStep').mockImplementation(() => {
        calls.push(name);
      });
    }

    EventBus.getInstance().emit(Events.UPDATE, FIXED_STEP_MS as Milliseconds);

    expect(calls).toEqual(['klgs', ...modules]);
  });
});
