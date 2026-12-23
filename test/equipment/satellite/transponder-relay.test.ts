/**
 * Satellite relay through the phase 19.3 transponder: what reaches a
 * transponder, what it relays, and two stations on one carrier.
 */

import { Satellite, type TransponderConfig } from '@app/equipment/satellite/satellite';
import { fluxToIsoPowerDbm, outputBackoffDb } from '@app/equipment/satellite/transponder-model';
import { SignalOrigin } from '@app/signal-origin';
import { gasAttenuationDb } from '@app/simulation/gas-loss';
import { geoLookAngles } from '@app/simulation/geo-geometry';
import { SimClock } from '@app/simulation/sim-clock';
import type { dBi, dBm, FECType, Hertz, ModulationType, RfFrequency, RfSignal } from '@app/types';
import type { Degrees } from 'ootk';

const UPLINK_HZ = 5943e6;
const SFD = -88;

const carrier = (over: Partial<RfSignal> = {}): RfSignal => ({
  signalId: 'c',
  serverId: 1,
  noradId: 1,
  frequency: UPLINK_HZ as RfFrequency,
  power: 0 as dBm,
  bandwidth: 36e6 as Hertz,
  modulation: 'QPSK' as ModulationType,
  fec: '3/4' as FECType,
  polarization: 'H',
  feed: '',
  isDegraded: false,
  origin: SignalOrigin.ANTENNA_TX,
  noiseFloor: null,
  gainInPath: 0 as dBi,
  ...over,
});

/** The isotropic input that sits `iboDb` under single-carrier saturation */
const isoAt = (iboDb: number): dBm => (fluxToIsoPowerDbm(SFD, UPLINK_HZ) - iboDb) as dBm;

function makeSat(external: RfSignal[] = [], physics: TransponderConfig['physics'] = {}, lookAnglesFrom?: { latitude: number; longitude: number }): Satellite {
  const sat = new Satellite('TEST', 1, external, [], {
    az: 180 as Degrees,
    el: 40 as Degrees,
    rotation: 0 as Degrees,
    lookAnglesFrom,
    frequencyOffset: 2.225e9 as Hertz,
    degradationConfig: { randomDropout: false },
    transponderConfigs: [
      {
        id: 'TP-1',
        uplinkCenterFrequency: UPLINK_HZ as RfFrequency,
        bandwidth: 36e6 as Hertz,
        frequencyOffset: 2.225e9 as Hertz,
        polarization: 'H',
        physics: { sfdDbwM2: SFD, gOverTDbK: 0, satEirpDbw: 30, amplifier: 'twta', gainMode: 'fgm', ...physics },
      },
    ],
  });
  return sat;
}

const relayed = (sat: Satellite) => sat.txSignal.filter((s) => s.upstreamCn0DbHz !== undefined);

