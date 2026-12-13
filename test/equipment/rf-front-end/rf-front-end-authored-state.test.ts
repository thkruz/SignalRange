/**
 * Building a front end must not write into the scenario's authored config (phase 51). The OMT stores its drawn
 * unit isolation in its state; with the authored object shared, each rebuild read the previous unit's isolation
 * as its base and compounded it (found through the plant C1 identity test after the polarization fix).
 */
import { createRFFrontEnd } from '@app/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '@app/events/event-bus';
import { Rng } from '@app/simulation/rng';
import { afterEach, expect, it } from 'vitest';

afterEach(() => {
  EventBus.destroy();
  document.body.innerHTML = '';
});

it('leaves the authored module state untouched, so two builds from one config draw the same unit', () => {
  const authored = { omt: { crossPolIsolation: 28.5 } } as unknown as Parameters<typeof createRFFrontEnd>[1];
  const build = () => {
    Rng.setSeed(1234);
    document.body.innerHTML = '<div id="fe-root"></div>';

    return createRFFrontEnd('fe-root', authored).omtModule.state.crossPolIsolation;
  };
  const first = build();
  const second = build();

  expect((authored as unknown as { omt: { crossPolIsolation: number } }).omt.crossPolIsolation).toBe(28.5);
  expect(second).toBe(first);
});
