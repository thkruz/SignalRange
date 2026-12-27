// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { s01Station } from '../../../../src/campaigns/ham-sdr/tech/s01-station';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import { BenchModel } from '../../../../src/ham/ui/bench/bench-model';
import { readBench } from '../../../../src/ham/ui/bench3d/bench-input';
import { BenchSpace, type BenchState } from '../../../../src/ham/ui/bench3d/bench-layout-3d';
import { openPlace } from '../../../../src/ham/ui/bench3d/places';
import { CableClient, type Open } from '../../../../src/site3d/cables/cable-client';
import { buffersIn, CableWork } from '../../../../src/site3d/cables/cable-work';
import { type P, tightestBend } from '../../../../src/site3d/cables/path';
import { harness } from '../../manager/harness';

async function bench() {
  const { m } = harness(structuredClone(s01Station));
  const model = new BenchModel({ manager: m, act: (a) => m.act(a), feedback: () => undefined, journal: [] });
  model.sync();
  const place = await openPlace('shack');
  const space = new BenchSpace(place, BenchSpace.takenBy(place, readBench(model, m).parts));

  return { m, model, space, look: (): BenchState => space.layOut(readBench(model, m)) };
}

const away = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const plugIn = { type: 'connect', a: { deviceId: 'sdr', portId: 'usb' }, b: { deviceId: 'laptop', portId: 'usb1' } } as const;

afterEach(() => HamStationManager.destroy());

describe('3D bench layout', () => {
  it('has a model or a labeled box for every part of the first mission', async () => {
    const { look } = await bench();
    expect(Object.fromEntries(look().parts.map((p) => [p.id, p.model.model]))).toEqual({ laptop: 'laptop', sdr: 'sdr-dongle', 'sdr-adapter': 'ham-sma-uhf', 'sdr-ant': null });
  });

  it('starts with clear space between the receiver chain and the antenna', async () => {
    const { space, look } = await bench();
    const antenna = look().parts.find((p) => p.id === 'sdr-ant');
    const end = space.jackOf({ deviceId: 'sdr-adapter', portId: 'b' })?.at ?? [0, 0, 0];
    expect(Math.abs((antenna?.at[0] ?? 0) - end[0])).toBeGreaterThan(0.12);
    expect(space.scenery().map((i) => i.part)).not.toContain('sdr-transceiver');
  });

  it('puts the adapter on the receiver with a gap while the plug is loose, and none once it is tight', async () => {
    const { m, space, look } = await bench();
    const gap = (): number => {
      look();

      return away(space.jackOf({ deviceId: 'sdr', portId: 'ant' })?.at ?? [], space.jackOf({ deviceId: 'sdr-adapter', portId: 'a' })?.at ?? []);
    };
    expect(gap()).toBeCloseTo(0.0025, 5);
    expect(m.act({ type: 'seat', connectionId: 'sdr-sma' }).ok).toBe(true);
    expect(gap()).toBeCloseTo(0, 6);
  });

  it('moves the receiver and its adapter into the laptop, face to face', async () => {
    const { m, space, look } = await bench();
    look();
    expect(m.act(plugIn).ok).toBe(true);
    look();
    const [usb, port] = [space.jackOf({ deviceId: 'sdr', portId: 'usb' }), space.jackOf({ deviceId: 'laptop', portId: 'usb1' })];
    expect(away(usb?.at ?? [], port?.at ?? [])).toBeLessThan(1e-6);
    expect(usb?.out[0]).toBeCloseTo(-(port?.out[0] ?? 0), 6);
  });

  it('runs the cable from plug to plug and re-routes it when the antenna is moved', async () => {
    const { model, space, look } = await bench();
    const ends = (s: BenchState): (readonly number[])[] => {
      const points = s.cables[0].runs[0].points;

      return [points[0], points[points.length - 1]];
    };
    const check = (s: BenchState): void => {
      expect(s.cables).toHaveLength(1);
      s.cables[0].plugs.forEach((p, i) => expect(away(p.at, ends(s)[i])).toBeLessThan(0.06));
    };
    check(look());
    const before = look().cables[0].plugs[1].at;
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      model.move('sdr-ant', space.clamp({ x: 0.7 - i * 0.01, y: -1 + i * 0.01 }));
      check(look());
      times.push(space.routeMs);
    }
    expect(away(look().cables[0].plugs[1].at, before)).toBeGreaterThan(0.1);
    // The fastest of twenty: other tests on the same computer slow some of them down
    expect(Math.min(...times)).toBeLessThan(15);
  });

  it('runs no cable through the antenna while it is moved, down to 15 cm from the receiver', async () => {
    const { m, model, space, look } = await bench();
    look();
    expect(m.act(plugIn).ok).toBe(true);
    const through: string[] = [];
    for (let i = 0; i < 26; i++) {
      model.move('sdr-ant', space.clamp({ x: 0.7 - i * 0.012, y: -1.05 + i * 0.008 }));
      const state = look();
      const antenna = state.parts.find((p) => p.id === 'sdr-ant');
      const [x, , z] = antenna?.at ?? [0, 0, 0];
      const [w, h, d] = antenna?.model.size ?? [0, 0, 0];
      for (const { points } of state.cables[0].runs) {
        for (let k = 1; k < points.length; k++) {
          for (let t = 0; t <= 1; t += 0.05) {
            const [px, py, pz] = [0, 1, 2].map((n) => points[k - 1][n] + (points[k][n] - points[k - 1][n]) * t);
            if (Math.abs(px - x) < w / 2 - 0.002 && Math.abs(pz - z) < d / 2 - 0.002 && py < space.height + h - 0.002) through.push(`step ${i}`);
          }
        }
      }
    }
    expect([...new Set(through)]).toEqual([]);
  });

  it('lets the cable lie on the wood in wide bends, wherever the antenna stands', async () => {
    const { model, space, look } = await bench();
    look();
    for (const [x, y] of [
      [0.7, -1.05],
      [0.4, -0.75],
      [0.3, -0.6],
      [-0.4, -1.07],
      [-0.6, -0.94],
      [-0.8, -1],
      [-0.7, -0.8],
      [-0.5, -1.2],
      [-0.3, -0.9],
      [0.1, -1.2],
      [0.6, -0.6],
    ]) {
      model.move('sdr-ant', space.clamp({ x, y }));
      const [{ runs, radius }] = look().cables;
      const line = runs[0].points.map((p): P => [p[0] * 1000, p[1] * 1000, p[2] * 1000]);
      const where = `antenna at ${x}, ${y}`;
      const lowest = Math.min(...line.map((p) => p[1])) - space.height * 1000;
      expect(lowest, where).toBeGreaterThan(radius * 1000 - 0.5);
      expect(lowest, where).toBeLessThan(radius * 1000 + 3);
      expect(tightestBend(line), where).toBeGreaterThan(18);
    }
  });

  it('lays a pulled plug on the bench next to its jack, as a thing of its own', async () => {
    const { m, space, look } = await bench();
    look();
    const jack = space.jackOf({ deviceId: 'sdr-ant', portId: 'in' });
    expect(m.act({ type: 'disconnect', connectionId: 'sdr-feed' }).ok).toBe(true);
    const [, loose] = look().cables[0].plugs;
    expect(loose.pick).toBe('port:sdr-coax:b');
    expect(loose.at[1]).toBeCloseTo(space.height, 1);
    expect(away(loose.at, jack?.at ?? [])).toBeLessThan(0.12);
    expect(look().jacks.map((j) => j.pick)).toContain('port:sdr-ant:in');
  });

  it('keeps parts on the bench top', async () => {
    const { space } = await bench();
    expect(space.clamp({ x: 5, y: -9 }).x).toBeLessThan(0.9);
    expect(space.clamp({ x: 5, y: -9 }).y).toBeGreaterThan(-1.28);
  });
});

