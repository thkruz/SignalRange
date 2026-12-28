import { CLOSEUPS, hotspotsForView } from '@app/campaigns/frontline/site-hotspots';
import { CONNECTIONS, connectionPieces, cordPieces, cordsLeft } from '@app/campaigns/frontline/site3d/connectors';
import { closeupPose, type OutlinePoints, placeCloseup, placeSpots } from '@app/campaigns/frontline/site3d/overlay';
import { claimFor, claimOf } from '@app/campaigns/frontline/site3d/pick-rules';
import { cordKey, isMarked, partsOf, TARGETS } from '@app/campaigns/frontline/site3d/site3d-map';
import { lookPose, viewProjection } from '@app/site3d/interaction/camera';
import { type Area, areasOf, type Claim, grow, keepCore } from '@app/site3d/interaction/pick-areas';
import { type Point2, projectPoint } from '@app/site3d/interaction/projection';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

const [W, H] = [120, 80];

/** A picture painted rectangle by rectangle, later ones in front: [id, x, y, width, height] */
function picture(...boxes: number[][]): Uint8Array {
  const ids = new Uint8Array(W * H);
  for (const [id, x, y, w, h] of boxes) {
    for (let j = y; j < y + h; j++) ids.fill(id, j * W + x, j * W + x + w);
  }

  return ids;
}

/** Fill rule nonzero, as the browser does it */
function inside(line: Point2[], x: number, y: number): boolean {
  let turns = 0;
  line.forEach(([ax, ay], i) => {
    const [bx, by] = line[(i + 1) % line.length];
    if (ay <= y !== by <= y && ax + ((y - ay) / (by - ay)) * (bx - ax) > x) turns += by > ay ? 1 : -1;
  });

  return turns !== 0;
}

const hits = (area: Area | undefined, x: number, y: number): boolean => area !== undefined && inside(area.outline, (x + 0.5) / W, (y + 0.5) / H);
const exact = (key: string): Claim => ({ key, kind: 'exact' });

describe('clickable areas', () => {
  it('are exactly what is seen of a thing, holes and separate pieces included', () => {
    // A frame with a hole, partly covered by something nobody asked for, and a loose piece
    const ids = picture([1, 10, 10, 50, 40], [0, 20, 20, 20, 15], [0, 50, 30, 20, 30], [1, 80, 50, 12, 12]);
    const area = areasOf(ids, W, H, [exact('a')]).get('a');
    let wrong = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (hits(area, x, y) !== (ids[y * W + x] === 1)) wrong++;
    expect(wrong).toBe(0);
  });

  it('follow slanted edges, and pieces that touch only at a corner', () => {
    const ids = new Uint8Array(W * H);
    for (let y = 5; y < 65; y++) for (let x = 5; x < 5 + y; x++) ids[y * W + x] = 1;
    for (let k = 0; k < 8; k++)
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ])
        ids[(6 + k * 2 + dy) * W + 90 + k * 2 + dx] = 1;
    const area = areasOf(ids, W, H, [exact('a')]).get('a');
    // The line may be off by less than a pixel, so only pixels away from an edge are compared
    let wrong = 0;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const p = y * W + x;
        const isEdge = [p - 1, p + 1, p - W, p + W].some((q) => ids[q] !== ids[p]);
        if (!isEdge && hits(area, x, y) !== (ids[p] === 1)) wrong++;
      }
    }
    expect(wrong).toBe(0);
    expect(area!.outline.length).toBeLessThan(200);
  });

  it('do not exist for a hidden thing', () => {
    // Thing 2 is completely behind thing 1
    const found = areasOf(picture([2, 30, 30, 10, 10], [1, 20, 20, 40, 40]), W, H, [exact('front'), { key: 'plug', kind: 'plug', over: ['front'] }]);
    expect([...found.keys()]).toEqual(['front']);
  });

  it('put the anchor on the thing, not in its hole', () => {
    const ids = picture([1, 10, 10, 60, 60], [0, 18, 18, 44, 44]);
    const [x, y] = areasOf(ids, W, H, [exact('ring')]).get('ring')!.anchor;
    expect(ids[Math.floor(y * H) * W + Math.floor(x * W)]).toBe(1);
  });
});

