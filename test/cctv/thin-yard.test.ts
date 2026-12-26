import { thinYard } from '@app/cctv/scene/thin-yard';
import { ThinOut } from '@app/graphics/thin-out';
import { type BufferGeometry, CylinderGeometry, Group, InstancedMesh, MeshStandardMaterial, SphereGeometry, Vector3 } from 'three';
import { beforeAll, expect, it } from 'vitest';

const triangles = (g: BufferGeometry): number => (g.index?.count ?? 0) / 3;

beforeAll(() => ThinOut.ready);

it('thins what stands in the yard many times, and leaves single things and light shapes whole', () => {
  const heavy = new SphereGeometry(1, 48, 48);
  const small = new SphereGeometry(1, 16, 16);
  const [solid, leaves] = [new MeshStandardMaterial(), new MeshStandardMaterial({ alphaTest: 0.5 })];
  const posts = new InstancedMesh(heavy, solid, 40);
  const morePosts = new InstancedMesh(heavy, solid, 10);
  const one = new InstancedMesh(heavy, solid, 1);
  const stones = new InstancedMesh(small, solid, 40);
  const grass = new InstancedMesh(small, leaves, 300);
  const meadow = new InstancedMesh(small, leaves, 3000);
  thinYard(new Group().add(posts, morePosts, one, stones, grass, meadow));
  expect(triangles(posts.geometry)).toBeLessThan(triangles(heavy) * 0.5);
  expect(triangles(posts.geometry)).toBeGreaterThan(100);
  expect(morePosts.geometry).toBe(posts.geometry);
  expect(one.geometry).toBe(heavy);
  expect(stones.geometry).toBe(small);
  expect(triangles(grass.geometry)).toBeLessThan(triangles(small) * 0.4);
  expect(triangles(meadow.geometry)).toBeLessThan(triangles(grass.geometry));
});

it('keeps the thickness of a thin post', () => {
  const post = new CylinderGeometry(0.03, 0.03, 2.4, 48, 40);
  const posts = new InstancedMesh(post, new MeshStandardMaterial(), 40);
  thinYard(new Group().add(posts));
  const { index, attributes } = posts.geometry as BufferGeometry;
  if (!index) throw new Error('no index');
  expect(index.count).toBeLessThan((post.index?.count ?? 0) / 4);
  // Seen from the front and from the side, over the whole height
  for (const read of ['getX', 'getZ'] as const) {
    const seen = Array.from(index.array, (i) => attributes.position[read](i));
    expect(Math.max(...seen) - Math.min(...seen)).toBeGreaterThan(0.05);
  }
  const area = [...Array(index.count / 3).keys()].reduce((sum, t) => {
    const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(attributes.position, index.getX(3 * t + k)));

    return sum + b.sub(a).cross(c.sub(a)).length() / 2;
  }, 0);
  expect(area).toBeGreaterThan(2 * Math.PI * 0.03 * 2.4 * 0.85);
});
