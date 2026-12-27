import { develop } from '@app/cctv/indoor/film';
import { roundEdges } from '@app/cctv/indoor/round-edges';
import { SteadyPass } from '@app/cctv/indoor/steady-pass';
import { Box3, BoxGeometry, type BufferAttribute, type BufferGeometry, CylinderGeometry, PerspectiveCamera, Texture, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';

/** Edges, by place, that do not belong to exactly two triangles: gaps through which one sees */
const gaps = (g: BufferGeometry): number => {
  const p = g.getAttribute('position');
  const key = (i: number): string =>
    new Vector3()
      .fromBufferAttribute(p, i)
      .multiplyScalar(1e5)
      .round()
      .toArray()
      .map((v) => v + 0)
      .join();
  const uses = new Map<string, number>();
  const index = g.index!;
  for (let i = 0; i < index.count; i += 3) {
    const v = [0, 1, 2].map((k) => key(index.getX(i + k)));
    if (new Set(v).size < 3) continue;
    for (const k of [0, 1, 2]) {
      const e = [v[k], v[(k + 1) % 3]].sort().join('|');
      uses.set(e, (uses.get(e) ?? 0) + 1);
    }
  }

  return [...uses.values()].filter((n) => n !== 2).length;
};

describe('rounder models', () => {
  it('puts new corners of a cylinder on its circle and leaves no gap at the rim', () => {
    const round = roundEdges(new CylinderGeometry(0.01, 0.01, 0.03, 12, 1));
    const p = round.getAttribute('position');
    const radii = Array.from({ length: p.count }, (_, i) => Math.hypot(p.getX(i), p.getZ(i))).filter((r) => r > 0.002);
    expect(p.count).toBeGreaterThan(new CylinderGeometry(0.01, 0.01, 0.03, 12, 1).getAttribute('position').count);
    for (const r of radii) expect(r).toBeCloseTo(0.01, 4);
    expect(gaps(round)).toBe(0);
  });

  it('leaves a box with sharp edges alone', () => {
    const box = new BoxGeometry(1, 1, 1);
    expect(roundEdges(box)).toBe(box);
  });

  it('keeps a board flat whose corners share their light with the bevel', () => {
    const board = new BoxGeometry(1, 0.4, 0.02);
    const [p, n] = [board.getAttribute('position'), board.getAttribute('normal')];
    for (let i = 0; i < p.count; i++) {
      const out = new Vector3(Math.sign(p.getX(i)), Math.sign(p.getY(i)), Math.sign(p.getZ(i))).multiplyScalar(0.3).add(new Vector3().fromBufferAttribute(n, i));
      n.setXYZ(i, ...out.normalize().toArray());
    }
    const depth = (g: BufferGeometry): number => new Box3().setFromBufferAttribute(g.getAttribute('position') as BufferAttribute).getSize(new Vector3()).z;
    expect(depth(roundEdges(board))).toBeCloseTo(0.02, 4);
  });
});

describe('film of the rooms', () => {
  it('keeps black black, gray gray and more light brighter', () => {
    expect(Math.max(...develop([0, 0, 0]))).toBeLessThan(0.02);
    const grays = [0.05, 0.18, 0.5, 1, 4].map((v) => develop([v, v, v]));
    for (const [r, g, b] of grays) expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(0.02);
    for (const [i, g] of grays.entries()) if (i) expect(g[1]).toBeGreaterThan(grays[i - 1][1]);
  });
});

describe('steady pictures', () => {
  it('gives the camera back as it was', () => {
    const camera = new PerspectiveCamera(54, 1.6, 0.02, 40);
    const before = camera.projectionMatrix.toArray();
    const steady = new SteadyPass(camera, new Texture());
    steady.setSize(1600, 900);
    steady.shift();
    expect(camera.projectionMatrix.toArray()).not.toEqual(before);
    steady.straighten();
    expect(camera.projectionMatrix.toArray()).toEqual(before);
  });
});
