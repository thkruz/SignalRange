import catalogFile from '@app/site3d/catalog/parts-catalog.json';
import layoutFile from '@app/site3d/layout/gw-01.json';
import type { SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';
import { SITES } from '@app/site3d/sites';
import { describe, expect, it } from 'vitest';

const GALWAY = SITES['gw-01'].rooms;
const layout = layoutFile as unknown as SiteLayout;
const models = (catalogFile as unknown as { models: Record<string, { size: Vec3 }> }).models ?? {};
const sizeOf = (id: string): Vec3 | undefined => (models[id] ?? (catalogFile as unknown as Record<string, { size: Vec3 }>)[id])?.size;
const item = (part: string) => layout.items.find((i) => i.part === part)!;
const spot = (id: string) => GALWAY.spots.find((s) => s.id === id)!;

describe('the rooms of Galway', () => {
  it('have the same spots in the layout and in the game', () => {
    expect((layoutFile as unknown as { spots: unknown }).spots).toEqual(JSON.parse(JSON.stringify(GALWAY.spots)));
  });

  it.each(GALWAY.spots.map((s) => [s.id, s] as const))('keep the eye of "%s" out of the furniture and the walls', (_, { eye, room }) => {
    for (const { part, model, at, rot = [0, 0, 0], on } of layout.items) {
      const size = sizeOf(model);
      if (on || !size || model === 'office-chair') continue; // the player sits in the chair
      const a = (rot[1] * Math.PI) / 180;
      const [dx, dz] = [eye[0] - at[0], eye[2] - at[2]];
      const [x, z] = [dx * Math.cos(a) - dz * Math.sin(a), dx * Math.sin(a) + dz * Math.cos(a)];
      const isInside = Math.abs(x) < size[0] / 2 + 0.05 && Math.abs(z) < size[2] / 2 + 0.05 && eye[1] < at[1] + size[1] && eye[1] > at[1] - size[1];
      expect(isInside, `${part} at ${at}`).toBe(false);
    }
    expect(eye[2]).toBeGreaterThan(room === 'operations' ? -2.6 : -1.6);
    expect(eye[2]).toBeLessThan(1.6);
  });

  it('look through the glass from the window, at the dish', () => {
    const { eye, look } = spot('window');
    const at = (z: number): number => eye[0] + ((look[0] - eye[0]) * (z - eye[2])) / (look[2] - eye[2]);
    expect(at(1.8)).toBeGreaterThan(GALWAY.window.left);
    expect(at(1.8)).toBeLessThan(GALWAY.window.right);
    // The dish stands at 6.55 east, 11 south of the room's middle
    const toDish = eye[0] + ((6.55 - eye[0]) * (1.8 - eye[2])) / (11 - eye[2]);
    expect(toDish).toBeLessThan(GALWAY.window.right);
  });

  it('leave the window free: the clock over it, the lamp beside it', () => {
    const clock = item('clock');
    expect(clock.at[1] - sizeOf('clock')![1] / 2).toBeGreaterThan(GALWAY.window.head);
    expect(item('floor-lamp').at[0]).toBeLessThan(GALWAY.window.left - 0.5);
  });

  it('put every ground cable on a stud of the bar that the shell draws', () => {
    const bar = layout.fittings!.outlets['room:Ground bar'];
    const cables = layout.cables.filter((c) => c.to === 'room:Ground bar').length;
    expect(bar.count).toBeGreaterThanOrEqual(cables);
    for (let i = 0; i < bar.count; i++) {
      const z = bar.first[2] + Math.floor(i / 2) * bar.step[2];
      expect(Math.abs(z + 0.7)).toBeLessThan(0.21);
      expect(bar.first[1]).toBeCloseTo(0.35, 3);
    }
  });
});
