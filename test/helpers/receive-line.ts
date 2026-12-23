import type { ReceiveLine } from '@klgs/equipment';
import { TapPoint } from '../../src/equipment/rf-front-end/coupler-module/tap-points';

/** Gives a hand-made front end the `receiveLine` a receiver reads, made from the mock's modules at each call. */
export function withReceiveLine<T extends object>(mock: T): T & { receiveLine(): ReceiveLine } {
  // biome-ignore lint/suspicious/noExplicitAny: the mocks have only the modules their tests need
  const fe = mock as any;
  return Object.assign(mock, {
    receiveLine: (): ReceiveLine => {
      const path = fe.couplerModule.signalPathManager;
      const filter = fe.filterModule?.state;
      const notch = fe.notchFilterModule?.state;
      return {
        carriers: fe.agcModule.outputSignals ?? [],
        noiseDbm: (bandwidthHz) => path.getNoiseFloorAt(TapPoint.RX_IF, bandwidthHz).noiseFloorNoGain + path.getTotalRxGain(),
        driveTargetDbm: fe.agcModule.state.targetLevel,
        filter: filter && {
          centerHz: filter.centerFrequency === undefined ? undefined : filter.centerFrequency * 1e6,
          bandwidthHz: filter.bandwidth * 1e6,
          order: filter.order,
        },
        notches: notch?.isPowered ? notch.notches.filter((n: { enabled: boolean }) => n.enabled) : [],
      };
    },
  });
}
