import { type BakedLight, bakedMaterial, roomMaterial, roomUniforms } from '@app/cctv/indoor/materials';
import { LateBuild, Pace, prepare } from '@app/cctv/indoor/prepare';
import { makeAlike, programKind, visibleIn } from '@app/cctv/scene/alike';
import { addWeathering, type SharedUniforms } from '@app/cctv/scene/surface-shaders';
import {
  BoxGeometry,
  BufferAttribute,
  DataTexture,
  DoubleSide,
  Group,
  InstancedMesh,
  type Material,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { describe, expect, it, vi } from 'vitest';

const picture = (): DataTexture => new DataTexture(new Uint8Array(4), 1, 1);
const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap'] as const;

/** Every combination of maps that a model can bring */
const PAINTS = Array.from({ length: 2 ** MAPS.length }, (_, bits) => Object.fromEntries(MAPS.filter((_m, i) => bits & (1 << i)).map((m) => [m, picture()])));

const box = (color?: readonly [number, number, number], size = 3): BoxGeometry => {
  const g = new BoxGeometry();
  const { count } = g.getAttribute('position');
  if (color) g.setAttribute('color', new BufferAttribute(new Float32Array(Array.from({ length: count }, () => [...color, 1].slice(0, size)).flat()), size));

  return g;
};
const kinds = (root: Group): Set<string> => new Set(root.children.map((o) => programKind(o as Mesh, (o as Mesh).material as MeshStandardMaterial)));
const group = (...meshes: Mesh[]): Group => new Group().add(...meshes);

describe('materials that share a program', () => {
  /** Rooms without measured light, as in Vermont. A new kind here makes the first stand-up longer: see `makeAlike` before raising the limit. */
  it('needs at most 6 kinds for the solid things of a room', () => {
    const uniforms = roomUniforms();
    const light = { day: new Texture(), white: 1, night: undefined, hasSunPatch: false } as unknown as BakedLight;
    const root = new Group();
    for (const isWorn of [false, true])
      for (const [i, paint] of PAINTS.entries()) {
        const make = (more = {}): MeshStandardMaterial => new MeshStandardMaterial({ name: `Paint${i}`, ...paint, ...more });
        root.add(new Mesh(box(), roomMaterial(make(), uniforms, isWorn)));
        root.add(new Mesh(box([1, 1, 1]), roomMaterial(make({ vertexColors: true }), uniforms, isWorn)));
        root.add(new Mesh(box([0.5, 0.2, 0.2]), roomMaterial(make({ vertexColors: true }), uniforms, isWorn)));
        root.add(new Mesh(box(), roomMaterial(make({ side: DoubleSide }), uniforms, isWorn)));
        root.add(new Mesh(box(), bakedMaterial(make({ emissiveMap: null }), uniforms, light, isWorn)));
      }
    const before = kinds(root).size;
    makeAlike(root);
    expect(before).toBeGreaterThan(60);
    expect(kinds(root).size).toBeLessThanOrEqual(6);
  });

  it('needs one kind for the solid things of the yard, and one more for copies', () => {
    const shared = {} as SharedUniforms;
    const root = new Group();
    for (const paint of PAINTS)
      for (const wear of [{ isClean: true }, { runs: 0.3, bump: 0.5 }, { holdsSnow: true }, { splash: 1 }]) {
        const m = new MeshStandardMaterial({ ...paint });
        addWeathering(m, shared, wear);
        root.add(new Mesh(box(), m), new Mesh(box([1, 0, 0], 4), m), new InstancedMesh(box(), m, 2));
      }
    makeAlike(root, { isYard: true });
    expect(kinds(root).size).toBe(2);
  });

  it('gives values that change nothing, and keeps the pictures a material has', () => {
    const map = picture();
    const m = roomMaterial(new MeshStandardMaterial({ map, roughness: 0.3, metalness: 0.7 }), roomUniforms());
    makeAlike(group(new Mesh(box(), m)));
    expect(m.map).toBe(map);
    expect(m.normalScale.length()).toBe(0);
    expect([...((m.roughnessMap as DataTexture).image.data as Uint8Array)]).toEqual([255, 255, 255, 255]);
    expect([m.roughness, m.metalness]).toEqual([0.3, 0.7]);
  });

  it('keeps the color of every corner of a model in the yard', () => {
    const mesh = new Mesh(box([1, 0.5, 0]), new MeshStandardMaterial({ vertexColors: true }));
    makeAlike(group(mesh), { isYard: true });
    const c = mesh.geometry.getAttribute('color');
    expect([c.getX(3), c.getY(3), c.getZ(3), c.getW(3)].map((v) => Number(v.toFixed(3)))).toEqual([1, 0.5, 0, 1]);
  });

  it('makes a standard material only of a physical one that looks the same', () => {
    const plain = new Mesh(box(), new MeshPhysicalMaterial({ color: '#123456', roughness: 0.4 }));
    const coated = new Mesh(box(), new MeshPhysicalMaterial({ clearcoat: 1 }));
    makeAlike(group(plain, coated));
    const m = plain.material as Material as MeshStandardMaterial;
    expect(m.type).toBe('MeshStandardMaterial');
    expect([m.color.getHexString(), m.roughness]).toEqual(['123456', 0.4]);
    expect(coated.material.type).toBe('MeshPhysicalMaterial');
  });
});

describe('getting pictures ready', () => {
  it('builds the programs of hidden things one at a time, with pictures in between', () => {
    const scene = new Scene();
    const things = Array.from({ length: 4 }, () => Object.assign(new Mesh(box(), new MeshStandardMaterial()), { visible: false }));
    scene.add(new Mesh(box(), new MeshStandardMaterial()), ...things);
    const programs: unknown[] = [];
    const compiled: unknown[] = [];
    // The third thing uses the program of the second
    const compile = vi.fn((o: { traverse(visit: (o: unknown) => void): void }) => {
      o.traverse((thing) => {
        compiled.push(thing);
        if (thing !== things[2]) programs.push(thing);
      });
    });
    const renderer = { info: { programs }, setRenderTarget: vi.fn(), compile } as unknown as WebGLRenderer;
    const rest = new LateBuild(renderer, scene);
    const counts: number[] = [];
    let isMore = true;
    while (isMore && counts.length < 1000) {
      isMore = rest.next(new PerspectiveCamera(), null as unknown as WebGLRenderTarget);
      counts.push(programs.length);
    }
    expect(compiled).toEqual(things);
    expect(counts.at(-1)).toBe(3);
    counts.forEach((n, i) => {
      expect(n - (counts[i - 1] ?? 0)).toBeLessThanOrEqual(1);
    });
    expect(counts.length).toBeGreaterThan(30);
  });

  it('leaves out what is hidden', () => {
    const [shown, hidden] = [new Mesh(), new Mesh()];
    hidden.visible = false;
    const seen: unknown[] = [];
    visibleIn(group(shown, hidden)).traverse((o) => seen.push(o));
    expect(seen).toContain(shown);
    expect(seen).not.toContain(hidden);
  });

  /** Chromium takes a quarter of a second to tell the end of no work: seventy such questions were most of the first stand-up */
  it('does not wait for the device when all pictures are on it', async () => {
    const fence = vi.fn(() => ({}));
    const properties = new Map<unknown, { __version: number }>();
    const renderer = {
      properties,
      setRenderTarget: vi.fn(),
      compile: vi.fn(),
      compileAsync: async () => undefined,
      initTexture: (t: Texture) => properties.set(t, { __version: t.version }),
      getContext: () => ({ fenceSync: fence, flush: vi.fn(), getSyncParameter: () => 1, SIGNALED: 1, isContextLost: () => false, deleteSync: vi.fn() }),
    } as unknown as WebGLRenderer;
    const root = group(...Array.from({ length: 20 }, () => new Mesh(box(), new MeshStandardMaterial({ map: picture() }))));
    const ready = (): Promise<void> => prepare(renderer, root, new PerspectiveCamera(), new Scene(), null as unknown as WebGLRenderTarget, new Pace());
    await ready();
    const first = fence.mock.calls.length;
    await ready();
    expect(first).toBe(2);
    expect(fence.mock.calls.length).toBe(first);
  });
});
