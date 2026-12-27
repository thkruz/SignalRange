import { afterEach, describe, expect, it, vi } from 'vitest';
import { o02Station } from '../../../../src/campaigns/ham-sdr/tech/o02-too-much-of-a-good-thing';
import { o06Station } from '../../../../src/campaigns/ham-sdr/tech/o06-length-direction-place';
import { s05Station } from '../../../../src/campaigns/ham-sdr/tech/s05-station';
import { type HamAction, HamStationManager } from '../../../../src/ham/ham-station-manager';
import type { HamStationConfig } from '../../../../src/ham/ham-types';
import { BenchView3d } from '../../../../src/ham/ui/bench3d/bench-view-3d';
import { DipoleControls } from '../../../../src/ham/ui/bench3d/dipole-controls';
import { openPlace } from '../../../../src/ham/ui/bench3d/places';
import { harness } from '../../manager/harness';

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
});

async function open(station: HamStationConfig) {
  const { m } = harness(structuredClone(station));
  const box: { view?: BenchView3d } = {};
  // As the station tab does: the room is asked first
  const act = (a: HamAction) => {
    const no = box.view?.noRoom(a) ?? null;

    return no === null ? m.act(a) : { ok: false, message: no };
  };
  const ctx = { manager: m, act, feedback: () => undefined, journal: [] };
  const view = new BenchView3d(ctx, await openPlace('shack'));
  box.view = view;
  const id = m.devices().find((d) => d.antenna?.kind === 'adjustable-dipole')?.id;
  if (!id) throw new Error('no dipole');
  const adjust = (change: Partial<Extract<HamAction, { type: 'antenna.adjust' }>>) => act({ type: 'antenna.adjust', deviceId: id, ...change });
  const place = (to: 'bench' | 'sill') => act({ type: 'antenna.place', deviceId: id, place: to });

  return { m, view, ctx, id, adjust, place };
}

describe('the room around a dipole', () => {
  it('leaves room for every length the missions ask for', async () => {
    for (const [station, lengths] of [
      [s05Station, [0.5, 0.488, 0.47]],
      [o06Station, [0.17, 0.495, 0.52]],
      [o02Station, [0.8]],
    ] as const) {
      const { adjust, place, view } = await open(station);
      for (const m of lengths) {
        for (const to of ['bench', 'sill'] as const) {
          expect(adjust({ orientation: 'horizontal' }).ok, `level on the ${to}`).toBe(true);
          expect(adjust({ elementLengthsM: [m, m] }).ok, `${m} m level`).toBe(true);
          expect(place(to).ok, `${m} m to the ${to}`).toBe(true);
          if (m < 0.6) expect(adjust({ orientation: 'vertical' }).ok, `${m} m upright on the ${to}`).toBe(true);
        }
      }
      view.dispose();
    }
  });

  it('says why a long upright antenna does not fit under the ceiling', async () => {
    const { m, id, adjust } = await open(o06Station);
    adjust({ orientation: 'horizontal' });
    expect(adjust({ elementLengthsM: [0.8, 0.8] }).ok).toBe(true);
    expect(adjust({ orientation: 'vertical' })).toMatchObject({ ok: false, message: expect.stringContaining('ceiling') });
    expect(m.device(id)?.antenna?.orientation).toBe('horizontal');
  });

  it('keeps the arms out of the window and the walls', async () => {
    const { adjust, place } = await open(o06Station);
    adjust({ orientation: 'horizontal', elementLengthsM: [0.5, 0.5] });
    expect(place('sill').ok).toBe(true);
    expect(adjust({ azDeg: 0 })).toMatchObject({ ok: false, message: expect.stringContaining('glass') });
    expect(place('bench').ok).toBe(true);
    expect(adjust({ azDeg: 0 }).ok).toBe(true);
    expect(place('sill')).toMatchObject({ ok: false, message: expect.stringContaining('glass') });
    expect(adjust({ azDeg: 90, elementLengthsM: [1.5, 1.5] })).toMatchObject({ ok: false, message: expect.stringContaining('wall') });
  });
});

describe('the settings beside the close look of a dipole', () => {
  it('change the antenna at once, and go back when the room has no place', async () => {
    const { m, id, ctx, adjust } = await open(o06Station);
    adjust({ orientation: 'horizontal', elementLengthsM: [0.3, 0.3] });
    const act = vi.spyOn(ctx, 'act');
    const { el } = new DipoleControls(ctx, id);
    document.body.append(el);
    const find = <T extends HTMLElement>(key: string): T => {
      const found = el.querySelector<T>(`[data-testid="ham-bench-dipole-${id}-${key}"]`);
      if (!found) throw new Error(key);

      return found;
    };
    find('longer').click();
    expect(m.device(id)?.antenna?.elementLengthsM).toEqual([0.31, 0.31]);
    const a = find<HTMLInputElement>('len-a');
    expect(a.value).toBe('31');
    a.value = '49.5';
    a.dispatchEvent(new Event('change'));
    expect(m.device(id)?.antenna?.elementLengthsM).toEqual([0.495, 0.31]);
    find('vertical').click();
    expect(find('vertical').getAttribute('aria-pressed')).toBe('true');
    a.value = '150';
    a.dispatchEvent(new Event('change'));
    expect(act.mock.results.at(-1)?.value.ok).toBe(false);
    expect(a.value).toBe('49.5');
  });
});

describe('an antenna that is put on another place', () => {
  it('is looked at from where all of it is seen', async () => {
    const { view, id, adjust } = await open(o06Station);
    adjust({ orientation: 'vertical', elementLengthsM: [0.5, 0.5] });
    const looks: string[] = [];
    view['view_'] = { refresh: () => undefined, lookAt: (pick: string) => looks.push(pick), dispose: () => undefined } as never;
    view['setDown_'](id, 'sill');
    expect(looks).toEqual([`dev:${id}`]);
    const { at, size } = view['antennaLook_'](id) ?? { at: undefined, size: 0 };
    // On the sill, 1.04 m up, from the foot to the upper tip at 2.11 m
    expect(at?.[1]).toBeCloseTo(1.575, 2);
    expect(size).toBeGreaterThan(1.07);
    view.dispose();
  });
});
