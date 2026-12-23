import camp from '@app/campaigns/frontline/site3d/camp.json';
import { dress } from '@app/campaigns/frontline/site3d/dressing';
import post from '@app/campaigns/frontline/site3d/post.json';
import { campPlan, postPlan } from '@app/campaigns/frontline/site3d/terrain';
import type { SceneLayout } from '@app/campaigns/frontline/site3d/world';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

const KIT = ['stone0', 'rock0', 'boulder0', 'leaf0', 'branch0', 'bark0', 'offcut0', 'tie0', 'offwood0', 'grass0', 'weed0'];

describe.each([
  ['camp', camp as unknown as SceneLayout],
  ['post', post as unknown as SceneLayout],
])('loose things on the %s site', (mode, layout) => {
  it('lie around in numbers, and nothing large covers a part or cable the player has to see', () => {
    const plan = mode === 'post' ? postPlan(layout) : campPlan(layout);
    const placed = new Map<string, THREE.Matrix4[]>();
    dress({
      post: mode === 'post',
      layout,
      plan,
      parts: new Map(KIT.map((n) => [n, new THREE.Object3D()])),
      keep: [],
      height: () => 0,
      canvas: () => 9,
      wall: () => 9,
      place: (name, spots) => placed.set(name, [...(placed.get(name) ?? []), ...spots]),
    });
    expect(placed.get('stone0')?.length).toBeGreaterThan(3000);
    const parts = Object.values(layout.marks.points);
    expect(parts.length).toBeGreaterThan(0);
    for (const name of ['boulder0', 'offwood0', 'tie0', 'offcut0']) {
      for (const m of placed.get(name) ?? []) {
        const at = new THREE.Vector3().setFromMatrixPosition(m);
        for (const [x, y] of parts) expect(Math.hypot(at.x - x, at.z + y), name).toBeGreaterThanOrEqual(0.45);
      }
    }
  });
});
