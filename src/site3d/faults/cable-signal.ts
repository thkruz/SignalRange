/**
 * @file cable-signal - What the simulation puts on a cable, read at the connector that the signal comes out of
 * @description Only for connectors that the simulation has a level for. It makes nothing up for the others.
 */
import type { GroundStation } from '@app/assets/ground-station/ground-station';
import type { IfSignal } from '@app/types';
import type { PortSignal } from '@klgs/station-plan';
import { sumPowersDb } from '@rftk';
import type { PortRef } from '../layout/site-layout';

/** By the connector that a signal comes out of */
export type Signals = Readonly<Record<PortRef, PortSignal>>;

function ofCarriers(carriers: readonly IfSignal[]): PortSignal | undefined {
  if (carriers.length === 0) return undefined;
  const low = Math.min(...carriers.map((c) => c.frequency - c.bandwidth / 2));
  const high = Math.max(...carriers.map((c) => c.frequency + c.bandwidth / 2));

  return { signalClass: 'IF', levelDbm: sumPowersDb(carriers.map((c) => c.power)), frequencyMHz: [low / 1e6, high / 1e6] };
}

/** Undefined where nothing comes out now, or where the simulation has no level */
export function signalFrom({ rfFrontEnds: [frontEnd], transmitters }: GroundStation, port: PortRef): PortSignal | undefined {
  if (!frontEnd) return undefined;
  if (/^gpsdo\.A:(?:Optional )?10 MHz out/u.test(port)) {
    const { isPowered, output10MHzLevel } = frontEnd.device.gpsdo.state;

    return isPowered ? { signalClass: '10MHz', levelDbm: output10MHzLevel, frequencyMHz: [10, 10] } : undefined;
  }
  const modem = /^tx-modem\.(\d):Transmit IF out/u.exec(port)?.[1];
  if (modem) {
    const sent = transmitters.flatMap((tx) => tx.state.modems).find((m) => m.modem_number === Number(modem));

    return sent?.isTransmitting && !sent.isBooting && !sent.isFaulted ? ofCarriers([sent.ifSignal]) : undefined;
  }
  // The level holds the noise too, and the detector has no carriers to give a frequency range
  const { inputPower, outputPower } = frontEnd.device.agc.state;
  if (/^agc:Module \d output$/u.test(port)) return { signalClass: 'IF', levelDbm: outputPower };
  if (/^if-hybrid:Splitter output \d$/u.test(port)) return { signalClass: 'IF', levelDbm: inputPower };

  return port === 'if-hybrid:Combiner output' ? ofCarriers(frontEnd.modemCarriers(false)) : undefined;
}
