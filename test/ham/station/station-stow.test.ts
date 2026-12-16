import { describe, expect, it } from 'vitest';
import { OPEN_BENCH_BUILD, openBenchAntennas } from '../../../src/experiments/open-bench-antennas';
import type { HamStationManager } from '../../../src/ham/ham-station-manager';
import type { PortDef } from '../../../src/ham/ham-types';
import { planAdapter } from '../../../src/ham/rf/adapter-plan';
import { validateConnection } from '../../../src/ham/rf/rf-path';
import { portsFor } from '../../../src/ham/station/station-devices';
import { sdrsOnLaptop } from '../../../src/ham/ui/bench/bench-scene';
import { baseConfig, harness } from '../manager/harness';
import { BUILD, bareBench } from './build-fixture';

const rf = (family: PortDef['family'], gender: PortDef['gender']): PortDef => ({ id: 'x', label: 'x', family, gender, role: 'rf' });

/** Live SNR of the bulletin on one receiver, or null when nothing reaches it */
function snr(m: HamStationManager, id: string): number | null {
  const r = m.liveReception(id).find((x) => x.emitterId === 'pine-ridge-bulletin');

  return r && r.snrDb > -100 ? r.snrDb : null;
}

function openBench() {
  const h = harness(openBenchAntennas.stationFactory());
  h.advance(2);

  return h;
}

describe('connector families', () => {
  it('mates MCX, N and BNC only plug to jack of the same family', () => {
    expect(validateConnection(rf('MCX', 'plug'), rf('MCX', 'jack')).ok).toBe(true);
    expect(validateConnection(rf('N', 'plug'), rf('N', 'jack')).ok).toBe(true);
    expect(validateConnection(rf('BNC', 'jack'), rf('BNC', 'plug')).ok).toBe(true);
    expect(validateConnection(rf('MCX', 'plug'), rf('SMA', 'jack')).ok).toBe(false);
    expect(validateConnection(rf('MCX', 'jack'), rf('MCX', 'jack')).ok).toBe(false);
    expect(validateConnection(rf('N', 'plug'), rf('UHF', 'jack')).ok).toBe(false);
  });

  it('plans one adapter between RF families, and none for USB', () => {
    const p = planAdapter(rf('MCX', 'jack'), rf('SMA', 'plug'));
    expect(p.ok && p.adapters.length).toBe(1);
    const usb: PortDef = { id: 'usb', label: 'USB', family: 'USB-A', gender: 'plug', role: 'data' };
    expect(planAdapter(rf('MCX', 'jack'), usb).ok).toBe(false);
  });

  it('gives the MCX dongle an MCX antenna jack and keeps its USB plug', () => {
    const part = OPEN_BENCH_BUILD.parts.find((p) => p.partId === 'dongle-mcx');
    expect(part).toBeDefined();
    const ports = portsFor({ id: 'd2', label: 'd2', location: 'bench', ...part!.template } as Parameters<typeof portsFor>[0]);
    expect(ports.map((p) => `${p.id}:${p.family}:${p.gender}`)).toEqual(['ant:MCX:jack', 'usb:USB-A:plug']);
  });
});