describe('transponder relay (phase 19.3)', () => {
  it('relays a ground uplink at saturated EIRP less the output back-off, translated and with its upstream C/N0', () => {
    const sat = makeSat();
    sat.rxSignal = [carrier({ power: isoAt(3) })];
    sat.update();

    const out = relayed(sat);
    expect(out).toHaveLength(1);
    expect(out[0].frequency).toBe(3718e6);
    expect(out[0].polarization).toBe('V');
    expect(out[0].power - 30).toBeCloseTo(30 - outputBackoffDb('twta', 3), 1);
    expect(out[0].upstreamCn0DbHz).toBeGreaterThan(90);
  });

  it('fixed gain passes an uplink fade through; ALC levels it while the fade is inside its range', () => {
    const fgm = makeSat();
    const alc = makeSat([], { gainMode: 'alc', alcOboDb: 1, alcRangeDb: 20 });
    for (const sat of [fgm, alc]) {
      sat.rxSignal = [carrier({ power: isoAt(3) })];
      sat.update();
    }
    const fgmClear = relayed(fgm)[0].power;
    const alcClear = relayed(alc)[0].power;

    for (const sat of [fgm, alc]) {
      sat.rxSignal = [carrier({ power: isoAt(13) })];
      sat.update();
    }
    expect(fgmClear - relayed(fgm)[0].power).toBeGreaterThan(5);
    // Held to within the share the (now larger) relayed uplink noise takes
    expect(Math.abs(alcClear - relayed(alc)[0].power)).toBeLessThan(0.2);
    // ...but the uplink C/N still pays the fade
    expect(relayed(alc)[0].upstreamCn0DbHz).toBeLessThan((relayed(fgm)[0].upstreamCn0DbHz as number) + 0.01);
  });

  it('a carrier under the uplink noise by more than 10 dB in its bandwidth loads the transponder but is not relayed', () => {
    const sat = makeSat();
    // k - G/T over 36 MHz is about -123 dBm at the isotropic plane
    sat.rxSignal = [carrier({ power: -140 as dBm })];
    sat.update();
    expect(relayed(sat)).toHaveLength(0);
    expect(sat.operatingPoint('TP-1')).not.toBeNull();
  });

  it("two stations radiating the same carrier are two carriers on one frequency: each is the other's co-channel interference (phase 27, DEV-XPDR-07 closed)", () => {
    const sat = makeSat();
    sat.rxSignal = [carrier({ power: isoAt(3) }), carrier({ power: isoAt(9) })];
    sat.update();
    const out = relayed(sat);
    expect(out.map((s) => s.signalId)).toEqual(['c', 'c#2']);
    // Both load the transponder: the total input is the two arrivals
    expect(sat.operatingPoint('TP-1')?.iboDb).toBeLessThan(3);
    // Same frequency, same bandwidth: C/I between them is their 6 dB power ratio
    expect(out[0].frequency).toBe(out[1].frequency);
    expect(out[0].power - out[1].power).toBeCloseTo(6, 0);
  });

  it('a sidelobe copy does not rename or unlock the main carrier: the strongest arrival keeps the bare id (Phase 32 D3, nats-r7-s04-F2)', () => {
    const sat = makeSat();
    // The weak sidelobe copy arrives first, the main carrier second
    sat.rxSignal = [carrier({ power: isoAt(30) }), carrier({ power: isoAt(3) })];
    sat.update();
    const out = relayed(sat);
    expect(out.map((s) => s.signalId)).toEqual(['c#2', 'c']);
    expect(out[1].power).toBeGreaterThan(out[0].power);

    // An arrival no transponder takes is not counted: the in-band carrier keeps its id
    sat.rxSignal = [carrier({ frequency: (UPLINK_HZ + 500e6) as RfFrequency, power: isoAt(0) }), carrier({ power: isoAt(3) })];
    sat.update();
    expect(relayed(sat).map((s) => s.signalId)).toEqual(['c']);
  });

  it('a break-before-make handover never has both on the air: the new arrival is the only carrier', () => {
    const sat = makeSat();
    sat.rxSignal = [carrier({ power: isoAt(3) })];
    sat.update();
    sat.rxSignal = [carrier({ power: isoAt(4) })];
    sat.update();
    expect(relayed(sat).map((s) => s.signalId)).toEqual(['c']);
  });

  it('authored uplinks are EIRP put through the free-space loss from the reference range', () => {
    const sat = makeSat([carrier({ signalId: 'composite', power: 100 as dBm, origin: SignalOrigin.SATELLITE_RX })]);
    sat.update();
    const rangeKm = sat.uplinkReferenceRangeKm();
    expect(rangeKm).toBeGreaterThan(37_000);
    expect(rangeKm).toBeLessThan(39_000);
    const fspl = 32.45 + 20 * Math.log10(rangeKm) + 20 * Math.log10(UPLINK_HZ / 1e6);
    const iboDb = sat.operatingPoint('TP-1')?.iboDb as number;
    expect(iboDb).toBeCloseTo(fluxToIsoPowerDbm(SFD, UPLINK_HZ) - (100 - fspl), 1);
  });

  it('two carriers share the output and make intermodulation', () => {
    const sat = makeSat();
    sat.rxSignal = [
      carrier({ signalId: 'a', power: isoAt(4), bandwidth: 10e6 as Hertz }),
      carrier({ signalId: 'b', frequency: (UPLINK_HZ + 15e6) as RfFrequency, power: isoAt(10), bandwidth: 10e6 as Hertz }),
    ];
    sat.update();
    const [a, b] = relayed(sat);
    expect(a.power - b.power).toBeCloseTo(6, 1);
    const point = sat.operatingPoint('TP-1');
    expect(point?.carrierToImDb).toBeGreaterThan(5);
    expect(point?.carrierToImDb).toBeLessThan(30);
    // IM rides on each carrier's upstream C/N0, below its thermal uplink C/N0
    expect(point?.carriers[0].upstreamCn0DbHz).toBeLessThan(point?.carriers[0].cn0UpDbHz as number);
  });

  it('the relayed carrier leaves the satellite at a steady power: fading belongs to the path', () => {
    const sat = makeSat();
    const powers: number[] = [];
    for (let s = 0; s < 60; s++) {
      sat.rxSignal = [carrier({ power: isoAt(3) })];
      sat.update();
      powers.push(relayed(sat)[0].power);
      SimClock.advanceRun(1000);
    }
    expect(new Set(powers).size).toBe(1);
  });
});

