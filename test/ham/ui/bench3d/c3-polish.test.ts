// @vitest-environment node
import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { s01Station } from '../../../../src/campaigns/ham-sdr/tech/s01-station';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import type { PortDef } from '../../../../src/ham/ham-types';
import { BenchModel } from '../../../../src/ham/ui/bench/bench-model';
import { readBench } from '../../../../src/ham/ui/bench3d/bench-input';
import { BenchSpace, TAG_SIZE } from '../../../../src/ham/ui/bench3d/bench-layout-3d';
import { modelFor } from '../../../../src/ham/ui/bench3d/bench-models';
import { PartsLibrary } from '../../../../src/ham/ui/bench3d/bench-parts-3d';
import { join, KIT, mateOf, partnerOf } from '../../../../src/ham/ui/bench3d/mates';
import { dipoleTestStation, partsTestStation } from '../../../../src/ham/ui/bench3d/parts-test-station';
import { openPlace } from '../../../../src/ham/ui/bench3d/places';
import { type AntennaSet, type DipolePose, dipoleHead, kitModel, plugModel } from '../../../../src/ham/ui/bench3d/sdr-parts';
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
  const dipole = (set: AntennaSet) => kitModel({ kind: 'antenna', antennaKind: 'adjustable-dipole', ports: [feed], ...set });

  it('is drawn as it is set, at any length', () => {
    for (const elementsM of [
      [0.05, 0.05],
      [0.49, 0.49],
      [0.5, 0.8],
      [2, 2],
    ]) {
      const found = dipole({ elementsM, orientation: 'horizontal', azDeg: 40 });
      expect(found?.dipole).toEqual({ elementsM, orientation: 'horizontal', azDeg: 40 });
      expect(found?.ports.map((p) => p.id)).toEqual(['in']);
    }
  });

  it('is held high enough to clear its foot when upright', () => {
    for (const lower of [0.1, 0.49, 0.73]) {
      expect(dipoleHead({ elementsM: [0.49, lower], orientation: 'vertical', azDeg: 0 }) - lower).toBeGreaterThan(0.06);
    }
    expect(dipoleHead({ elementsM: [0.73, 0.73], orientation: 'horizontal', azDeg: 0 })).toBe(0.4);
  });

  const drawn = (pose: DipolePose): THREE.Vector3 => {
    const model = dipole(pose);
    if (!model) throw new Error('no dipole');
    const group = new PartsLibrary().part('d', 'Dipole', modelFor({ kind: 'antenna', antennaKind: 'adjustable-dipole', ports: [feed], ...pose }, {}));

    return new THREE.Box3().setFromObject(group).getSize(new THREE.Vector3());
  };

  it('is as long as its elements, in the direction they point', () => {
    const elementsM = [0.49, 0.49] as const;
    expect(drawn({ elementsM, orientation: 'horizontal', azDeg: 90 }).x).toBeCloseTo(0.98, 2);
    expect(drawn({ elementsM, orientation: 'horizontal', azDeg: 0 }).z).toBeCloseTo(0.98, 2);
    const upright = drawn({ elementsM, orientation: 'vertical', azDeg: 0 });
    expect(upright.y).toBeCloseTo(0.07 + 0.98, 2);
    expect(upright.x).toBeLessThan(0.2);
  });

  it('stands clear of the walls whichever way it is turned, and goes to the sill only where its place counts', async () => {
    const { m } = harness(dipoleTestStation(structuredClone(s01Station)));
    const model = new BenchModel({ manager: m, act: (a) => m.act(a), feedback: () => undefined, journal: [] });
    model.sync();
    const place = await openPlace('shack');
    const space = new BenchSpace(place, BenchSpace.takenBy(place, readBench(model, m).parts));
    const at = () => space.layOut(readBench(model, m)).parts.find((p) => p.id === 'dipole-050')?.at ?? [0, 0, 0];
    for (const azDeg of [0, 45, 90, 135]) {
      m.act({ type: 'antenna.adjust', deviceId: 'dipole-050', orientation: 'horizontal', azDeg });
      const [x, , z] = at();
      const az = (azDeg * Math.PI) / 180;
      expect(z - 0.5 * Math.abs(Math.cos(az)), `${azDeg}`).toBeGreaterThan(place.antenna.walls.back);
      expect(Math.abs(x) + 0.5 * Math.abs(Math.sin(az)), `${azDeg}`).toBeLessThan(place.antenna.walls.side);
    }
    m.act({ type: 'antenna.place', deviceId: 'dipole-050', place: 'sill' });
    expect(at()).toEqual(place.antenna.sill);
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
    const { marks } = new BenchSpace(place, BenchSpace.takenBy(place, readBench(model, m).parts)).layOut(readBench(model, m, ['bench', 'sill', 'mast']));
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