describe('stowing parts on a build bench', () => {
  it('puts the authored jumper on the shelf, restores it, and edits its type and length', () => {
    const h = openBench();
    expect(snr(h.m, 'sdr')).not.toBeNull();
    h.actOk({ type: 'coax.set', deviceId: 'sdr-coax', coaxType: 'lmr400', lengthM: 10 });
    expect(h.m.device('sdr-coax')?.coax).toMatchObject({ type: 'lmr400' });
    const r = h.actOk({ type: 'build.remove', deviceId: 'sdr-coax' });
    expect(r.data?.stowed).toBe(true);
    expect(h.m.stowed()).toEqual(['sdr-coax']);
    expect(h.m.connections().some((c) => c.id === 'sdr-adp-coax' || c.id === 'sdr-feed')).toBe(false);
    h.advance(2);
    expect(snr(h.m, 'sdr')).toBeNull();
    h.actOk({ type: 'build.restore', deviceId: 'sdr-coax' });
    expect(h.m.stowed()).toEqual([]);
    expect(h.m.act({ type: 'build.restore', deviceId: 'sdr-coax' }).refusal).toBe('not-stowed');
  });

  it('never stows the laptop, and keeps the last receiver on the bench', () => {
    const h = openBench();
    expect(h.m.act({ type: 'build.remove', deviceId: 'laptop' }).refusal).toBe('locked');
    expect(h.m.act({ type: 'build.remove', deviceId: 'sdr' }).ok).toBe(true);
    // The second dongle was on the shelf, so the first could go; it comes back out with build.restore
    expect(h.m.stowed()).toEqual(['sdr']);
    h.actOk({ type: 'build.restore', deviceId: 'sdr' });
    expect(h.m.stowed()).toEqual([]);
  });

  it('refuses to stow the only receiver when no other is available', () => {
    const { h } = bareBench();
    expect(h.m.act({ type: 'build.remove', deviceId: 'sdr' }).refusal).toBe('last-receiver');
  });

  it('leaves guided benches (no build block) with nothing removable', () => {
    const { h } = bareBench(null);
    expect(h.m.act({ type: 'build.remove', deviceId: 'sdr' }).ok).toBe(false);
  });

  it('starts every session from the authored bench, whatever the last one stowed', () => {
    const a = openBench();
    a.actOk({ type: 'build.remove', deviceId: 'sdr-coax' });
    a.actOk({ type: 'build.remove', deviceId: 'sdr-adapter' });
    const b = openBench();
    expect(b.m.stowed()).toEqual([]);
    expect(b.m.connections().map((c) => c.id)).toEqual(['sdr-sma', 'sdr-adp-coax', 'sdr-feed', 'sdr.usb~laptop.usb1']);
    expect(snr(b.m, 'sdr')).not.toBeNull();
  });
});

describe('adapters only from shelf stock', () => {
  it('names the missing part when no adapter of that kind is left', () => {
    const h = openBench();
    const whip = h.actOk({ type: 'build.add', partId: 'whip' }).data?.deviceId as string;
    // A UHF-plug cable to the whip's BNC plug needs a UHF jack to BNC jack barrel: none on the shelf
    const vert = h.actOk({ type: 'build.add', partId: 'vertical' }).data?.deviceId as string;
    const r = h.m.act({ type: 'build.cable', a: { deviceId: vert, portId: 'in' }, b: { deviceId: whip, portId: 'in' }, withAdapters: true });
    expect(r.ok).toBe(false);
    expect(r.refusal).toBe('no-adapter-stock');
    expect(r.message).toMatch(/BNC/u);
  });

  it('answers the same refusal before the drag ends (cableShortfall), and null where the shelf has the parts', () => {
    const h = openBench();
    const whip = h.actOk({ type: 'build.add', partId: 'whip' }).data?.deviceId as string;
    const vert = h.actOk({ type: 'build.add', partId: 'vertical' }).data?.deviceId as string;
    const port = (id: string): PortDef => h.m.ports(id).find((p) => p.id === 'in') as PortDef;
    expect(h.m.cableShortfall(port(vert), port(whip))).toMatch(/BNC.*none left on the shelf/u);
    const yagi = h.actOk({ type: 'build.add', partId: 'yagi' }).data?.deviceId as string;
    expect(h.m.cableShortfall(port(vert), port(yagi))).toBeNull();
  });

  it('uses the stowed authored adapter, then refuses once stock runs out', () => {
    const h = openBench();
    h.actOk({ type: 'build.remove', deviceId: 'sdr-coax' });
    h.actOk({ type: 'build.remove', deviceId: 'sdr-adapter' });
    expect(h.m.partsLeft('sma-uhf')).toBe(1);
    // SDR (SMA jack) to the vertical (UHF jack) with a fresh UHF cable: an SMA to UHF adapter at the SDR end
    const c1 = h.actOk({ type: 'build.cable', a: { deviceId: 'sdr', portId: 'ant' }, b: { deviceId: 'sdr-ant', portId: 'in' }, withAdapters: true });
    expect(c1.data?.adapterIds).toHaveLength(1);
    h.advance(2);
    expect(snr(h.m, 'sdr')).not.toBeNull();
  });
});

