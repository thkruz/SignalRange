/** The wideband SDR, the USB cable, the termination, the 30 dB pad, the antenna places and the refusals that protect an SDR */

import { antennaAt, evaluateWith } from '@app/ham/ham-conditions';
import type { HamStationConfig } from '@app/ham/ham-station-config';
import { HamStationManager } from '@app/ham/ham-station-manager';
import { antennaGainDbi, createAntenna } from '@app/ham/rf/antenna-model';
import { sdrUsbConnected } from '@app/ham/station/station-devices';
import { antennaLevels } from '@app/ham/station-antenna-levels';
import { afterEach, describe, expect, it } from 'vitest';
import { engineReceiver, loadEngineReceiver } from './helpers/engine-receiver';
import { baseConfig, type Harness, harness } from './manager/harness';

const config = (): HamStationConfig =>
  baseConfig({
    devices: [
      { id: 'laptop', kind: 'laptop', label: 'Laptop', location: 'bench', powered: true },
      { id: 'sdr', kind: 'sdr', label: 'Kruczek Labs wideband SDR', location: 'bench', profileId: 'wideband-sdr', powered: true, radio: { vfoMHz: 146.55, mode: 'FM' } },
      { id: 'usb', kind: 'usb-cable', label: 'USB cable', location: 'bench' },
      { id: 'pad', kind: 'attenuator', label: '30 dB pad', location: 'bench' },
      { id: 'term', kind: 'termination', label: '50 ohm termination', location: 'bench' },
      { id: 'sdr-ant', kind: 'antenna', label: 'Whip', location: 'bench', antenna: { kind: 'quarter-wave-vertical' }, connector: { family: 'SMA', gender: 'plug' } },
      { id: 'mobile', kind: 'mobile', label: 'Mobile radio', location: 'bench', profileId: 'dual-band-mobile', powered: true },
      {
        id: 'jumper',
        kind: 'coax',
        label: 'Jumper',
        location: 'bench',
        coax: { type: 'rg58', length: 1, unit: 'm', endA: { family: 'UHF', gender: 'plug' }, endB: { family: 'SMA', gender: 'plug' } },
      },
    ],
    connections: [],
  });

const link = (a: string, ap: string, b: string, bp: string) => ({ type: 'connect', a: { deviceId: a, portId: ap }, b: { deviceId: b, portId: bp } }) as const;
const level = (h: Harness): number =>
  antennaLevels(h.m, 'sdr', [{ id: 's', frequencyHz: 146_550_000, bearing: { azDeg: 90, elDeg: 0 }, polarization: 'vertical' }], 146_550_000, null).stationTermsDb.s as number;

afterEach(() => HamStationManager.destroy());

describe('the wideband SDR on the bench', () => {
  it('reaches the laptop through its Micro-B cable only', () => {
    const h = harness(config());
    expect(h.m.act(link('sdr', 'usb', 'laptop', 'usb1')).ok).toBe(false);
    h.actOk(link('usb', 'a', 'laptop', 'usb1'));
    h.actOk(link('sdr', 'usb', 'usb', 'b'));
    const devices = Object.fromEntries(['laptop', 'sdr', 'usb'].map((id) => [id, h.m.device(id)]));
    expect(sdrUsbConnected(devices as never, h.m.connections(), 'sdr')).toBe(true);
  });

  it('keeps the clock jacks capped', () => {
    const h = harness(config());
    expect(h.m.act(link('sdr', 'clk-in', 'sdr-ant', 'in'))).toMatchObject({ ok: false, refusal: 'covered' });
  });

  it('refuses every path from a transmitter, whichever end is joined last', () => {
    const h = harness(config());
    h.actOk(link('jumper', 'a', 'mobile', 'ant'));
    const direct = h.m.act(link('jumper', 'b', 'sdr', 'ant'));
    expect(direct).toMatchObject({ ok: false, refusal: 'tx-to-sdr' });
    expect(direct.message).toContain('-5 dBm');
    // Through the pad: the pad goes on the input, then the transmitter's cable is still refused
    h.actOk(link('pad', 'a', 'sdr', 'ant'));
    expect(h.m.act(link('jumper', 'b', 'pad', 'b'))).toMatchObject({ ok: false, refusal: 'tx-to-sdr' });
  });

  it('loses level with the antenna indoors, and the condition sees the move', () => {
    const h = harness(config());
    h.actOk(link('sdr-ant', 'in', 'sdr', 'ant'));
    const unplaced = level(h);
    h.actOk({ type: 'antenna.place', deviceId: 'sdr-ant', place: 'bench' });
    const bench = level(h);
    expect(evaluateWith(antennaAt('sdr-ant', 'sill'), h.m)).toBe(false);
    h.actOk({ type: 'antenna.place', deviceId: 'sdr-ant', place: 'sill' });
    expect(evaluateWith(antennaAt('sdr-ant', 'sill'), h.m)).toBe(true);
    expect(level(h) - bench).toBeCloseTo(7, 5);
    h.actOk({ type: 'antenna.place', deviceId: 'sdr-ant', place: 'mast' });
    expect(level(h)).toBeCloseTo(unplaced, 5);
  });

  it('drops the stations on a termination and takes 30 dB off through the pad', () => {
    const h = harness(config());
    h.actOk(link('sdr-ant', 'in', 'sdr', 'ant'));
    const direct = level(h);
    h.actOk({ type: 'disconnect', connectionId: h.m.connections()[0].id });
    h.actOk(link('pad', 'a', 'sdr', 'ant'));
    h.actOk(link('sdr-ant', 'in', 'pad', 'b'));
    expect(direct - level(h)).toBeGreaterThan(29);
    expect(direct - level(h)).toBeLessThan(31.5);
    for (const c of [...h.m.connections()]) h.actOk({ type: 'disconnect', connectionId: c.id });
    h.actOk(link('term', 'in', 'sdr', 'ant'));
    expect(direct - level(h)).toBeGreaterThan(40);
  });

  it('leaves an antenna with no place as it was', () => {
    const a = createAntenna('quarter-wave-vertical');
    expect(antennaGainDbi({ ...a, place: 'mast' }, 146, 0, 0)).toBe(antennaGainDbi(a, 146, 0, 0));
  });

  it('is measured by the engine receiver at 4 MS/s', async () => {
    await loadEngineReceiver();
    const h = harness(config());
    h.actOk(link('sdr-ant', 'in', 'sdr', 'ant'));
    const scene = { stations: [{ id: 'ref', kind: 'carrier', frequencyHz: 146_550_000, levelDbm: -70, deviationHz: 0, programmeOffsetS: 0 }] as never, ambient: false };
    const read = engineReceiver(h.m, { seed: 5, scene });
    const low = read('sdr');
    expect(low).toMatchObject({ radio: 'hackrf', lnaDb: 16, vgaDb: 16, sampleRateHz: 4_000_000 });
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { lnaDb: 24 } });
    expect((read('sdr')?.levelDbfs ?? 0) - (low?.levelDbfs ?? 0)).toBeGreaterThan(5);
  }, 60_000);

  it('takes a ppm correction', () => {
    const h = harness(config());
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { ppm: 1.5 } });
    expect(h.m.radio('sdr')?.ppm).toBe(1.5);
  });
});
