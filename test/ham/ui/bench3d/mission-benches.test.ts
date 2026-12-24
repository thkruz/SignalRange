import { afterEach, describe, expect, it } from 'vitest';
import { s02Station } from '../../../../src/campaigns/ham-sdr/tech/s02-station';
import { s03Station } from '../../../../src/campaigns/ham-sdr/tech/s03-station';
import { s04Station } from '../../../../src/campaigns/ham-sdr/tech/s04-station';
import { s05Station } from '../../../../src/campaigns/ham-sdr/tech/s05-station';
import { s06Station } from '../../../../src/campaigns/ham-sdr/tech/s06-station';
import { s07Station } from '../../../../src/campaigns/ham-sdr/tech/s07-station';
import { s08Station } from '../../../../src/campaigns/ham-sdr/tech/s08-station';
import { s09Station } from '../../../../src/campaigns/ham-sdr/tech/s09-station';
import { s10Station } from '../../../../src/campaigns/ham-sdr/tech/s10-station';
import { s11Station } from '../../../../src/campaigns/ham-sdr/tech/s11-station';
import { s12Station } from '../../../../src/campaigns/ham-sdr/tech/s12-station';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import type { HamStationConfig } from '../../../../src/ham/ham-types';
import { standHandhelds } from '../../../../src/ham/ui/bench3d/bench-host';
import { modelFor } from '../../../../src/ham/ui/bench3d/bench-models';
import { BenchView3d } from '../../../../src/ham/ui/bench3d/bench-view-3d';
import { openPlace } from '../../../../src/ham/ui/bench3d/places';
import { harness } from '../../manager/harness';

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
});

const CABLES: readonly string[] = ['coax', 'dc-lead'];
/** Pack contacts and the speaker jack are inside the handheld; nothing on the bench plugs into them */
const INSIDE: Readonly<Record<string, readonly string[]>> = { ht: ['batt', 'spk'], 'dmr-ht': ['batt'] };

/** Antennas that hang or stand away from the bench */
const AWAY: ReadonlySet<string> = new Set(['yagi-df', 'yagi-sat', 'wire-dipole', 'vertical-outdoor']);