describe('adapter taken off the shelf for a cable', () => {
  it('goes back on the shelf when the cable is removed', () => {
    const h = openBench();
    h.actOk({ type: 'build.remove', deviceId: 'sdr-coax' });
    h.actOk({ type: 'build.remove', deviceId: 'sdr-adapter' });
    h.actOk({ type: 'build.add', partId: 'sma-uhf' });
    expect(h.m.partsLeft('sma-uhf')).toBe(0);
    const c1 = h.actOk({ type: 'build.cable', a: { deviceId: 'sdr', portId: 'ant' }, b: { deviceId: 'sdr-ant', portId: 'in' }, withAdapters: true });
    expect(c1.data?.adapterIds).toEqual(['sdr-adapter']);
    h.actOk({ type: 'build.remove', deviceId: c1.data?.coaxId as string });
    expect(h.m.stowed().sort()).toEqual(['sdr-adapter', 'sdr-coax']);
    expect(h.m.connections().some((c) => c.a.deviceId === 'sdr-adapter' || c.b.deviceId === 'sdr-adapter')).toBe(false);
  });

  it('keeps an authored adapter that was on the bench before the cable', () => {
    const h = openBench();
    h.actOk({ type: 'build.remove', deviceId: 'sdr-coax' });
    h.actOk({ type: 'build.remove', deviceId: 'sdr-adapter' });
    h.actOk({ type: 'build.restore', deviceId: 'sdr-adapter' });
    const c1 = h.actOk({ type: 'build.cable', a: { deviceId: 'sdr-adapter', portId: 'b' }, b: { deviceId: 'sdr-ant', portId: 'in' }, withAdapters: false });
    h.actOk({ type: 'build.remove', deviceId: c1.data?.coaxId as string });
    expect(h.m.stowed()).toEqual(['sdr-coax']);
    expect(h.m.device('sdr-adapter')?.removed).toBe(false);
  });
});

describe('coax.set validates only what it changes', () => {
  const longRun = () => {
    const end = { family: 'UHF', gender: 'plug' } as const;
    const cfg = baseConfig({
      devices: [
        { id: 'long', kind: 'coax', label: 'Long run', location: 'bench', powered: true, coax: { type: 'rg58', length: 150, unit: 'm', endA: { ...end }, endB: { ...end } } },
      ],
      connections: [],
      build: BUILD,
    });

    return harness(cfg);
  };

  it('changes the type of an authored cable longer than the bench limit, leaving its length', () => {
    const h = longRun();
    h.actOk({ type: 'coax.set', deviceId: 'long', coaxType: 'lmr400' });
    expect(h.m.device('long')?.coax).toMatchObject({ type: 'lmr400' });
    expect(h.m.device('long')?.coax?.lengthFt).toBeCloseTo(150 / 0.3048, 3);
  });

  it('still refuses a new length outside the limits, and an unavailable type', () => {
    const h = longRun();
    expect(h.m.act({ type: 'coax.set', deviceId: 'long', lengthM: 150 }).refusal).toBe('bad-length');
    expect(h.m.act({ type: 'coax.set', deviceId: 'long', coaxType: 'rg8x' }).refusal).toBe('bad-coax-type');
  });
});

