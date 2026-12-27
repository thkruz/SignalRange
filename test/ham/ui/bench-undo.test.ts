import { afterEach, describe, expect, it } from 'vitest';
import type { HamAction } from '../../../src/ham/ham-station-manager';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import { BenchModel } from '../../../src/ham/ui/bench/bench-model';
import type { PanelContext } from '../../../src/ham/ui/station-panel';
import { baseConfig, harness } from '../manager/harness';
import { BUILD } from '../station/build-fixture';

function model(refuse?: (a: HamAction) => string | null) {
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
  const m = new BenchModel(ctx);
  // The first sync adopts the station; without it the first change clears the undo history
  m.sync();

  return { h, m, said };
}

afterEach(() => {
  HamStationManager.destroy();
});

describe('bench undo', () => {
  it('puts back the stored length of an authored 10 ft jumper, not the one rounded to 0.1 m', () => {
    const { h, m } = model();
    m.setCoax('jumper', { lengthM: 20 });
    expect(h.m.device('jumper')?.coax?.lengthFt).toBeCloseTo(20 / 0.3048, 6);
    m.undo();
    expect(h.m.device('jumper')?.coax?.lengthFt).toBeCloseTo(10, 6);
  });

  it('does not announce success when the station refuses the undo, and keeps the step', () => {
    let refuse = false;
    const { m, said } = model(() => (refuse ? 'The key is down.' : null));
    m.setCoax('jumper', { lengthM: 20 });
    expect(m.undoDepth).toBe(1);
    refuse = true;
    m.undo();
    expect(said.join(' ')).toContain('The key is down.');
    expect(said.some((t) => t.startsWith('Undone'))).toBe(false);
    expect(m.undoDepth).toBe(1);
  });
});
