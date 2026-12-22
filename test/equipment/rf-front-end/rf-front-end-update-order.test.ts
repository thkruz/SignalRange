import type { Milliseconds } from 'ootk';
import { vi } from 'vitest';
import { AGCModuleCore } from '../../../src/equipment/rf-front-end/agc-module/agc-module-core';
import { BUCModuleCore } from '../../../src/equipment/rf-front-end/buc-module/buc-module-core';
import { CouplerModule } from '../../../src/equipment/rf-front-end/coupler-module/coupler-module';
import { IfFilterBankModuleCore } from '../../../src/equipment/rf-front-end/filter-module/filter-module-core';
import { GPSDOModuleCore } from '../../../src/equipment/rf-front-end/gpsdo-module/gpsdo-module-core';
import { HPAModuleCore } from '../../../src/equipment/rf-front-end/hpa-module/hpa-module-core';
import { LNBModuleCore } from '../../../src/equipment/rf-front-end/lnb-module/lnb-module-core';
import { NotchFilterModuleCore } from '../../../src/equipment/rf-front-end/notch-filter-module/notch-filter-module-core';
import { OMTModule } from '../../../src/equipment/rf-front-end/omt-module/omt-module';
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

  it('updates every module exactly once per UPDATE event, in signal order', () => {
    const calls: string[] = [];
    const modules = {
      omt: OMTModule,
      buc: BUCModuleCore,
      hpa: HPAModuleCore,
      lnb: LNBModuleCore,
      filter: IfFilterBankModuleCore,
      notch: NotchFilterModuleCore,
      agc: AGCModuleCore,
      coupler: CouplerModule,
      gpsdo: GPSDOModuleCore,
    };
    // Spy on the prototypes before construction: a subscription made in a constructor binds the method it finds then
    for (const [name, module] of Object.entries(modules)) {
      vi.spyOn(module.prototype, 'update').mockImplementation(() => {
        calls.push(name);
      });
    }
    createRFFrontEnd('test-root');

    EventBus.getInstance().emit(Events.UPDATE, FIXED_STEP_MS as Milliseconds);

    expect(calls).toEqual(Object.keys(modules));
  });
});
