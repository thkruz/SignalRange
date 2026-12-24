// @vitest-environment node
import { existsSync } from 'node:fs';
import { SITES } from '@app/site3d/sites';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Body, type Role } from '../../scripts/site3d-body.mjs';
import { roomBodies } from '../../scripts/site3d-models.mjs';
import { cablePlan, findCables, findFloating, findOverlaps, folderOf, readContacts } from '../../scripts/site3d-overlaps.mjs';

const NONE = { overlaps: [], held: [], cables: [] };
const box = (name: string, role: Role, size: [number, number, number], at: [number, number, number]): Body => {
  const geometry = new THREE.BoxGeometry(...size).toNonIndexed();

  return new Body(name, role, new Float32Array(geometry.getAttribute('position').array), new THREE.Matrix4().setPosition(...at));
};
const table = box('table', 'free', [1, 0.7, 1], [0, 0.35, 0]);
const floor = box('floor', 'shell', [4, 0.1, 4], [0, -0.05, 0]);

describe('the overlap check', () => {
  it('finds a thing that goes 20 mm into another', () => {
    const [hit, ...more] = findOverlaps([floor, table, box('mug', 'free', [0.08, 0.1, 0.08], [0.2, 0.73, 0])], NONE);
    expect(more).toEqual([]);
    expect([hit.a, hit.b].sort()).toEqual(['mug', 'table']);
    expect(hit.mm).toBeCloseTo(20, 0);
  });

  it('finds a thing that floats 20 mm above the table, and not one that stands on it', () => {
    const things = [floor, table, box('mug', 'free', [0.08, 0.1, 0.08], [0.2, 0.77, 0]), box('book', 'free', [0.2, 0.03, 0.1], [-0.2, 0.715, 0])];
    const found = findFloating(things, NONE);
    expect(found.map((f) => f.a)).toEqual(['mug']);
    expect(found[0].mm).toBeCloseTo(20, 0);
    expect(findOverlaps(things, NONE)).toEqual([]);
  });
});

// The known faults may only become fewer: a wide entry in the list must not hide a new one
describe.each([
  ['gw-01', 0],
  ['sh-02', 0],
  ['vt-01', 0],
])('the rooms of %s', (id, faults) => {
  it.skipIf(!existsSync(`${folderOf(id)}/rooms.json`))('have no overlap, floating thing or cut cable outside the list', { timeout: 160_000 }, async () => {
    const contacts = readContacts();
    const bodies = await roomBodies(folderOf(id), await SITES[id].layout());
    const found = [...findOverlaps(bodies, contacts), ...findFloating(bodies, contacts), ...findCables(bodies, await cablePlan(id), contacts)];
    expect(found.filter((f) => !f.why).map((f) => `${f.a} | ${f.b}`)).toEqual([]);
    expect(found.filter((f) => f.fix).length).toBeLessThanOrEqual(faults);
  });
});
