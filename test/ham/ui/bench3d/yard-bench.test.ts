import { afterEach, describe, expect, it } from 'vitest';
import { withYardEquipment, yardLayout, yardPlace } from '../../../../src/campaigns/ham-sdr/site3d/yard-place';
import { s07Station } from '../../../../src/campaigns/ham-sdr/tech/s07-station';
import { s10Station } from '../../../../src/campaigns/ham-sdr/tech/s10-station';
import { s11Station } from '../../../../src/campaigns/ham-sdr/tech/s11-station';
import { s12Station } from '../../../../src/campaigns/ham-sdr/tech/s12-station';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import type { HamStationConfig } from '../../../../src/ham/ham-types';
import { fixedLead } from '../../../../src/ham/ui/bench/closeup';
import { modelFor } from '../../../../src/ham/ui/bench3d/bench-models';
import { BenchView3d } from '../../../../src/ham/ui/bench3d/bench-view-3d';
import { mateOf } from '../../../../src/ham/ui/bench3d/mates';
import { openPlace } from '../../../../src/ham/ui/bench3d/places';
import { feedLine } from '../../../../src/site3d/cables/quick-form';
import { harness } from '../../manager/harness';

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
});

async function open(station: HamStationConfig) {
  const { m } = harness(structuredClone(station));
  const room = await openPlace(station.bench3d ?? 'shack');
  const models = m
    .devices()
    .map(
      (d) =>
        modelFor({ kind: d.kind, profileId: d.profileId, antennaKind: d.antenna?.kind, isOutside: m.config.outside3d?.includes(d.id), ports: m.ports(d.id) }, room.catalog).model
    );
  const place = { ...room, layout: room.equip(room.layout, models) };
  const view = new BenchView3d({ manager: m, act: (a: Parameters<typeof m.act>[0]) => m.act(a), feedback: () => undefined, journal: [] }, place);
  view.render();

  return { m, view, state: view.sceneState() };
}

describe('the yard', () => {
  it('puts out only the antenna of the mission, with what holds it up', () => {
    const added = (models: string[]) =>
      withYardEquipment(yardLayout, models)
        .items.slice(yardLayout.items.length)
        .map((i) => i.part);
    expect(added(['wire-dipole'])).toEqual(['equipment-wire-dipole', 'wire-post-1', 'wire-post-2']);
    expect(added(['yagi-sat'])).toEqual(['equipment-yagi-sat', 'tripod']);
    expect(added(['vertical-outdoor'])).toEqual(['equipment-vertical-outdoor', 'mast-raised']);
  });

  it('names a spot for every visit', () => {
    const known = new Set([...yardLayout.spots, ...yardPlace.spots].map((s) => s.id));
    expect(yardPlace.visits.map((v) => v.spot).filter((s) => !known.has(s))).toEqual([]);
  });

  it.each([
    ['s10', s10Station, 'hf-coax'],
    ['s11', s11Station, 'ant-coax'],
    ['s12', s12Station, 'feed'],
  ])('takes the feed line of %s from the antenna over the grass to the table', async (_id, station, cable) => {
    const { view, state } = await open(station);
    const line = state.cables.find((c) => c.id === cable);
    const points = line?.runs[0].points ?? [];
    expect(line?.isFeed).toBe(true);
    expect(Math.min(...points.map((p) => p[1]))).toBeLessThan(0.02);
    expect(Math.min(...points.map((p) => p[1]))).toBeGreaterThan(0);
    // Both ends are at the plugs, in the order of the plugs, and it has no jump
    expect(points[0].map((v, i) => Math.abs(v - (line?.plugs[0].at[i] ?? 9))).every((d) => d < 0.001)).toBe(true);
    expect(points[points.length - 1].map((v, i) => Math.abs(v - (line?.plugs[1].at[i] ?? 9))).every((d) => d < 0.001)).toBe(true);
    for (const [i, p] of points.slice(1).entries()) expect(Math.hypot(...p.map((v, k) => v - points[i][k]))).toBeLessThan(0.35);
    view.dispose();
  });

  it('draws the supply of the HF radio, which its station does not list', async () => {
    const { m, view, state } = await open(s10Station);
    const lead = state.cables.find((c) => c.id === 'fixed:hf:dc');
    expect(lead?.isFixed).toBe(true);
    expect(state.scenery.map((i) => i.part)).toContain('hf-battery');
    expect(m.config.devices.map((d) => d.id)).toEqual(['hf', 'hf-coax', 'hf-dipole']);
    view.dispose();
  });

  it('has the same connector on the satellite antenna as its station', () => {
    expect(mateOf('yagi-sat', 'FEED')?.type).toBe('uhf-jack');
  });

  it('points the satellite antenna up, with its connector on the lower end', async () => {
    const { view, state } = await open(s11Station);
    const yagi = state.parts.find((p) => p.id === 'yagi');
    const jack = view['space_'].jackOf({ deviceId: 'yagi', portId: 'in' });
    expect(yagi?.model.tilt).toBe(-35);
    expect((jack?.at[1] ?? 9) - (yagi?.at[1] ?? 0)).toBeLessThan(-0.05);
    expect(jack?.out[1]).toBeLessThan(-0.5);
    view.dispose();
  });
});

describe('leads and loose ends', () => {
  it('says that a fixed supply lead is in the connector', () => {
    const { m } = harness(structuredClone(s12Station));
    expect(fixedLead(m, 'mobile', 'dc')).toBe('fixed lead from 120 Wh battery and fused DC lead');
    expect(fixedLead(m, 'batt', 'dc-out')).toBe('fixed lead to Dual-band FM mobile');
    expect(fixedLead(m, 'mobile', 'ant')).toBeNull();
  });

  it.each([
    ['s07', s07Station],
    ['s12', s12Station],
  ])('lets the loose lines of %s lie beside what stands on the bench', async (_id, station) => {
    const { view, state } = await open(station);
    const top = view['space_'].height;
    const loose = state.cables.filter((c) => !c.isFixed && c.plugs.some((p) => p.pick.startsWith('port:')));
    expect(loose.length).toBeGreaterThan(0);
    for (const { id, runs, plugs } of loose) {
      const free = runs.flatMap((r) => r.points).filter((p) => plugs.every((e) => Math.hypot(p[0] - e.at[0], p[2] - e.at[2]) > 0.03));
      for (const { id: part, at, model } of state.parts.filter((p) => Math.abs(p.at[1] - top) < 0.05)) {
        const [w, h, d] = model.size;
        const over = free.filter((p) => Math.abs(p[0] - at[0]) < w / 2 && Math.abs(p[2] - at[2]) < d / 2 && p[1] < top + h + 0.03);
        expect(over.length, `${id} at ${part}`).toBe(0);
      }
    }
    view.dispose();
  });

  it('starts a feed line straight out of the antenna', () => {
    const line = feedLine(
      { at: [0, 3, 0], out: [0, -1, 0] },
      [
        [0, 1, 0],
        [0, 0.1, 1],
      ],
      { at: [0, 0.7, 2], out: [0, 0, -1] }
    );
    expect(line[0]).toEqual([0, 3, 0]);
    expect(line[5][1]).toBeLessThan(3);
    expect(Math.abs(line[5][0]) + Math.abs(line[5][2])).toBeLessThan(0.001);
  });
});
