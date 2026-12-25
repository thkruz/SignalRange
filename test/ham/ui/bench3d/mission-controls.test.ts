import { afterEach, describe, expect, it, vi } from 'vitest';
import { o02Station } from '../../../../src/campaigns/ham-sdr/tech/o02-too-much-of-a-good-thing';
import { o03Station } from '../../../../src/campaigns/ham-sdr/tech/o03-real-or-radio';
import { o04Station } from '../../../../src/campaigns/ham-sdr/tech/o04-the-second-receiver';
import { o05Station } from '../../../../src/campaigns/ham-sdr/tech/o05-how-far-off';
import { o06Station } from '../../../../src/campaigns/ham-sdr/tech/o06-length-direction-place';
import { s01Station } from '../../../../src/campaigns/ham-sdr/tech/s01-station';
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
import type { HamStationConfig } from '../../../../src/ham/ham-station-config';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import { BenchHost } from '../../../../src/ham/ui/bench3d/bench-host';
import { connPick, devPick } from '../../../../src/ham/ui/bench3d/bench-layout-3d';
import { Bench3dStage } from '../../../../src/ham/ui/bench3d/bench-stage-3d';
import { BenchView3d } from '../../../../src/ham/ui/bench3d/bench-view-3d';
import { harness } from '../../manager/harness';

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
  vi.restoreAllMocks();
});

/** What a part offers to open, by its kind */
const PANELS: Readonly<Record<string, RegExp>> = {
  radio: /^tool:radio$/u,
  handheld: /^tool:radio$/u,
  'dmr-handheld': /^tool:radio$/u,
  'power-supply': /^tool:dc$/u,
  battery: /^tool:dc$/u,
  charger: /^tool:dc$/u,
  multimeter: /^tool:meter$/u,
  'swr-meter': /^tool:swr$/u,
  analyzer: /^tool:analyzer$/u,
  'circuit-board': /^tool:board$/u,
  antenna: /^tool:antenna$/u,
};

describe.each(
  Object.entries({
    s01Station,
    s02Station,
    s03Station,
    s04Station,
    s05Station,
    s06Station,
    s07Station,
    s08Station,
    s09Station,
    s10Station,
    s11Station,
    s12Station,
    o02Station,
    o03Station,
    o04Station,
    o05Station,
    o06Station,
  })
)('the controls of %s on the 3D bench', (_name, station: HamStationConfig) => {
  it('has a thing to click for every connection, instrument and repair', async () => {
    vi.spyOn(Bench3dStage, 'supported').mockReturnValue(true);
    const { m } = harness(structuredClone(station));
    const host = new BenchHost({ manager: m, act: (a) => m.act(a), feedback: () => undefined, journal: [] }, () => undefined);
    document.body.append(host.el);
    await vi.waitFor(() => expect(host['view3d_']).not.toBeNull(), { timeout: 10000 });
    const view = host['view3d_'] as BenchView3d;
    const model = view['model_'];
    const picks = new Set(view['parts_']().map((p) => p.id));
    const missing: string[] = [];

    for (const c of m.connections()) {
      const link = model.links().find((l) => l.id === c.id);
      const offered = link?.actions.map((a) => a.id) ?? [];
      if (!picks.has(connPick(c.id))) missing.push(`${c.id}: nothing to click`);
      else if (!['inspect', 'seat', 'disconnect'].every((a) => offered.includes(a))) missing.push(`${c.id}: offers ${offered.join()}`);
    }
    for (const d of m.devices().filter((x) => !x.spare && !x.removed && PANELS[x.kind])) {
      const offered = model.thing(d.id)?.actions.map((a) => a.id) ?? [];
      if (!picks.has(devPick(d.id))) missing.push(`${d.id}: nothing to click`);
      else if (!offered.some((a) => PANELS[d.kind].test(a))) missing.push(`${d.id} (${d.kind}): offers ${offered.join()}`);
    }
    for (const f of m.faults().filter((x) => x.clearedBy.action === 'repair')) {
      if (!picks.has(connPick(f.target)) && !picks.has(devPick(f.target))) missing.push(`fault ${f.id}: nothing to click for ${f.target}`);
    }
    expect(missing).toEqual([]);
    host.dispose();
  });
});