describe('cables', () => {
  const cables: Claim[] = [
    { key: 'a', kind: 'cable' },
    { key: 'b', kind: 'cable' },
  ];

  it('are clickable up to 10 pixels away, and no further', () => {
    const area = areasOf(picture([1, 0, 40, W, 2]), W, H, cables).get('a');
    expect([29, 31, 50, 53].map((y) => hits(area, 60, y))).toEqual([false, true, true, false]);
  });

  it('go to the nearest cable, never to a neighbor farther away', () => {
    const found = areasOf(picture([1, 0, 30, W, 2], [2, 0, 40, W, 2]), W, H, cables);
    for (let y = 21; y < 50; y++) {
      const [da, db] = [Math.max(30 - y, y - 31, 0), Math.max(40 - y, y - 41, 0)];
      if (da !== db) {
        expect([hits(found.get('a'), 60, y), hits(found.get('b'), 60, y)], `row ${y}`).toEqual([da < db, db < da]);
      }
    }
  });

  it('are not clickable where they are buried', () => {
    // Seen on the left and right, buried in the middle
    const area = areasOf(picture([1, 0, 40, 30, 2], [1, 90, 40, 30, 2]), W, H, cables).get('a');
    expect([15, 60, 105].map((x) => hits(area, x, 41))).toEqual([true, false, true]);
  });

  it('clips fractional reach at the edge and preserves reserved pixels', () => {
    const ids = picture([1, 0, 0, 12, 1]);
    const reserved = 2 * W + 3;
    const owner = grow(ids, W, H, cables, 2.5, new Set([reserved]));
    expect(owner[reserved]).toBe(0);
    expect(owner[2 * W + 12]).toBe(1);
    expect(owner[2 * W + 13]).toBe(0);
    expect(owner[W - 1]).toBe(0);
  });

  it('do not take room from a device', () => {
    const ids = picture([2, 40, 10, 40, 28], [1, 0, 40, W, 2]);
    const owner = grow(ids, W, H, [cables[0], exact('device')], 10);
    expect(owner[36 * W + 60]).toBe(2);
    expect(owner[36 * W + 10]).toBe(1);
  });
});

describe('small plugs', () => {
  const claims: Claim[] = [exact('device'), { key: 'one', kind: 'plug', over: ['device'] }, { key: 'two', kind: 'plug', over: ['device'] }, exact('other')];

  it('get room on the thing they are plugged into, but not on another', () => {
    const owner = grow(picture([1, 0, 0, 60, H], [4, 60, 0, 60, H], [2, 50, 30, 8, 8]), W, H, claims, 10);
    expect(owner[34 * W + 42]).toBe(2);
    expect(owner[34 * W + 38]).toBe(1);
    expect(owner[34 * W + 61]).toBe(4);
  });

  it('leave a neighbor all of its own, and split the room between them', () => {
    const owner = grow(picture([1, 0, 0, W, H], [2, 30, 30, 8, 8], [3, 44, 30, 8, 8]), W, H, claims, 10);
    expect(owner[34 * W + 45]).toBe(3);
    expect(owner[34 * W + 39]).toBe(2);
    expect(owner[34 * W + 42]).toBe(3);
  });

  it('stay as they are when they are easy to hit', () => {
    const ids = picture([1, 0, 0, W, H], [2, 30, 30, 30, 30]);
    expect(grow(ids, W, H, claims, 10)).toEqual(ids);
  });

  it('are the only things that take room from a device: a tiny device gets 4 pixels of background', () => {
    const owner = grow(picture([4, 60, 0, 60, H], [1, 40, 30, 16, 10]), W, H, claims, 10);
    expect([34, 36, 57, 60].map((x) => owner[34 * W + x])).toEqual([0, 1, 1, 4]);
  });
});

