import { moveItem } from '@app/site3d/layout/edit';
import gw01File from '@app/site3d/layout/gw-01.json';
import { fittingsOf } from '@app/site3d/layout/lamps';
import { addLamp, moveLamp, moveWall, outsideWalls, removeLamp } from '@app/site3d/layout/room-shape';
import type { SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';
import { parseLayout } from '@app/site3d/layout/validate';
import vt01File from '@app/site3d/layout/vt-01.json';
import { offWalls } from '@app/site3d/layout/wall-parts';
import { describe, expect, it } from 'vitest';
import catalogFile from '../../src/site3d/catalog/parts-catalog.json';

const vt = vt01File as unknown as SiteLayout;
const gw = gw01File as unknown as SiteLayout;
const catalog = catalogFile as never;

const done = (edit: { ok: true; layout: SiteLayout } | { ok: false; reason: unknown }): SiteLayout => {
  if (edit.ok === false) throw new Error(JSON.stringify(edit.reason));

  return edit.layout;
};
const at = (layout: SiteLayout, part: string): Vec3 | undefined => layout.items.find((i) => i.part === part)?.at;
const moved = (from: SiteLayout, to: SiteLayout): string[] => from.items.filter((i) => at(to, i.part)?.join() !== i.at.join()).map((i) => i.part);

describe('parts on a wall', () => {
  it('go with the south wall of the Vermont equipment room; what is on the floor stays', () => {
    const wide = done(moveWall(vt, catalog, 'equipment', 'south', 2.4));
    expect(moved(vt, wide).sort()).toEqual(['emergency-light.2', 'first-aid-box', 'lockout-station']);
    expect(at(wide, 'first-aid-box')).toEqual([0.62, 1.35, 2.385]);
    expect(outsideWalls(wide, catalog)).toEqual([]);
  });

  it('go with a bench that is built into the wall', () => {
    const north = moved(vt, done(moveWall(vt, catalog, 'equipment', 'north', -1.9)));
    expect(north).toEqual(expect.arrayContaining(['laptop', 'spectrum-analyzer', 'toolbox', 'desk-lamp.2']));
    expect(north).not.toContain('bucket');
  });

  it('leave a mug on its fridge and the kettle on its counter when another wall moves', () => {
    const shared = done(moveWall(gw, catalog, 'ops', 'east', -2.5));
    expect(moved(gw, shared)).toContain('fishing-floats');
    expect(moved(gw, shared)).not.toContain('mug');
  });

  it('go up with the ceiling', () => {
    const high = done(moveWall(gw, catalog, 'equipment', 'height', 3));
    expect(moved(gw, high)).toEqual(['ceiling-panel.1', 'ceiling-panel.2', 'ceiling-panel.3']);
    expect(at(high, 'ceiling-panel.1')?.[1]).toBe(3);
  });

  it('are a problem when they hang free of it', () => {
    expect([...offWalls(vt), ...offWalls(gw)]).toEqual([]);
    const free = done(moveItem(gw, 'clock', { at: [-4.2, 2.42, 1.2] }));
    expect(outsideWalls(free, catalog)).toEqual([{ code: 'off-wall', subject: 'clock', where: 'wall' }]);
    expect(parseLayout(free, catalog).ok).toBe(true);
  });
});

describe('ceiling lights and their fittings', () => {
  it('belong together: the light moves its fittings', () => {
    const next = done(moveLamp(gw, 'ops', 0, -6.6, -0.5));
    expect(moved(gw, next)).toEqual(['ceiling-panel-soft.1', 'ceiling-panel-soft.2']);
    expect(at(next, 'ceiling-panel-soft.1')).toEqual([-6.6, 2.75, -1.5]);
  });

  it('and a fitting moves its light, by its share', () => {
    const next = done(moveItem(gw, 'ceiling-panel.3', { at: [-1, 2.75, 0.5] }));
    expect(next.shape?.ceilingX).toEqual([-1, 2.2]);
    const half = done(moveItem(gw, 'ceiling-panel-soft.1', { at: [-6.5, 2.75, -1.4] }));
    expect(half.shape?.opsLamps).toEqual([
      [-6.7, -0.4],
      [-4, -0.2],
    ]);
  });

  it('can be removed and added again, up to the number that the shaders are made for', () => {
    expect(addLamp(vt, catalog, 'equipment').ok).toBe(false);
    const less = done(removeLamp(gw, catalog, 'equipment', 1));
    expect([less.shape?.ceilingX, moved(gw, less)]).toEqual([[-1.4], ['ceiling-panel.1', 'ceiling-panel.2']]);
    expect(removeLamp(less, catalog, 'equipment', 0).ok).toBe(false);
    const again = done(addLamp(less, catalog, 'equipment'));
    expect(again.shape?.ceilingX).toEqual([-1.4, 0.55]);
    expect(fittingsOf(again, 'equipment', 1)).toMatchObject([{ model: 'ceiling-panel', at: [0.55, 2.75, 0], rot: [90, 0, 0], baked: true }]);
    expect(parseLayout(again, catalog).ok).toBe(true);
    expect(addLamp(again, catalog, 'equipment').ok).toBe(false);
  });
});
