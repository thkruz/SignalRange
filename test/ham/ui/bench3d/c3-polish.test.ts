// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { s01Station } from '../../../../src/campaigns/ham-sdr/tech/s01-station';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import type { PortDef } from '../../../../src/ham/ham-types';
import { BenchModel } from '../../../../src/ham/ui/bench/bench-model';
import { readBench } from '../../../../src/ham/ui/bench3d/bench-input';
import { BenchSpace, TAG_SIZE } from '../../../../src/ham/ui/bench3d/bench-layout-3d';
import { join, KIT, mateOf, partnerOf } from '../../../../src/ham/ui/bench3d/mates';
import { dipoleTestStation, partsTestStation } from '../../../../src/ham/ui/bench3d/parts-test-station';
import { openPlace } from '../../../../src/ham/ui/bench3d/places';
import { KIT_MODELS, kitModel, plugModel } from '../../../../src/ham/ui/bench3d/sdr-parts';
import { standPose, viewProjection } from '../../../../src/site3d/interaction/camera';
import { projectPoint } from '../../../../src/site3d/interaction/projection';
import { harness } from '../../manager/harness';

const mate = (model: string, label: string) => {
  const found = mateOf(model, label);
  if (!found) throw new Error(`no ${label} on ${model}`);

  return found;
};

afterEach(() => HamStationManager.destroy());

describe('connectors of the bench models', () => {
  it.each([
    ['packet-interface', 'RADIO', 'ham-minidin-plug-end', 'DATA'],
    ['packet-interface', 'USB', 'ham-usb-b-plug-end', 'USB'],
    ['wire-dipole', 'Rope left', 'ham-rope-end', 'Clip'],
    ['portable-mast', 'Head', 'ham-mast-head', 'Pin'],
    ['ham-side-bracket', 'Mount', 'sdr-dipole-base', 'Mount'],
    ['ham-dipole-050', 'FEED', 'cal-open', 'OPEN'],
  ])('%s %s takes %s', (host, a, guest, b) => {
    const [on, goes] = [mate(host, a), mate(guest, b)];
    const joined = join(on, goes);
    expect(joined).toMatchObject({ ok: true, at: on.at });
    if (joined.ok) expect(joined.out.reduce((s, v, i) => s + v * on.out[i], 0)).toBeCloseTo(-1);
    // Either one can be the part that stands still
    expect(join(goes, on).ok).toBe(true);
  });

  it('refuses a wrong partner and names the right one', () => {
    expect(join(mate('packet-interface', 'USB'), mate('ham-minidin-plug-end', 'DATA'))).toEqual({
      ok: false,
      reason: 'The 6-pin mini-DIN plug does not fit the USB-B socket. The USB-B socket takes a USB-B plug.',
    });
    expect(join(mate('packet-interface', 'RADIO'), mate('ham-usb-b-plug-end', 'USB')).ok).toBe(false);
    expect(join(mate('wire-dipole', 'Rope left'), mate('ham-mast-head', 'Pin')).ok).toBe(false);
    expect(join(mate('portable-mast', 'Head'), mate('ham-rope-end', 'Clip')).ok).toBe(false);
    expect(join(mate('cal-open', 'OPEN'), mate('cal-short', 'SHORT')).ok).toBe(false);
    expect(join(mate('cal-open', 'OPEN'), { ...mate('cal-short', 'SHORT'), type: 'mystery' })).toMatchObject({ ok: false });
  });

  it('knows a partner for every connector it loads', () => {
    for (const [model, { mates }] of Object.entries(KIT)) for (const m of mates) expect(partnerOf(m.type), `${model} ${m.label}`).not.toBeNull();
    expect(plugModel('MINI-DIN-6', 'plug')).toBe('ham-minidin-plug-end');
  });
});

describe('the adjustable dipole of the missions', () => {
  const feed: PortDef = { id: 'in', label: 'Feed', family: 'UHF', gender: 'jack', role: 'rf' };
  const dipole = (elementsM: number[]) => kitModel({ kind: 'antenna', antennaKind: 'adjustable-dipole', elementsM, ports: [feed] });

  it('has a model at 0.5 m and at 0.8 m, of that length', () => {
    for (const m of [0.5, 0.8]) {
      const found = dipole([m, m]);
      expect(KIT[found?.model ?? '']?.size[0]).toBeCloseTo(2 * m, 3);
      expect(KIT_MODELS).toContain(found?.model);
      expect(found?.ports.map((p) => p.id)).toEqual(['in']);
    }
  });

  it('is what the station of the mission shows', () => {
    const { m } = harness(dipoleTestStation(structuredClone(s01Station)));
    const model = new BenchModel({ manager: m, act: (a) => m.act(a), feedback: () => undefined, journal: [] });
    model.sync();
    const shown = readBench(model, m).parts.map((p) => kitModel(p)?.model);
    expect(shown).toEqual(expect.arrayContaining(['ham-dipole-050', 'ham-dipole-080']));
  });

  it('has none at another length', () => {
    expect(dipole([0.65, 0.65])).toBeNull();
    expect(dipole([0.5, 0.8])).toBeNull();
  });
});

describe('the bench of the Radio shack', () => {
  const bench = () => {
    const { m } = harness(partsTestStation(structuredClone(s01Station)));
    const model = new BenchModel({ manager: m, act: (a) => m.act(a), feedback: () => undefined, journal: [] });
    model.sync();

    return { m, model };
  };

  it('offers no switch on parts that have none', () => {
    const { model } = bench();
    for (const id of ['load', 'pad', 'sma-bnc', 'usb-lead', 'lead', 'whips']) {
      expect(
        (model.thing(id)?.actions ?? []).map((a) => a.id),
        id
      ).not.toContain('power');
      expect(model.thing(id)?.state ?? '', id).not.toMatch(/switched/u);
    }
    expect(model.thing('laptop')?.actions.map((a) => a.id)).toContain('power');
  });

  it.each([
    [1366, 520],
    [1366, 768],
    [1920, 1080],
  ])('shows the whole name of the sill and bench marks at %i x %i', async (w, h) => {
    const { m, model } = bench();
    const place = await openPlace('shack');
    const { marks } = new BenchSpace(place, BenchSpace.takenBy(place, readBench(model, m).parts)).layOut(readBench(model, m, true));
    const spot = place.spots.find((s) => s.id === place.spot);
    if (!spot) throw new Error('no start');
    const view = viewProjection(standPose(spot.eye, spot.look, 60, w / h), w / h);
    for (const { at, tag, place: name } of marks.filter((k) => k.place !== 'mast')) {
      for (const side of [-1, 1]) {
        for (const edge of [-1, 1]) {
          const p = projectPoint(view, [at[0] + tag[0] + (side * TAG_SIZE[0]) / 2, at[1] + tag[1] + (edge * TAG_SIZE[1]) / 2, at[2]]);
          expect(p?.[0], name).toBeGreaterThan(0);
          expect(p?.[0], name).toBeLessThan(0.99);
          // Riley's note covers the top edge
          expect((p?.[1] ?? 0) * h, name).toBeGreaterThan(44);
          expect(p?.[1], name).toBeLessThan(0.99);
        }
      }
    }
  });
});
