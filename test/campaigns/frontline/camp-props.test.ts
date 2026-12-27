import { campCatalog, campLayout } from '@app/campaigns/frontline/site3d/camp-places';
import { openCampProps, propPlace } from '@app/campaigns/frontline/site3d/camp-props';
import { STANDS } from '@app/campaigns/frontline/site3d/site3d-map';
import { Box3, BoxGeometry, Mesh, type Object3D, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';

const DECK = 0.11;
/** A block of the size in the catalog, standing on its origin as the models do */
const block = (url: string): Promise<Object3D> => {
  const [w, h, d] = campCatalog[/(?<model>[a-z-]+)\.glb$/u.exec(url)?.groups?.model ?? ''].size;
  const mesh = new Mesh(new BoxGeometry(w, h, d).translate(0, h / 2, 0));

  return Promise.resolve(mesh);
};
const boxes = async (): Promise<Map<string, Box3>> => new Map([...(await openCampProps(block))].map(([part, o]) => [part, new Box3().setFromObject(o)]));

describe('the furniture of the model library in the camp', () => {
  afterEach(() => vi.restoreAllMocks());

  it('brings every prop of the layout to its place', async () => {
    const props = await openCampProps(block);
    expect([...props.keys()].sort()).toEqual(['binoculars', 'hand-lamp', 'second-bed', 'sleeping-bag']);
    for (const [part, prop] of props) {
      const [is, should] = [prop, null].map((o) => new Vector3(0.1, 0.2, 0.3).applyMatrix4(o ? o.matrixWorld : propPlace(part)));
      expect(is.distanceTo(should), part).toBeLessThan(1e-9);
    }
  });

  it('stands on the deck, on the bed and on the case, inside the back wall', async () => {
    const at = await boxes();
    expect(at.get('second-bed')?.min.y).toBeCloseTo(DECK, 3);
    expect(at.get('hand-lamp')?.min.y).toBeCloseTo(DECK, 3);
    const [bed, bag] = [at.get('second-bed') ?? new Box3(), at.get('sleeping-bag') ?? new Box3()];
    expect(bag.min.x).toBeGreaterThan(bed.min.x);
    expect(bag.max.y).toBeGreaterThan(bed.max.y);
    expect(bed.min.z).toBeGreaterThan(-7.35);
  });

  it('leaves the way from the door to the desk and the back free', async () => {
    // Blender axes: z is up
    const [x, y] = STANDS.inside.from;
    for (const [part, box] of await boxes()) {
      expect(box.distanceToPoint(new Vector3(x, box.min.y, -y)), part).toBeGreaterThan(1);
      const isOnMat = box.max.x > -0.6 && box.min.x < 0.6 && box.max.z > -5;
      expect(isOnMat, part).toBe(false);
    }
  });

  it('leaves out one that cannot be loaded, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const props = await openCampProps((url) => (url.includes('hand-lamp') ? Promise.reject(new Error('404')) : block(url)));
    expect(props.has('hand-lamp')).toBe(false);
    expect(props.size).toBe(3);
    expect(warn).toHaveBeenCalledOnce();
  });
});
