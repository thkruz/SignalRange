import { existsSync, readFileSync } from 'node:fs';
import { furnish } from '@app/cctv/indoor/furnish';
import catalogFile from '@app/site3d/catalog/parts-catalog.json';
import { NO_TURN, type Pose, turnOf } from '@app/site3d/layout/pose';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import { partTransform, rackPose } from '@app/site3d/layout/transform';
import vt01File from '@app/site3d/layout/vt-01.json';
import type { Matrix4, Mesh } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Lowest point of the two models that furnish.ts stands on the table, from the packed files of the game, meters */
const LOWEST: Record<string, number> = { omt: -0.045, lnb: -0.03495, 'analyzer-selector': -0.0127 };
const joined = vi.hoisted((): Mesh[] => []);

vi.mock('three', async (original) => ({
  ...(await original<typeof import('three')>()),
  PMREMGenerator: class {
    fromScene = () => ({ texture: null, dispose: () => undefined });
    dispose = () => undefined;
  },
}));
vi.mock('@app/cctv/scene/load-model', async () => {
  const { BoxGeometry, Group, Mesh, MeshStandardMaterial } = await import('three');

  return {
    isMesh: (o: Mesh) => o.isMesh === true,
    loadModel: async (url: string) => {
      const id = url.replace(/^.*\/|\.glb$/gu, '');
      const mesh = new Mesh(new BoxGeometry(0.1, 0.1, 0.1).translate(0, 0.05 + (LOWEST[id] ?? 0), 0), new MeshStandardMaterial());
      mesh.name = id;

      return new Group().add(mesh);
    },
  };
});
vi.mock('@app/cctv/indoor/materials', async () => {
  const { MeshStandardMaterial } = await import('three');

  return {
    createMaterials: async () => ({}),
    roomMaterial: (m: unknown) => m,
    bakedMaterial: vi.fn(),
    printMaterial: vi.fn(),
    ownPaint: () => ({}),
    ledMaterial: () => new MeshStandardMaterial(),
  };
});
// The cables have their own tests; here only the places of the parts count
vi.mock('@app/site3d/cables/station-cables', async () => {
  const { Group } = await import('three');

  return {
    StationCables: class {
      meshes = { group: new Group() };
    },
  };
});
vi.mock('@app/cctv/indoor/prepare', () => ({ prepare: async () => undefined, loadPicture: vi.fn() }));
vi.mock('@app/cctv/indoor/room-unit', async () => {
  const { Group } = await import('three');

  return {
    RoomUnit: class extends Group {
      key = '';
      moving = [];
      isLive = false;
      constructor(id: string, model: import('three').Group) {
        super();
        this.name = id;
        this.add(model);
      }
      setState = () => undefined;
      tick = () => undefined;
    },
  };
});
vi.mock('@app/cctv/indoor/join-meshes', () => ({
  joinMeshes: async (meshes: Mesh[]) => {
    joined.push(...meshes);

    return [];
  },
}));

const ART = 'src/private/art/equipment/layout.json';
const catalog = catalogFile as unknown as PartsCatalog;
const layout = vt01File as unknown as SiteLayout;

const line = (name: string, numbers: readonly number[]): string => `${name} ${numbers.map((n) => (Math.round(n * 1e5) / 1e5 + 0).toFixed(5)).join(' ')}`;
const ofMatrix = (name: string, { elements: e }: Matrix4): string => line(name, [e[12], e[13], e[14], e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]]);
const ofPose = (name: string, { at, turn }: Pose): string => line(name, [...at, ...turn.flat()]);
const place = (part: string): Pose => {
  const placed = partTransform(layout, catalog, part);
  if (placed.ok === false) throw new Error(JSON.stringify(placed.reason));

  return placed;
};

afterEach(() => vi.unstubAllGlobals());

// Builds of the open source part have no art folder
// Lays a whole station: over the usual 5 s on a busy machine
vi.setConfig({ testTimeout: 60_000 });

describe.runIf(existsSync(ART))('the layout against the rooms of the game', () => {
  it('puts every part where furnish.ts puts it', async () => {
    const art = JSON.parse(readFileSync(ART, 'utf8'));
    const plan = { ...art, states: {}, models: [], prints: [], surfaces: [], textures: [], white: {} };
    vi.stubGlobal('fetch', async () => ({ ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => plan }));
    const renderer = { capabilities: { getMaxAnisotropy: () => 1 }, setRenderTarget: vi.fn(), render: vi.fn() };
    await furnish(renderer as never, '/cctv/vermont/indoor/', {} as never, { rest: async () => undefined } as never);

    // The old cable models are replaced by the cable router; the A and B on paired units and the face of the clock are print, not parts
    const named = joined.filter((m) => m.name && !/-cables$|^Letter_[AB]$|^Screen_utc$/u.test(m.name)).map((m) => ofMatrix(m.name, m.matrixWorld));
    // Units in closed cabinets are boxes without a name
    const boxes = joined.filter((m) => !m.name && m.geometry.type === 'BoxGeometry').map((m) => ofMatrix('box', m.matrixWorld));

    const isClosed = new Set(layout.racks.filter((r) => r.closed).map((r) => r.id));
    const own = [
      ...layout.rooms.map((r) => ofPose(r.shell, { at: r.at, turn: turnOf([0, r.turn, 0]) })),
      ...layout.racks.map((r) => ofPose(r.width ? 'rack-wide' : 'rack', rackPose(r))),
      ...layout.racks.filter((r) => !isClosed.has(r.id)).flatMap((r) => r.units.map((u) => ofPose(u.model, place(u.part)))),
      ...layout.items.map((i) => ofPose(i.model, place(i.part))),
    ];
    expect(own.length).toBeGreaterThan(100);
    expect(own.sort()).toEqual(named.sort());
    expect(
      layout.racks
        .filter((r) => isClosed.has(r.id))
        .flatMap((r) => r.units.map((u) => ofPose('box', { at: place(u.part).at, turn: NO_TURN })))
        .sort()
    ).toEqual(boxes.sort());
    expect(layout.racks.filter((r) => isClosed.has(r.id)).map((r) => r.units.map((u) => [u.model, u.u, ...(u.color ? [u.color] : [])]))).toEqual(
      art.neighbors.map((n: { units: unknown }) => n.units)
    );
  });
});
