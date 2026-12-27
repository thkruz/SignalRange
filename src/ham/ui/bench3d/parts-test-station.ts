/**
 * @file parts-test-station - A developer's station with every real part of the receive bench
 * @description On a local server, `?bench=parts` puts it in place of a mission's station, so the parts and the antenna
 * places can be tried without a mission. `?bench=dipoles` puts out the two mission dipoles instead.
 */

import type { HamStationConfig } from '@app/ham/ham-station-config';

/** Read once at load: the router drops the query later */
const asked = typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/u.test(location.hostname) ? new URLSearchParams(location.search).get('bench') : null;

export function partsTestStation(base: HamStationConfig): HamStationConfig {
  const bench = { location: 'bench' } as const;

  return {
    ...base,
    bench3d: 'shack',
    build: undefined,
    faults: [],
    devices: [
      { ...bench, id: 'laptop', kind: 'laptop', label: 'Laptop', powered: true },
      { ...bench, id: 'sdr', kind: 'sdr', label: 'USB SDR receiver', profileId: 'usb-sdr', powered: true },
      { ...bench, id: 'wideband', kind: 'sdr', label: 'Wideband receiver', profileId: 'wideband-sdr' },
      { ...bench, id: 'usb-lead', kind: 'usb-cable', label: 'USB cable' },
      { ...bench, id: 'load', kind: 'termination', label: 'Termination' },
      { ...bench, id: 'pad', kind: 'attenuator', label: '30 dB pad' },
      { ...bench, id: 'sma-bnc', kind: 'adapter', label: 'SMA adapter', adapter: { a: { family: 'SMA', gender: 'plug' }, b: { family: 'BNC', gender: 'jack' } } },
      {
        ...bench,
        id: 'lead',
        kind: 'coax',
        label: 'SMA lead',
        coax: { type: 'rg58', length: 3, unit: 'm', endA: { family: 'SMA', gender: 'plug' }, endB: { family: 'SMA', gender: 'jack' } },
      },
      { ...bench, id: 'whips', kind: 'antenna', label: 'Telescopic antenna', antenna: { kind: 'adjustable-dipole' }, connector: { family: 'SMA', gender: 'plug' } },
    ],
    connections: [
      { id: 'sdr.usb~laptop.usb1', a: { deviceId: 'sdr', portId: 'usb' }, b: { deviceId: 'laptop', portId: 'usb1' }, seated: true },
      { id: 'lead-laptop', a: { deviceId: 'usb-lead', portId: 'a' }, b: { deviceId: 'laptop', portId: 'usb2' }, seated: true },
      { id: 'lead-wideband', a: { deviceId: 'usb-lead', portId: 'b' }, b: { deviceId: 'wideband', portId: 'usb' }, seated: true },
      { id: 'lead-sdr', a: { deviceId: 'lead', portId: 'a' }, b: { deviceId: 'sdr', portId: 'ant' }, seated: true },
      { id: 'lead-ant', a: { deviceId: 'lead', portId: 'b' }, b: { deviceId: 'whips', portId: 'in' }, seated: true },
    ],
  };
}

export function dipoleTestStation(base: HamStationConfig): HamStationConfig {
  const dipole = { location: 'bench', kind: 'antenna' } as const;

  return {
    ...partsTestStation(base),
    devices: [
      { location: 'bench', id: 'laptop', kind: 'laptop', label: 'Laptop', powered: true },
      { ...dipole, id: 'dipole-050', label: 'Dipole, 0.5 m elements', antenna: { kind: 'adjustable-dipole', overrides: { elementLengthsM: [0.5, 0.5] } } },
      { ...dipole, id: 'dipole-080', label: 'Dipole, 0.8 m elements', antenna: { kind: 'adjustable-dipole', overrides: { elementLengthsM: [0.8, 0.8] } } },
    ],
    connections: [],
  };
}

// A Map: with an object, an address with `toString` would find a method that every object has
const TEST_STATIONS = new Map([
  ['parts', partsTestStation],
  ['dipoles', dipoleTestStation],
]);

/** The station to start: the mission's own, unless a test station was asked for */
export const withTestStation = (config: HamStationConfig): HamStationConfig => TEST_STATIONS.get(asked ?? '')?.(config) ?? config;
