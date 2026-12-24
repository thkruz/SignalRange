// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { s01Station } from '../../../../src/campaigns/ham-sdr/tech/s01-station';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import { BenchModel } from '../../../../src/ham/ui/bench/bench-model';
import { readBench } from '../../../../src/ham/ui/bench3d/bench-input';
import { BenchSpace, type BenchState, MAST_PIGTAIL } from '../../../../src/ham/ui/bench3d/bench-layout-3d';
import { drawCable } from '../../../../src/ham/ui/bench3d/bench-parts-3d';
import { partsTestStation } from '../../../../src/ham/ui/bench3d/parts-test-station';
import { openPlace } from '../../../../src/ham/ui/bench3d/places';
import { litLamps } from '../../../../src/ham/ui/bench3d/sdr-parts';
import { harness } from '../../manager/harness';

async function bench() {
  const { m } = harness(partsTestStation(structuredClone(s01Station)));
  const model = new BenchModel({ manager: m, act: (a) => m.act(a), feedback: () => undefined, journal: [] });
  model.sync();
  const place = await openPlace('shack');
  const space = new BenchSpace(place, BenchSpace.takenBy(place, readBench(model, m).parts));

  return { m, model, space, look: (): BenchState => space.layOut(readBench(model, m)) };
}

const away = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

afterEach(() => HamStationManager.destroy());

describe('the real parts on the 3D bench', () => {
  it('has a model for every part, and draws the USB cable as a cable', async () => {
    const { look } = await bench();
    const state = look();
    expect(Object.fromEntries(state.parts.map((p) => [p.id, p.model.model]))).toEqual({
      laptop: 'laptop',
      sdr: 'sdr-dongle',
      wideband: 'sdr-transceiver',
      load: 'sdr-terminator',
      pad: 'sdr-attenuator',
      'sma-bnc': 'sdr-sma-bnc',
      whips: 'antenna-kit',
    });
    expect(state.cables.map((c) => c.id).sort()).toEqual(['lead', 'usb-lead']);
    const usb = state.cables.find((c) => c.id === 'usb-lead');
    expect(usb?.plugs.map((p) => `${p.family} ${p.gender}`)).toEqual(['USB-A plug', 'USB-MICRO-B plug']);
  });

  it('seats the receiver in the laptop and both ends of each lead in their connectors', async () => {
    const { space, look } = await bench();
    const state = look();
    const usb = space.jackOf({ deviceId: 'sdr', portId: 'usb' });
    expect(away(usb?.at ?? [], space.jackOf({ deviceId: 'laptop', portId: 'usb1' })?.at ?? [])).toBeLessThan(1e-6);
    const [a, b] = state.cables.find((c) => c.id === 'usb-lead')?.plugs ?? [];
    expect(away(a.at, space.jackOf({ deviceId: 'laptop', portId: 'usb2' })?.at ?? [])).toBeLessThan(1e-6);
    expect(away(b.at, space.jackOf({ deviceId: 'wideband', portId: 'usb' })?.at ?? [])).toBeLessThan(1e-6);
  });

  it('can draw every cable and its ends', async () => {
    const { look } = await bench();
    for (const cable of look().cables) expect(drawCable(cable).plugs).toHaveLength(2);
  });

  it('moves the antenna to the place the simulation has it, and the lead with it', async () => {
    const { m, space, look } = await bench();
    const antenna = () => {
      const state = look();
      const part = state.parts.find((p) => p.id === 'whips');
      const plug = state.cables.find((c) => c.id === 'lead')?.plugs[1];
      expect(away(plug?.at ?? [], space.jackOf({ deviceId: 'whips', portId: 'in' })?.at ?? [])).toBeLessThan(1e-6);

      return { part, plug };
    };
    const first = antenna();
    expect(space.where('whips')).not.toBeNull();

    expect(m.act({ type: 'antenna.place', deviceId: 'whips', place: 'sill' }).ok).toBe(true);
    const sill = antenna();
    expect(sill.part?.at).toEqual([0.5, 1.04, -1.215]);
    expect(away(sill.plug?.at ?? [], first.plug?.at ?? [])).toBeGreaterThan(0.5);
    expect(space.where('whips')).toBeNull();

    expect(m.act({ type: 'antenna.place', deviceId: 'whips', place: 'mast' }).ok).toBe(true);
    const mast = antenna();
    // On the bracket at the side, under the top antenna and out from the 24 mm tube
    expect(mast.part?.seat?.[1]).toBeGreaterThan(2.45);
    expect(mast.part?.seat?.[1]).toBeLessThan(3.4);
    expect(away([mast.part?.seat?.[0] ?? 0, 0, mast.part?.seat?.[2] ?? 0], [1.5, 0, -6.5])).toBeGreaterThan(0.3);
    // The lead comes off the wall plate, not out of the mast
    expect(mast.plug?.at[1]).toBeLessThan(2);
    expect(MAST_PIGTAIL).toBeGreaterThan(0.05);
  });

  it('marks the three places only while the antenna is carried', async () => {
    const { m, model, space } = await bench();
    expect(space.layOut(readBench(model, m)).marks).toEqual([]);
    expect(space.layOut(readBench(model, m, ['bench', 'sill', 'mast'])).marks.map((x) => x.place)).toEqual(['bench', 'sill', 'mast']);
  });

  it('lights supply lamps with power and the receive lamp only while receiving', () => {
    expect(litLamps(false, true)).toEqual([]);
    expect(litLamps(true, false)).not.toContain('LED_RX');
    expect(litLamps(true, true)).toContain('LED_RX');
    expect(litLamps(true, true)).not.toContain('LED_TX');
  });
});