describe('which target a piece of the scene is', () => {
  it('is the plug where the player can choose it, and the device it is on everywhere else', () => {
    const plug = { item: 'table-wiring', connector: 'router:dc' };
    expect(claimFor(plug, [claimOf('skylink-router'), claimOf('router:dc')])).toBe(2);
    expect(claimFor(plug, [claimOf('skylink-router')])).toBe(0);
    expect(claimFor({ item: 'skylink-cable-inside' }, [claimOf('vsat-ifl'), claimOf('skylink-cable')])).toBe(2);
    expect(claimFor({ item: 'vsat-feed' }, [claimOf('vsat-lnb'), claimOf('vsat-antenna')])).toBe(2);
    expect(claimFor({ item: 'tent' }, [claimOf('vsat-lnb')])).toBe(0);
  });

  it('knows every connection, and lights up only that one', () => {
    for (const key of Object.keys(CONNECTIONS)) {
      expect(TARGETS[key], key).toBeDefined();
      expect(partsOf(key)).toEqual([key]);
    }
  });
});

describe('the pieces of a connection', () => {
  const box = (at: number[], size: number[], material: string): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...(size as [number, number, number])).translate(...(at as [number, number, number])));
    mesh.material = Object.assign(new THREE.MeshBasicMaterial(), { name: material });

    return mesh;
  };
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i): [number, number, number] => [i & 1 ? 0.02 : -0.02, i & 2 ? 0.02 : -0.02, i & 4 ? 0.02 : -0.02]);
  const boundsOf = (g: THREE.BufferGeometry | undefined): number[] => new THREE.Box3().setFromBufferAttribute(g?.getAttribute('position') as THREE.BufferAttribute).max.toArray();

  it('are the plug at the mark and not the one beside it, the cord or the device', () => {
    const wiring = new THREE.Group().add(
      box([0, 0, 0.01], [0.02, 0.02, 0.05], 'SoftBlack'),
      box([0.08, 0, 0], [0.02, 0.02, 0.05], 'SoftBlack'),
      box([0, 0, 0.1], [0.005, 0.005, 0.2], 'Cable')
    );
    const device = new THREE.Group().add(box([0, 0, -0.05], [0.3, 0.2, 0.1], 'Paint'));
    const found = connectionPieces(
      { leads: ['w'], device: 'd' },
      corners,
      new Map([
        ['w', wiring],
        ['d', device],
      ])
    );
    expect([...found.keys()]).toEqual(['w']);
    boundsOf(found.get('w')).forEach((v, i) => expect(v).toBeCloseTo([0.01, 0.01, 0.035][i], 5));
  });

  it('give every cord of the shared wiring to the plug or thing it leads to', () => {
    const wire = (from: number[], to: number[]): THREE.Mesh => {
      const size = to.map((v, i) => Math.abs(v - from[i]) + 0.004) as [number, number, number];

      return box(from.map((v, i) => (v + to[i]) / 2) as [number, number, number], size, 'Cable');
    };
    const wiring = new THREE.Group().add(
      wire([0, 0, 0], [0.5, 0, 0]),
      wire([0, 1, 0], [0.5, 1, 0]),
      wire([0, 0, 1], [0, 2, 1]),
      box([0.5, 1.02, 0], [0.02, 0.02, 0.02], 'BlackPlastic')
    );
    const cords = cordPieces((key) => (key === 'router:dc' ? [[0.5, 0, 0]] : []), new Map([['table-wiring', wiring]]));
    expect(cords.map((c) => c.plugs)).toEqual([['router:dc', 'strip:router'], ['laptop'], ['power-strip']]);
    expect(cords.map((c) => c.geometry.getAttribute('position').count)).toEqual([36, 72, 36]);
    const claims = ['skylink-router', 'router:dc', cordKey('router:dc'), cordKey('strip:router')].map(claimOf);
    expect(claimFor({ item: 'table-wiring', cord: cords[0] }, claims)).toBe(3);
    expect(claimFor({ item: 'table-wiring', cord: cords[1] }, claims)).toBe(0);
    // Its plug comes out: the end that hangs belongs to the cord, and what left the model does not
    const lead: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(9, 0, 0), new THREE.Vector3(9, 1, 0), new THREE.Vector3(9, 0, 1)];
    (wiring.children[0] as THREE.Mesh).geometry.setDrawRange(0, 30);
    const out = cordsLeft(cords, new Map([['table-wiring', wiring]]), new Map([['router:dc', new Map([['table-wiring', [lead]]])]]));
    expect(out.map((c) => [c.plugs.join(), c.geometry.getAttribute('position').count])).toEqual([
      ['router:dc,strip:router', 33],
      ['laptop', 72],
      ['power-strip', 36],
    ]);
    // From where the player stands: the thing at its end
    expect(claimFor({ item: 'table-wiring', cord: cords[0] }, [claimOf('skylink-router'), claimOf(cordKey('skylink-router'))])).toBe(2);
  });

  it('are the front of the device inside the mark for a panel', () => {
    const device = new THREE.Group().add(box([0, 0, -0.05], [0.3, 0.2, 0.1], 'Paint'));
    const found = connectionPieces({ leads: [], device: 'd', panel: true }, corners, new Map([['d', device]]));
    boundsOf(found.get('d')).forEach((v, i) => expect(v).toBeCloseTo([0.02, 0.02, 0][i], 5));
  });
});

