import { afterEach, describe, expect, it } from 'vitest';
import type { HamAction } from '../../../src/ham/ham-station-manager';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import { BenchScene } from '../../../src/ham/ui/bench/bench-scene';
import type { PanelContext } from '../../../src/ham/ui/station-panel';
import { baseConfig, harness } from '../manager/harness';
import { BUILD } from '../station/build-fixture';

type Priv = {
  setCoax_(id: string, patch: { type?: string; lengthM?: number }): void;
  invert_(op: unknown): unknown;
  undo_: { push(e: { label: string; ops: unknown[] }): void; size: number };
};

function scene(refuse?: (a: HamAction) => string | null) {
  const end = { family: 'UHF', gender: 'plug' } as const;
  const cfg = baseConfig({
    devices: [
      { id: 'jumper', kind: 'coax', label: 'Jumper', location: 'bench', powered: true, coax: { type: 'rg58', length: 10, unit: 'ft', endA: { ...end }, endB: { ...end } } },
    ],
    connections: [],
    build: BUILD,
  });
  const h = harness(cfg);
  const said: string[] = [];
  const ctx: PanelContext = {
    manager: h.m,
    act: (a) => {
      const why = refuse?.(a);
      if (why) return { ok: false, message: why, refusal: 'keyed' } as ReturnType<HamStationManager['act']>;

      return h.m.act(a);
    },
    feedback: (msg) => {
      said.push(msg);
    },
    journal: [],
  };
  const s = new BenchScene(ctx, () => undefined);
  document.body.append(s.el);
  s.render(h.m, true);

  return { h, s, said, p: s as unknown as Priv, live: () => s.el.querySelector('[data-testid="ham-bench-live"]')?.textContent ?? '' };
}

afterEach(() => {
  HamStationManager.destroy();
  document.body.replaceChildren();
});

describe('bench undo', () => {
  it('puts back the stored length of an authored 10 ft jumper, not the one rounded to 0.1 m', () => {
    const { h, s, p } = scene();
    p.setCoax_('jumper', { lengthM: 20 });
    expect(h.m.device('jumper')?.coax?.lengthFt).toBeCloseTo(20 / 0.3048, 6);
    s.undo();
    expect(h.m.device('jumper')?.coax?.lengthFt).toBeCloseTo(10, 6);
  });

  it('does not announce success when the station refuses the undo, and keeps the step', () => {
    let refuse = false;
    const { s, said, p, live } = scene(() => (refuse ? 'The key is down.' : null));
    p.setCoax_('jumper', { lengthM: 20 });
    expect(p.undo_.size).toBe(1);
    refuse = true;
    s.undo();
    expect(live()).toContain('The key is down.');
    expect(live()).not.toContain('Undone');
    expect(said.some((t) => t.startsWith('Undone'))).toBe(false);
    expect(p.undo_.size).toBe(1);
  });
});
