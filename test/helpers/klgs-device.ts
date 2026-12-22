import { Agc, Buc, Coupler, type EquipmentContext, Gpsdo, Hpa, IfFilter, Lnb, NotchFilter, Omt, preAgcNoiseMw, RfFrontEnd, type RfFrontEndSnapshot } from '@klgs/equipment';
import { ReferenceDisturbances } from '../../src/equipment/rf-front-end/gpsdo-module/reference-disturbance';
import { RFFrontEndCore } from '../../src/equipment/rf-front-end/rf-front-end-core';
import { Rng } from '../../src/simulation/rng';
import { SimClock } from '../../src/simulation/sim-clock';

const context: EquipmentContext = {
  clock: { runMs: () => SimClock.runMs(), nowMs: () => SimClock.nowMs() },
  random: (name) => ({
    next: () => Rng.stream(name).next(),
    uniform: (min, max) => Rng.stream(name).uniform(min, max),
    gaussian: () => Rng.stream(name).gaussian(),
  }),
};

type Key = 'omt' | 'buc' | 'hpa' | 'lnb' | 'filter' | 'notchFilter' | 'agc' | 'coupler' | 'gpsdo';

/**
 * Gives a hand-made front end the klgs equipment the module adapters read. Pass the state of the module under test:
 * the device holds that object.
 */
export function withKlgsDevice<T extends object>(mock: T, states: Partial<Record<Key, object>> = {}): T {
  const defaults = {
    omt: Omt.defaultState(),
    buc: Buc.defaultState(),
    hpa: Hpa.defaultState(),
    lnb: Lnb.defaultState(),
    filter: IfFilter.defaultState(),
    notchFilter: NotchFilter.defaultState(),
    agc: Agc.defaultState(),
    coupler: Coupler.defaultState(),
    gpsdo: Gpsdo.defaultState(),
  };
  const saved = Object.fromEntries(Object.entries(defaults).map(([key, state]) => [key, { state: { ...state, ...states[key as Key] } }]));
  const device = new RfFrontEnd(context, { ...saved, cables: {}, links: null } as unknown as RfFrontEndSnapshot);
  return Object.assign(mock, { device, modemCarriers: RFFrontEndCore.prototype.modemCarriers });
}

/**
 * Steps the one device behind a module with the module's own `inputSignals`, which tests replace, and what the rest of
 * the front end says around it.
 */
export function stepModule(module: { inputSignals?: unknown[]; afterStep(): void }): void {
  // biome-ignore lint/suspicious/noExplicitAny: test access to the module's front end and device
  const { rfFrontEnd_: fe, device_: device } = module as any;
  const reference = {
    ...(fe.gpsdoModule?.get10MhzOutput() ?? { isPresent: true, isWarmedUp: true }),
    fractionalFrequencyError: fe.gpsdoModule?.fractionalFrequencyError?.() ?? 0,
  };
  const bucState = fe.bucModule?.state ?? fe.device.buc.state;
  if (device instanceof Buc) {
    device.update({ carriers: fe.modemCarriers(false), cableLossDb: fe.cableLossDb('txIf'), reference });
  } else if (device instanceof Hpa) {
    device.update({
      carriers: fe.bucModule.outputSignals,
      cableLossDb: fe.cableLossDb('bucToHpa'),
      isBucPowered: bucState.isPowered,
      isBucMuted: bucState.isMuted,
      isBucLoopback: bucState.isLoopback,
    });
  } else if (device instanceof Lnb) {
    // biome-ignore lint/suspicious/noExplicitAny: spied getter
    const rfCarriers = (module as any).rxSignalsIn;
    device.update({ rfCarriers, loopbackCarriers: [], reference, isSupplyPowered: true, ifCableLossDb: fe.cableLossDb('rxIf') });
  } else if (device instanceof IfFilter) {
    device.update({ carriers: module.inputSignals as never, loopbackCarriers: [] });
  } else if (device instanceof NotchFilter) {
    device.update({ carriers: module.inputSignals as never });
  } else if (device instanceof Agc) {
    device.update({
      carriers: module.inputSignals as never,
      noiseMw: preAgcNoiseMw(fe.device.pathState()),
      isInputPowered: fe.device.lnb.state.isPowered && fe.device.filter.state.isPowered,
      isRepositioning: fe.antenna?.isRepositioning ?? false,
    });
  } else if (device instanceof Gpsdo) {
    const disturbance = ReferenceDisturbances.forStation(fe.groundStationId ?? null);
    device.beginStep({ disturbance });
    device.update({ disturbance });
  }
  module.afterStep();
}
