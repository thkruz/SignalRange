import { afterEach, describe, expect, it } from 'vitest';
import { s01Station } from '../../../src/campaigns/ham-sdr/tech/s01-station';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import { BenchView3d } from '../../../src/ham/ui/bench3d/bench-view-3d';
import { openPlace } from '../../../src/ham/ui/bench3d/places';
import { HamStationTab } from '../../../src/pages/mission-control/tabs/ham-station-tab';
import { clickOn } from '../../../src/site3d/interaction/place';
import { harness } from '../manager/harness';

const SMA = 'sdr-sma';

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
});

describe('the panel of a connector that was only finger-loose', () => {
  async function bench() {
    const { m } = harness(structuredClone(s01Station));
    const ctx = { manager: m, act: (a: Parameters<typeof m.act>[0]) => m.act(a), feedback: () => undefined, journal: [] };
    const view = new BenchView3d(ctx, await openPlace('shack'));
    const model = view['model_'];
    const panel = (link = SMA) => {
      const p = view['parts_']().find((x) => x.id === `conn:${link}`);

      return { says: p?.state?.() ?? '', offers: p?.actions().map((a) => a.id) ?? [], onClick: p && clickOn({ spots: [], parts: () => [] }, p, { look: p.id } as never) };
    };

    return { m, model, panel };
  }

  it('says it is tight after Tighten and no longer offers it', async () => {
    const { model, panel } = await bench();
    model.run(SMA, 'inspect');
    expect(panel().says).toContain('finger-loose');
    expect(panel().offers).toContain('seat');
    model.run(SMA, 'seat');
    expect(panel().says).toBe('plugged in and tight');
    expect(panel().offers).toEqual(['disconnect']);
    // A second look does not take it back
    model.run(SMA, 'inspect');
    expect(panel().says).toBe('Nothing looks wrong. The connector is tight.');
    // Clicking the connector must not pull it out
    expect(panel().onClick).toBe('menu');
  });

  it('says the same after it was unplugged and plugged in again', async () => {
    const { m, model, panel } = await bench();
    model.run(SMA, 'inspect');
    const c = m.connection(SMA)!;
    model.run(SMA, 'disconnect');
    expect(m.connection(SMA)).toBeUndefined();
    expect(model.use({ type: 'connect', a: c.a, b: c.b })).toMatchObject({ ok: true });
    // Joined again it has another id
    const again = m.connections().find((x) => x.a.deviceId === c.a.deviceId && x.b.deviceId === c.b.deviceId);
    expect(panel(again?.id).says).toBe('plugged in and tight');
    expect(panel(again?.id).offers).toEqual(['disconnect']);
  });

  it('gives nothing away before the player looked', async () => {
    const { panel } = await bench();
    expect(panel()).toMatchObject({ says: 'plugged in', offers: ['seat', 'disconnect'] });
  });

  it('is right on the flat bench too', () => {
    document.body.innerHTML = '<div id="canvas-content"></div>';
    const h = harness(structuredClone(s01Station));
    const tab = new HamStationTab(h.m, 'canvas-content');
    const q = (id: string): HTMLElement | null => document.querySelector(`[data-testid="ham-conn-${SMA}-${id}"]`);
    tab.pick({ kind: 'conn', id: SMA });
    q('inspect')?.click();
    expect(q('clue')?.textContent).toContain('finger-loose');
    q('seat')?.click();
    expect(q('clue')).toBeNull();
    expect(q('seat')).toBeNull();
    expect(document.querySelector('[data-testid="ham-closeup"]')?.textContent).toContain('tight');
    tab.dispose();
  });
});
