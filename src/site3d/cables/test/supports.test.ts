import { describe, expect, it } from 'vitest';
import type { CableRoute, Vec3 } from '../../layout/site-layout';
import { naturalPlan } from '../natural';
import { CableRouter } from '../route-cables';
import { room, tray } from './fixture';

const bar = (id: string, path: readonly Vec3[]): CableRoute => tray(id, 0, 0, ['lan'], { type: 'lacing', path: [...path], width: 0.05, depth: 0.05 });

/** How near a cable comes to a place, meters */
const near = (points: readonly Vec3[], at: Vec3): number => Math.min(...points.map((p) => Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2])));

function lie(routes: readonly CableRoute[]) {
  const input = room([['link-1', 'left:0', 'right:0', 'lan']], routes);
  const plan = new CableRouter().route(input);
  const [cable] = plan.cables;

  return { plan, routes: cable.lanes.map((l) => l.route), points: naturalPlan(plan, input).cables[0].runs[0].points };
}

describe('supports that a layout names', () => {
  it('ties a cable along a new lacing bar', () => {
    const { plan, routes, points } = lie([
      bar('bar', [
        [-1.6, 1.3, 0.2],
        [1.6, 1.3, 0.2],
      ]),
    ]);
    expect(plan.warnings).toEqual([]);
    expect(routes).toEqual(['bar']);
    for (const x of [-1, -0.5, 0, 0.5, 1]) {
      expect(near(points, [x, 1.3, 0.2]), `at ${x}`).toBeLessThan(0.3);
    }
    expect(Math.min(...points.filter((p) => Math.abs(p[0]) < 1).map((p) => p[1]))).toBeGreaterThan(1.27);
  });

  it('holds a cable in a row of wall clips and lets it sag between them', () => {
    const clips = [-1.2, -0.4, 0.4, 1.2].map((x, i) =>
      tray(`clip-${i}`, 0, 0, ['lan'], { type: 'pass', path: [[x, 1.3, 0.1]], width: 0.03, depth: 0.03, joins: i ? [`clip-${i - 1}`] : [] })
    );
    const { plan, routes, points } = lie(clips);
    expect(plan.warnings).toEqual([]);
    expect(routes).toEqual(['clip-0', 'clip-1', 'clip-2', 'clip-3']);
    for (const x of [-1.2, -0.4, 0.4, 1.2]) {
      expect(near(points, [x, 1.3, 0.1]), `clip at ${x}`).toBeLessThan(0.05);
    }
    expect(Math.min(...points.filter((p) => Math.abs(p[0]) < 0.3).map((p) => p[1]))).toBeLessThan(1.3);
  });
});