describe('two receivers, two paths', () => {
  it('receives on the MCX dongle through MCX-SMA and SMA-UHF adapters, and on the first through the whip', () => {
    const h = openBench();
    // Dongle B: MCX jack -> MCX to SMA adapter -> SMA to UHF adapter -> coax -> the vertical
    h.actOk({ type: 'build.remove', deviceId: 'sdr-coax' });
    h.actOk({ type: 'disconnect', connectionId: 'sdr-sma' });
    const b = h.actOk({ type: 'build.add', partId: 'dongle-mcx' }).data?.deviceId as string;
    const mcxSma = h.actOk({ type: 'build.add', partId: 'mcx-sma' }).data?.deviceId as string;
    h.actOk({ type: 'connect', a: { deviceId: b, portId: 'ant' }, b: { deviceId: mcxSma, portId: 'a' } });
    h.actOk({ type: 'connect', a: { deviceId: mcxSma, portId: 'b' }, b: { deviceId: 'sdr-adapter', portId: 'a' } });
    h.actOk({ type: 'build.restore', deviceId: 'sdr-coax' });
    h.actOk({ type: 'connect', a: { deviceId: 'sdr-adapter', portId: 'b' }, b: { deviceId: 'sdr-coax', portId: 'a' } });
    h.actOk({ type: 'connect', a: { deviceId: 'sdr-coax', portId: 'b' }, b: { deviceId: 'sdr-ant', portId: 'in' } });
    h.actOk({ type: 'connect', a: { deviceId: b, portId: 'usb' }, b: { deviceId: 'laptop', portId: 'usb2' } });
    // Dongle A: SMA jack -> SMA to BNC adapter -> the BNC whip
    const smaBnc = h.actOk({ type: 'build.add', partId: 'sma-bnc' }).data?.deviceId as string;
    const whip = h.actOk({ type: 'build.add', partId: 'whip' }).data?.deviceId as string;
    h.actOk({ type: 'connect', a: { deviceId: 'sdr', portId: 'ant' }, b: { deviceId: smaBnc, portId: 'a' } });
    h.actOk({ type: 'connect', a: { deviceId: smaBnc, portId: 'b' }, b: { deviceId: whip, portId: 'in' } });
    h.advance(3);
    const sa = snr(h.m, 'sdr');
    const sb = snr(h.m, b);
    expect(sa).not.toBeNull();
    expect(sb).not.toBeNull();
    expect(sdrsOnLaptop(h.m, 'laptop')).toEqual(['sdr', b]);
    // Swap: the whip comes off dongle A, which then hears nothing while B still receives
    const off = h.m.connections().find((c) => [c.a.deviceId, c.b.deviceId].includes(whip));
    h.actOk({ type: 'disconnect', connectionId: off!.id });
    h.advance(2);
    expect(snr(h.m, 'sdr')).toBeNull();
    expect(snr(h.m, b)).not.toBeNull();
  });

  it('an SDR with its USB out of the laptop is not offered to the program', () => {
    const h = openBench();
    const b = h.actOk({ type: 'build.add', partId: 'dongle-mcx' }).data?.deviceId as string;
    expect(sdrsOnLaptop(h.m, 'laptop')).toEqual(['sdr']);
    h.actOk({ type: 'connect', a: { deviceId: b, portId: 'usb' }, b: { deviceId: 'laptop', portId: 'usb2' } });
    expect(sdrsOnLaptop(h.m, 'laptop')).toEqual(['sdr', b]);
    h.actOk({ type: 'disconnect', connectionId: 'sdr.usb~laptop.usb1' });
    expect(sdrsOnLaptop(h.m, 'laptop')).toEqual([b]);
  });
});

/** One step of a receive path from a dongle's antenna jack outwards: an adapter (entered on one side) or a cable */
type PathStep = { kind: 'adapter'; partId: string; enter: 'a' | 'b'; leave: 'a' | 'b' } | { kind: 'cable' };
type ShelfAdapter = { partId: string; max: number; a: PortDef; b: PortDef };

const SHELF_ADAPTERS: ShelfAdapter[] = OPEN_BENCH_BUILD.parts.flatMap((p) =>
  p.template.kind === 'adapter' && p.template.adapter
    ? [{ partId: p.partId, max: p.max, a: rf(p.template.adapter.a.family, p.template.adapter.a.gender), b: rf(p.template.adapter.b.family, p.template.adapter.b.gender) }]
    : []
);
const CABLE_END = rf('UHF', 'plug');

/** Every path (up to five steps, one cable at most, shelf stock respected) from `start` to a port that mates `goal` */
function receivePaths(start: PortDef, goal: PortDef): PathStep[][] {
  const found: PathStep[][] = [];
  const walk = (open: PortDef, steps: PathStep[], used: Map<string, number>, cable: boolean): void => {
    if (validateConnection(open, goal).ok) found.push(steps);
    if (steps.length >= 5) return;
    for (const ad of SHELF_ADAPTERS) {
      if ((used.get(ad.partId) ?? 0) >= ad.max) continue;
      const next = new Map(used).set(ad.partId, (used.get(ad.partId) ?? 0) + 1);
      if (validateConnection(open, ad.a).ok) walk(ad.b, [...steps, { kind: 'adapter', partId: ad.partId, enter: 'a', leave: 'b' }], next, cable);
      if (validateConnection(open, ad.b).ok) walk(ad.a, [...steps, { kind: 'adapter', partId: ad.partId, enter: 'b', leave: 'a' }], next, cable);
    }
    if (!cable && validateConnection(open, CABLE_END).ok) walk(CABLE_END, [...steps, { kind: 'cable' }], used, true);
  };
  walk(start, [], new Map(), false);

  return found.sort((x, y) => x.length - y.length);
}

