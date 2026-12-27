import { createHash } from 'node:crypto';
import built from '@app/campaigns/frontline/site3d/camp.json';
import { camp, campCatalog, campLayout, campMoves, campOrigins, follow, movesOf, placedCamp, placedHangs } from '@app/campaigns/frontline/site3d/camp-places';
import hanging from '@app/campaigns/frontline/site3d/hanging.json';
import { STANDS } from '@app/campaigns/frontline/site3d/site3d-map';
import { moveItem } from '@app/site3d/layout/edit';
import type { SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';
import { describe, expect, it } from 'vitest';
// Copied from the code of 3a4b5e57, before the camp had a layout file
import before from './camp-before.json';

const sha = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const edited = (part: string, to: { at?: Vec3; rot?: Vec3 }): SiteLayout => {
  const done = moveItem(campLayout, part, to);
  if (!done.ok) throw new Error(part);

  return done.layout;
};
const itemAt = (part: string): Vec3 => campLayout.items.find((i) => i.part === part)?.at ?? [0, 0, 0];
const plus = ([x, y, z]: Vec3, [a, b, c]: Vec3): Vec3 => [x + a, y + b, z + c];
const near = (is: ArrayLike<number>, should: readonly number[]): void => {
  expect(is.length).toBe(should.length);
  for (const [i, n] of should.entries()) expect(is[i]).toBeCloseTo(n, 6);
};

describe('the camp from its layout file', () => {
  it('has every place, camera spot and hit area as before', () => {
    // Only the things on the table were moved, 9 cm along it, out of the mug next to them. Nothing below hangs on them.
    expect([...campMoves.keys()]).toEqual(['table-kit']);
    const { skylink, vsat, generator, truck, marks } = camp;
    expect({ skylink, vsat, generator, truck, points: marks.points, boxes: marks.boxes, cablesSha256: sha(marks.cables) }).toEqual({
      skylink: before.skylink,
      vsat: before.vsat,
      generator: before.generator,
      truck: before.truck,
      points: before.points,
      boxes: before.boxes,
      cablesSha256: before.cablesSha256,
    });
    expect({ outside: STANDS.outside, inside: STANDS.inside }).toEqual(before.stands);
    expect(sha(placedHangs(campMoves, hanging.camp))).toBe(before.hangsSha256);
    expect(Object.keys(campOrigins).sort()).toEqual(campLayout.items.flatMap((i) => (i.prop ? [] : [i.part])).sort());
    for (const { model } of campLayout.items) expect(campCatalog[model]).toBeDefined();
  });

  it('takes the marks, the cable end and the hanging plug of a moved dish along', () => {
    const by: Vec3 = [0.5, 0, 0.4];
    const moves = movesOf(edited('skylink-stand', { at: plus(itemAt('skylink-stand'), by) }));
    expect([...moves.keys()].sort()).toEqual(['skylink-dish', 'skylink-stand', 'table-kit']);
    const { marks, skylink } = placedCamp(moves);
    const point = built.marks.points['skylink-cable:dish'];
    near(marks.points['skylink-cable:dish'], [point[0] + 0.5, point[1] - 0.4, point[2]]);
    near(skylink.at, [built.skylink.at[0] + 0.5, built.skylink.at[1] - 0.4]);
    const [was, is] = [built.marks.cables['skylink-cable'], marks.cables['skylink-cable']];
    near(is[0], [was[0][0] + 0.5, was[0][1] - 0.4, was[0][2]]);
    near(is[is.length - 1], was[was.length - 1]);
    expect(marks.cables['vsat-ifl']).toBe(built.marks.cables['vsat-ifl']);
    const hang = placedHangs(moves, hanging.camp)['skylink-cable:dish'];
    near(hang.end, plus(hanging.camp['skylink-cable:dish'].end as unknown as Vec3, by));
    near(hang.turn, hanging.camp['skylink-cable:dish'].turn);
  });

  it('turns what stands on a turned table with it, about the table', () => {
    const moves = movesOf(edited('tables', { rot: [0, 180, 0] }));
    const [x, , z] = campOrigins.tables;
    const [a, , c] = campOrigins.laptop;
    const laptop = follow(moves, 'laptop')?.point(campOrigins.laptop) ?? [0, 0, 0];
    near(laptop, [2 * x - a, campOrigins.laptop[1], 2 * z - c]);
    near(follow(moves, 'laptop')?.direction([1, 0, 0]) ?? [], [-1, 0, 0]);
    const turn = placedHangs(moves, hanging.camp)['vsat-ifl:modem'].turn;
    expect(Math.hypot(...turn)).toBeCloseTo(1, 5);
  });

  it('bends the short leads only at the plug of the thing that was moved', () => {
    const moves = movesOf(edited('vsat-modem', { at: plus(itemAt('vsat-modem'), [0, 0, 0.2]) }));
    const middleOf = (id: 'modem:dc' | 'router:dc'): Vec3 => {
      const corners = built.marks.boxes[id];
      const [x, y, z] = [0, 1, 2].map((i) => corners.reduce((sum, p) => sum + p[i], 0) / corners.length);

      return [x, z, -y];
    };
    const bend = follow(moves, 'table-wiring');
    near(bend?.point(middleOf('modem:dc')) ?? [], plus(middleOf('modem:dc'), [0, 0, 0.2]));
    near(bend?.point(middleOf('router:dc')) ?? [], middleOf('router:dc'));
    expect(follow(moves, 'generator-lead-inside')).toBeUndefined();
  });
});