describe('3D bench cables, laid beside the page', () => {
  /** Another thread as far as data goes: everything is copied on the way */
  const beside: Open = (onReply) => {
    const work = new CableWork((reply) => onReply(structuredClone(reply, { transfer: buffersIn(reply) })));

    return { send: (msg) => work.receive(structuredClone(msg)), end: () => undefined };
  };

  it('come out as on the page after every change, and have a form with both ends in place at once', async () => {
    const { m, model, space, look } = await bench();
    const page = new BenchSpace(space.place, BenchSpace.takenBy(space.place, readBench(model, m).parts));
    const room = new CableClient(beside).room();
    let shown = look();
    const steps = [
      () => undefined,
      () => {
        const at = space.where('sdr-ant');
        if (at) model.pins.set('sdr-ant', space.clamp({ x: at.x - 0.1, y: at.y + 0.05 }));
      },
      () => m.act(plugIn),
    ];
    for (const step of steps) {
      step();
      model.sync();
      const input = readBench(model, m);
      const { state, lay } = space.quick(input, shown.cables);
      for (const { runs, plugs } of state.cables) {
        const line = runs[0].points;
        expect(away(line[0], plugs[0].at)).toBeLessThan(0.06);
        expect(away(line[line.length - 1], plugs[1].at)).toBeLessThan(0.06);
        expect(runs[0].ends).toHaveLength(2);
      }
      const laid = await room.request('route', lay);
      if (!laid) throw new Error('no answer');
      shown = space.routed(state, laid.plan);

      expect(JSON.stringify(shown)).toBe(JSON.stringify(page.layOut(input)));
    }
  });
});