describe('the overlay of a still camera', () => {
  const area = (at: Point2): Area => ({
    outline: [
      [at[0] - 0.02, at[1] - 0.02],
      [at[0] + 0.02, at[1] - 0.02],
      [at[0] + 0.02, at[1] + 0.02],
      [at[0] - 0.02, at[1] + 0.02],
    ],
    anchor: at,
    size: [40, 40],
  });
  const pose = lookPose([0, 0.9, 0], [0, 0.4, 1], 0.6, 1.6);
  const cube = [-0.1, 0.1].flatMap((x) => [0.8, 1].map((y): [number, number, number] => [x, y, 0]));
  const partsWith = (seen: Record<string, Point2> | null, from = pose): OutlinePoints =>
    Object.assign(() => cube, {
      sight: () => (seen ? { pose: from, areas: (keys: readonly string[]) => new Map(keys.filter((k) => seen[k]).map((k) => [k, area(seen[k])])) } : null),
    });
  const middleOf = (points: Point2[]): Point2 => points[Math.floor(points.length / 2)];

  it('puts the mark of a shape on the visible part, and gives a hidden target a place but no area', () => {
    const def = CLOSEUPS.router;
    const placed = placeCloseup(def, { mode: 'camp', pose, aspect: 1.6, parts: partsWith({ 'skylink-router': [0.4, 0.6] }) });
    const device = placed.regions.find((r) => r.target === 'skylink-router')!;
    expect(device.shape.kind === 'path' && middleOf(device.shape.points as Point2[])).toEqual([0.4, 0.6]);
    expect(placed.probes).toEqual([]);
    for (const r of placed.regions.filter((x) => x !== device)) {
      expect(r.shape.kind === 'path' && r.shape.points.every((p) => p?.every(Number.isFinite)), r.id).toBe(true);
      expect(new Set(r.shape.kind === 'path' ? r.shape.points.map(String) : []).size, r.id).toBe(1);
    }
  });

  it('leaves out what is not in the picture, and calls the feed port by what is seen of it', () => {
    const away = lookPose([50, 1, 50], [0, 0.4, 1], 0.6, 1.6);
    const view = { mode: 'camp' as const, pose: away, aspect: 1.6 };
    expect(placeCloseup(CLOSEUPS.router, { ...view, parts: partsWith({}, away) }).regions).toEqual([]);
    const cord = placeCloseup(CLOSEUPS.router, { ...view, parts: partsWith({ [cordKey('router:dc')]: [0.7, 0.5] }, away) }).regions;
    expect(cord.map((r) => r.target)).toEqual(['router:dc']);
    const dish = CLOSEUPS.lnb;
    expect(placeCloseup(dish, { ...view, parts: partsWith({ 'vsat-feed': [0.5, 0.5] }, away) }).regions.map((r) => r.label)).toEqual(['Feed flange']);
    const spots = placeSpots(hotspotsForView('inside'), { ...view, parts: partsWith({}, away) });
    expect(spots.every((s) => s.shapes?.length === 0)).toBe(true);
  });

  it('makes a cord part of its plug, and a cord that only runs through a region without a dot', () => {
    const view = { mode: 'camp' as const, pose, aspect: 1.6 };
    const parts = partsWith({ 'skylink-router': [0.4, 0.6], 'router:dc': [0.5, 0.5], [cordKey('router:dc')]: [0.7, 0.5], [cordKey('strip:modem')]: [0.2, 0.2] });
    const { regions } = placeCloseup(CLOSEUPS.router, { ...view, parts }, null, [
      { target: 'router:dc', label: 'again' },
      { target: 'strip:modem', label: 'Modem plug' },
      { target: 'strip:in', label: 'not seen' },
    ]);
    const plug = regions.find((r) => r.target === 'router:dc')!;
    const line = plug.shape.kind === 'path' ? (plug.shape.points as Point2[]) : [];
    expect(middleOf(line)).toEqual([0.5, 0.5]);
    expect([inside(line, 0.7, 0.5), inside(line, 0.5, 0.505), inside(line, 0.6, 0.5)]).toEqual([true, true, false]);
    expect(regions.filter((r) => r.id === r.target).map((r) => [r.label, r.unmarked])).toEqual([['Modem plug', true]]);
  });

  it('marks what the camera can still move to, not the thing it already shows', () => {
    expect(isMarked('camp', 'skylink-dish', 'skylink-dish', null)).toBe(false);
    expect(isMarked('camp', 'skylink-dish', 'skylink-cable:dish', null)).toBe(true);
    expect(isMarked('camp', 'skylink-dish', 'skylink-cable:dish', 'skylink-cable:dish')).toBe(false);
    expect(isMarked('camp', 'skylink-cable', 'skylink-cable', null)).toBe(false);
    // Selecting a plug of the strip does not move the camera: its dot shows what is selected
    expect(isMarked('camp', 'power-strip', 'strip:router', 'strip:router')).toBe(true);
  });

  it('keeps the camera for a second plug that is seen well, and moves it for a hidden one', () => {
    const near = closeupPose('camp', 'router', 'skylink-cable:router', partsWith(null), null, 1.6)!;
    const seen = partsWith({ 'router:dc': [0.5, 0.5] }, near);
    expect(closeupPose('camp', 'router', 'router:dc', seen, null, 1.6)).toBeNull();
    expect(closeupPose('camp', 'router', 'router:dc', partsWith({}, near), null, 1.6)).not.toBeNull();
    expect(projectPoint(viewProjection(near, 1.6), near.pivot!)![0]).toBeCloseTo(0.5);
  });
});