describe('third-party uplink gas loss', () => {
  const REFERENCE = { latitude: 40, longitude: -75 };
  const EMITTER = { latitude: 60, longitude: -110 };
  const eirpDbm = makeSat().uplinkEquivalentEirpDbm(carrier({ power: isoAt(20) }), 'H')!;

  const relayedPower = (over: Partial<RfSignal>, lookAnglesFrom?: typeof REFERENCE): number => {
    const sat = makeSat([carrier({ power: eirpDbm as dBm, ...over })], {}, lookAnglesFrom);
    sat.update();

    return relayed(sat)[0].power as number;
  };

  it('charges the loss at the elevation of the emitter, not of the reference station', () => {
    const sat = makeSat([], {}, REFERENCE);
    const elevationDeg = geoLookAngles(EMITTER, sat.slotLongitudeDeg!).el;
    const gasDb = gasAttenuationDb(UPLINK_HZ, elevationDeg);

    expect(sat.elevationFrom(EMITTER)).toBe(elevationDeg);
    expect(elevationDeg).toBeLessThan(sat.el as number);
    expect(gasDb).toBeGreaterThan(0);
    // Same as an emitter with no position and that much less EIRP
    expect(relayedPower({ emitterSite: EMITTER }, REFERENCE)).toBeCloseTo(relayedPower({ power: (eirpDbm - gasDb) as dBm }, REFERENCE), 9);
  });

  it('charges free space only when the emitter or the satellite has no known position', () => {
    expect(relayedPower({}, REFERENCE)).toBeCloseTo(relayedPower({}), 9);
    expect(relayedPower({ emitterSite: EMITTER })).toBeCloseTo(relayedPower({}), 9);
  });

  it('charges an emitter below the horizon the loss at 1 degree', () => {
    const farSide = { latitude: 0, longitude: 105 };

    expect(makeSat([], {}, REFERENCE).elevationFrom(farSide)).toBeLessThan(1);
    expect(relayedPower({ emitterSite: farSide }, REFERENCE)).toBeCloseTo(relayedPower({ power: (eirpDbm - gasAttenuationDb(UPLINK_HZ, 1)) as dBm }, REFERENCE), 9);
  });

  it('does not pass the emitter position on to the downlink', () => {
    const sat = makeSat([carrier({ power: eirpDbm as dBm, emitterSite: EMITTER })], {}, REFERENCE);
    sat.update();

    expect(relayed(sat)[0].emitterSite).toBeUndefined();
  });
});

describe('satellite interference flag (phase 51 FUND-DB-02)', () => {
  const withInterference = (on: boolean): Satellite => {
    const sat = makeSat();
    (sat as unknown as { degradationConfig: Record<string, unknown> }).degradationConfig.interference = on;
    (sat as unknown as { degradationConfig: Record<string, unknown> }).degradationConfig.interferencePower = 40;
    sat.rxSignal = [carrier({ power: isoAt(6) })];
    sat.update();

    return sat;
  };

  it('leaves the carrier power alone and radiates the interference as its own co-channel emission', () => {
    const clean = relayed(withInterference(false))[0];
    const sat = withInterference(true);
    const carrierOut = sat.txSignal.find((s) => s.signalId === clean.signalId)!;
    const interferer = sat.txSignal.find((s) => s.signalId === `${clean.signalId}~intf`);

    // C/(N+I): interference adds to the noise-plus-interference term at the receiver, never to C (Maral and Bousquet sec. 5.9)
    expect(carrierOut.power).toBeCloseTo(clean.power, 9);
    expect(interferer).toBeDefined();
    expect(interferer!.power).toBe(40);
    expect(interferer!.frequency).toBe(clean.frequency);
    expect(interferer!.bandwidth).toBe(clean.bandwidth);
  });
});