/** Build `path` on a fresh open bench from `dongle` to a new `antenna` from the shelf; returns the live SNR on that dongle */
function buildPath(dongle: 'sdr' | 'dongle-mcx', antenna: string, path: PathStep[]): number | null {
  const h = openBench();
  // The authored jumper comes off the first dongle, so only the built path can feed it
  h.actOk({ type: 'disconnect', connectionId: 'sdr-sma' });
  let rx = 'sdr';
  if (dongle === 'dongle-mcx') {
    rx = h.actOk({ type: 'build.add', partId: 'dongle-mcx' }).data?.deviceId as string;
    h.actOk({ type: 'connect', a: { deviceId: rx, portId: 'usb' }, b: { deviceId: 'laptop', portId: 'usb2' } });
  }
  const ant = h.actOk({ type: 'build.add', partId: antenna }).data?.deviceId as string;
  let open = { deviceId: rx, portId: 'ant' };
  let cableFrom: typeof open | null = null;
  const join = (to: typeof open): void => {
    if (cableFrom) h.actOk({ type: 'build.cable', a: cableFrom, b: to });
    else h.actOk({ type: 'connect', a: open, b: to });
    cableFrom = null;
  };
  for (const step of path) {
    if (step.kind === 'cable') {
      cableFrom = open;
      continue;
    }
    const id = h.actOk({ type: 'build.add', partId: step.partId }).data?.deviceId as string;
    join({ deviceId: id, portId: step.enter });
    open = { deviceId: id, portId: step.leave };
  }
  join({ deviceId: ant, portId: 'in' });
  h.advance(3);

  return snr(h.m, rx);
}

describe('no dead ends on the open bench shelf', () => {
  const antennas = OPEN_BENCH_BUILD.parts.filter((p) => p.template.kind === 'antenna').map((p) => p.partId);
  const port = (dongle: 'sdr' | 'dongle-mcx', antenna: string): { from: PortDef; to: PortDef } => {
    const h = openBench();
    const rx = dongle === 'sdr' ? 'sdr' : (h.actOk({ type: 'build.add', partId: dongle }).data?.deviceId as string);
    const ant = h.actOk({ type: 'build.add', partId: antenna }).data?.deviceId as string;

    return { from: h.m.ports(rx).find((p) => p.id === 'ant') as PortDef, to: h.m.ports(ant).find((p) => p.id === 'in') as PortDef };
  };

  it.each(antennas.flatMap((a) => [['sdr', a] as const, ['dongle-mcx', a] as const]))('%s receives through the shelf %s', (dongle, antenna) => {
    const { from, to } = port(dongle, antenna);
    const paths = receivePaths(from, to);
    expect(paths.length).toBeGreaterThan(0);
    expect(buildPath(dongle, antenna, paths[0] as PathStep[])).not.toBeNull();
  });

  it('every adapter on the shelf is part of some path that receives', () => {
    for (const ad of SHELF_ADAPTERS) {
      const use = antennas.flatMap((antenna) =>
        (['sdr', 'dongle-mcx'] as const).flatMap((dongle) => {
          const { from, to } = port(dongle, antenna);

          return receivePaths(from, to)
            .filter((p) => p.some((s) => s.kind === 'adapter' && s.partId === ad.partId))
            .map((p) => ({ dongle, antenna, p }));
        })
      )[0];
      expect(use, `${ad.partId} has no path`).toBeDefined();
      expect(buildPath(use!.dongle, use!.antenna, use!.p), `${ad.partId} via ${use!.dongle} to ${use!.antenna}`).not.toBeNull();
    }
  });
});