describe.each([
  ['s02', s02Station, 'shack'],
  ['s03', s03Station, 'shack'],
  ['s04', s04Station, 'shack'],
  ['s05', s05Station, 'shack'],
  ['s06', s06Station, 'shack'],
  ['s07', s07Station, 'shack'],
  ['s08', s08Station, 'shack'],
  ['s09', s09Station, 'shack'],
  ['s10', s10Station, 'yard'],
  ['s11', s11Station, 'yard'],
  ['s12', s12Station, 'yard'],
] as const)('the 3D bench of %s', (_id, station: HamStationConfig, where) => {
  async function open() {
    const { m } = harness(structuredClone(station));
    const room = await openPlace(where);
    const models = m.devices().map((d) => {
      const part = {
        kind: d.kind,
        profileId: d.profileId,
        antennaKind: d.antenna?.kind,
        elementsM: d.antenna?.elementLengthsM,
        isOutside: m.config.outside3d?.includes(d.id),
        ports: m.ports(d.id),
      };

      return modelFor(part, room.catalog).model;
    });
    const place = { ...room, layout: room.equip(room.layout, models) };
    const ctx = { manager: m, act: (a: Parameters<typeof m.act>[0]) => m.act(a), feedback: () => undefined, journal: [] };
    const view = new BenchView3d(ctx, place);
    standHandhelds(view['model_'], m);
    view.render();

    return { m, view, state: view.sceneState(), place };
  }

  it('asks for its place', () => {
    expect(station.bench3d).toBe(where);
  });

  it('has a model and every connector of every device', async () => {
    const { m, view, state } = await open();
    const parts = m.devices().filter((d) => !CABLES.includes(d.kind) && !d.spare);
    expect(state.parts.map((p) => p.id).sort()).toEqual(parts.map((d) => d.id).sort());
    for (const p of state.parts) {
      expect(p.model.model, p.id).not.toBeNull();
      const wanted = m.ports(p.id).map((q) => q.id);
      expect(
        wanted.filter((q) => !p.model.ports.has(q)),
        p.id
      ).toEqual(INSIDE[p.id] ?? []);
    }
    view.dispose();
  });

  it('puts each joined pair together, connector to connector', async () => {
    const { m, view } = await open();
    const at = (e: { deviceId: string; portId: string }) => view['space_'].jackOf(e);
    for (const c of m.connections()) {
      const [a, b] = [at(c.a), at(c.b)];
      if (!a || !b || c.a.deviceId === 'laptop' || c.b.deviceId === 'laptop') continue;
      expect(Math.hypot(...a.at.map((v, i) => v - b.at[i])), c.id).toBeLessThan(0.004);
      expect(
        a.out.reduce((sum, v, i) => sum + v * b.out[i], 0),
        c.id
      ).toBeCloseTo(-1, 3);
    }
    view.dispose();
  });

  it('stands every part on the bench, clear of the others and of the things in the room', async () => {
    const { view, state, place } = await open();
    const seated = new Set(view['model_'].seats().keys());
    const turned = (size: readonly number[], yaw: number): [number, number] => (Math.round(yaw / 90) % 2 ? [size[2], size[0]] : [size[0], size[2]]);
    const boxes = [
      ...state.parts.filter((p) => !seated.has(p.id)).map((p) => ({ id: p.id, at: p.at, foot: turned(p.model.size, p.yaw) })),
      ...state.scenery
        .filter((i) => !i.on && Math.abs(i.at[1] - view['space_'].height) < 0.02)
        .map((i) => ({ id: i.part, at: i.at, foot: turned(place.catalog[i.model]?.size ?? [0, 0, 0], i.rot[1]) })),
    ];
    for (const [i, a] of boxes.entries()) {
      if (!state.parts.some((p) => p.id === a.id)) continue;
      const part = state.parts.find((p) => p.id === a.id);
      if (part?.model.isOutside || AWAY.has(part?.model.model ?? '')) continue;
      if (a.at[1] < 0.7) {
        // On the shelf under the bench, 0.72 m wide around x 0.5
        expect(a.at[1], a.id).toBeCloseTo(0.36, 3);
        expect(Math.abs(a.at[0] - 0.5) + a.foot[0] / 2, a.id).toBeLessThanOrEqual(0.36);
        expect(view['space_'].where(a.id), a.id).toBeNull();
      } else {
        expect(a.at[1], a.id).toBeCloseTo(view['space_'].height, 3);
        expect(Math.abs(a.at[0]) + a.foot[0] / 2, a.id).toBeLessThanOrEqual(0.9);
      }
      for (const b of boxes.slice(i + 1)) {
        if (Math.abs(a.at[1] - b.at[1]) > 0.3) continue;
        const apart = Math.abs(a.at[0] - b.at[0]) >= (a.foot[0] + b.foot[0]) / 2 || Math.abs(a.at[2] - b.at[2]) >= (a.foot[1] + b.foot[1]) / 2;
        expect(apart, `${a.id} and ${b.id}`).toBe(true);
      }
    }
    view.dispose();
  });

  it('draws a lead for every supply and has no plug in the air', async () => {
    const { m, view, state } = await open();
    const supplies = m.config.devices.filter((d) => d.dcSystem).map((d) => `fixed:${d.id}:dc`);
    const drawn = state.cables.map((c) => c.id);
    expect(supplies.filter((id) => !drawn.includes(id))).toEqual([]);
    for (const { id, plugs } of state.cables.filter((c) => c.isFixed)) {
      for (const p of plugs.filter((q) => q.pick.startsWith('port:'))) expect(p.at[1], id).toBeCloseTo(view['space_'].height + 0.0095, 3);
    }
    view.dispose();
  });

  it('has no cable through a thing that stands on the bench', async () => {
    const { view, state, place } = await open();
    const things = state.scenery.filter((i) => !i.on && i.model !== 'laptop' && Math.abs(i.at[1] - view['space_'].height) < 0.02);
    for (const { id, runs } of state.cables) {
      for (const { part, model, at } of things) {
        const [w, h, d] = place.catalog[model]?.size ?? [0, 0, 0];
        const inside = runs.flatMap((r) => r.points).filter((p) => Math.abs(p[0] - at[0]) < w / 2 && Math.abs(p[2] - at[2]) < d / 2 && p[1] < at[1] + h);
        expect(inside.length, `${id} through ${part}`).toBe(0);
      }
    }
    view.dispose();
  });
});
