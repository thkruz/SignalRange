import { siteSky } from '@app/campaigns/frontline/site3d/site-sky';
import { ObstructionAccumulator } from '@app/plugins-builtin/terminal-app/obstruction-map';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

describe('SkyLink site geometry', () => {
  it('registers the tent from the dish, rotates by the site heading and ignores a low crate', () => {
    const tent = new THREE.Mesh(new THREE.BoxGeometry(3, 4, 2));
    tent.position.set(4, 2, -3);
    const crate = new THREE.Mesh(new THREE.BoxGeometry(1, 0.5, 1));
    crate.position.set(6, 0.25, 0);
    const blocked = siteSky(new THREE.Vector3(4, 1, 0), 90, [tent, crate]);
    expect(blocked(90, 35)).toBe(true);
    expect(blocked(0, 35)).toBe(false);
    expect(blocked(180, 35)).toBe(false);
    expect(blocked(90, 75)).toBe(false);
  });
  it('counts branches but sees through transparent gaps on the same instanced tree', () => {
    const read = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => undefined,
      getImageData: () => ({ width: 2, height: 1, data: new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 255]) }),
    } as unknown as CanvasRenderingContext2D);
    try {
      const map = new THREE.Texture(document.createElement('canvas'));
      const tree = new THREE.InstancedMesh(new THREE.PlaneGeometry(4, 6), new THREE.MeshBasicMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide }), 1);
      tree.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 3, -3));
      const blocked = siteSky(new THREE.Vector3(0, 1, 0), 0, [tree]);
      expect(blocked(350, 30)).toBe(false);
      expect(blocked(10, 30)).toBe(true);
      expect(blocked(10, 30)).toBe(true);
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      read.mockRestore();
    }
  });
  it('applies the loaded site to observed cells, including warm history, without inventing coverage', () => {
    let loaded = false;
    const map = new ObstructionAccumulator({
      nowS: () => 0,
      beam: () => null,
      observing: () => true,
      serving: () => true,
      blockage: () => ({ wholeSky: false, partialIds: [] }),
      siteBlocked: (az: number, el: number) => loaded && az < 15 && el < 30,
    });
    map.backfill(10, () => 0);
    expect(map.summary().obstructionFraction).toBe(0);
    loaded = true;
    const cells = map.grid().cells;
    expect(cells[0].state).toBe('blocked');
    expect(cells[35].state).toBe('served');
    expect(cells[10].state).toBe('unseen');
    expect(map.summary().obstructionFraction).toBeGreaterThan(0);
    map.reset();
    expect(map.summary().coverage).toBe(0);
  });
});