describe('a small part under the click areas of its own connectors', () => {
  const claims: Claim[] = [
    { key: 'pad', kind: 'exact' },
    { key: 'in', kind: 'exact', over: ['pad'] },
    { key: 'out', kind: 'exact', over: ['pad'] },
  ];
  // The pad is 30 x 12 pixels; the two connector areas together cover all of it
  const bare = picture([1, 45, 44, 30, 12]);
  const front = picture([2, 40, 40, 20, 20], [3, 60, 40, 20, 20]);

  it('has no area of its own without the picture that leaves the click areas out', () => {
    expect(areasOf(front, W, H, claims).has('pad')).toBe(false);
  });

  it('keeps a patch in its middle, and the connectors keep most of theirs', () => {
    const found = areasOf(front, W, H, claims, 10, bare);
    const [x, y] = found.get('pad')!.anchor;
    expect(Math.abs(x * W - 60)).toBeLessThan(8);
    expect(Math.abs(y * H - 50)).toBeLessThan(6);
    const patch = keepCore(front, bare, W, H, claims, 10);
    const count = (id: number): number => patch.filter((v) => v === id).length;
    expect(count(1)).toBeGreaterThan(100);
    expect(count(2)).toBeGreaterThan(200);
    expect(count(3)).toBeGreaterThan(200);
  });

  it('keeps the patch when the connectors and a plug then grow', () => {
    // What is left of the part is smaller than the connectors, which are small enough to grow onto it
    const all: Claim[] = [...claims, { key: 'plug', kind: 'plug', over: ['pad'] }];
    const small = picture([2, 52, 46, 8, 8], [3, 60, 46, 8, 8], [4, 68, 46, 6, 6]);
    const found = areasOf(small, W, H, all, 10, picture([1, 56, 47, 14, 6]));
    expect(found.has('pad')).toBe(true);
    expect(found.has('in') && found.has('out')).toBe(true);
  });

  it('takes nothing when the part is already easy to hit', () => {
    const seen = picture([1, 10, 10, 60, 40], [2, 40, 40, 20, 20]);
    expect(keepCore(seen, picture([1, 10, 10, 60, 50]), W, H, claims, 10)).toEqual(seen);
  });
});
