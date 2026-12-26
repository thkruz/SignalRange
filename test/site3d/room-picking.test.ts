import type { PickablePart } from '@app/site3d/interaction/place';
import { RoomPicking } from '@app/site3d/interaction/room-picking';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

const [W, H] = [400, 100];

/** Stands in for the graphics card: paints the middle of every numbered shape as an 8 pixel square, nearest last */
function painter(): THREE.WebGLRenderer {
  let picture = new Uint8Array(0);

  return {
    getClearColor: (c: THREE.Color) => c,
    getClearAlpha: () => 1,
    setClearColor: () => undefined,
    setRenderTarget: () => undefined,
    clear: () => undefined,
    readRenderTargetPixelsAsync: async (_t: unknown, _x: number, _y: number, _w: number, _h: number, raw: Uint8Array) => {
      raw.set(picture);

      return raw;
    },
    render: (scene: THREE.Scene, camera: THREE.Camera) => {
      picture = new Uint8Array(W * H * 4);
      const paint = (m: THREE.Matrix4, [r, g]: number[]): void => {
        const p = new THREE.Vector3().applyMatrix4(m).project(camera);
        const [cx, cy] = [Math.round(((p.x + 1) / 2) * W), Math.round(((p.y + 1) / 2) * H)];
        for (let y = Math.max(0, cy - 4); y < Math.min(H, cy + 4); y++) {
          for (let x = Math.max(0, cx - 4); x < Math.min(W, cx + 4); x++) picture.set([Math.round(r * 255), Math.round(g * 255), 0, 255], (y * W + x) * 4);
        }
      };
      scene.updateMatrixWorld();
      for (const mesh of [...scene.children].sort((a, b) => a.renderOrder - b.renderOrder) as THREE.Mesh[]) {
        if (!mesh.visible) continue;
        if (mesh instanceof THREE.InstancedMesh) {
          const pick = mesh.geometry.getAttribute('pick');
          for (let i = 0; i < mesh.count; i++) {
            const m = new THREE.Matrix4();
            mesh.getMatrixAt(i, m);
            paint(m.premultiply(mesh.matrixWorld), [pick.getX(i), pick.getY(i)]);
          }
        } else {
          paint(mesh.matrixWorld, (mesh.material as THREE.ShaderMaterial).uniforms.id.value.toArray());
        }
      }
    },
  } as unknown as THREE.WebGLRenderer;
}

const camera = new THREE.OrthographicCamera(0, 40, 10, 0, 0.1, 100);
camera.position.z = 10;
camera.updateMatrixWorld();
const solid = new THREE.MeshBasicMaterial();
const cube = new THREE.BoxGeometry(0.5, 0.5, 0.5);
const at = (x: number, y: number): THREE.Matrix4 => new THREE.Matrix4().makeTranslation(x, y, 0);

describe('picking in a room', () => {
  it('tells 300 parts apart, as copies of one mesh, as objects, and as hit areas over a merged mesh', async () => {
    const scene = new THREE.Scene();
    const parts: PickablePart[] = [];
    const place = (i: number): [number, number] => [1 + (i % 38), 1 + Math.floor(i / 38)];
    const ports = new THREE.InstancedMesh(cube, solid, 200);
    scene.add(ports);
    for (let i = 0; i < 200; i++) {
      ports.setMatrixAt(i, at(...place(i)));
      parts.push({ id: `port-${i}`, name: `Port ${i}`, object: { mesh: ports, copy: i } });
    }
    for (let i = 200; i < 260; i++) {
      const unit = new THREE.Group();
      unit.position.set(...place(i), 0);
      // The groups inside a model have names of their own
      const inner = new THREE.Group();
      inner.name = 'front-plate';
      unit.add(inner.add(new THREE.Mesh(cube, solid)));
      scene.add(unit);
      parts.push({ id: `unit-${i}`, name: `Unit ${i}`, object: unit });
    }
    for (let i = 260; i < 300; i++) {
      const on = new THREE.Group();
      on.position.set(...place(i), 0);
      scene.add(on);
      parts.push({ id: `knob-${i}`, name: `Knob ${i}`, hit: { geometry: cube, on } });
    }
    scene.updateMatrixWorld();
    const picking = new RoomPicking(scene, camera, parts);
    await picking.look(painter(), W, H, true);
    const areas = picking.areas(parts.map((p) => p.id));
    expect(areas.size).toBe(300);
    for (const [i, { id }] of parts.entries()) {
      const [x, y] = place(i);
      const [ax, ay] = areas.get(id)!.anchor;
      expect(Math.abs(ax * 40 - x), id).toBeLessThan(0.5);
      expect(Math.abs((1 - ay) * 10 - y), id).toBeLessThan(0.5);
    }
  });

  it('keeps the depth the outline compares with in bytes, or a small part would count as hidden', () => {
    const { pass } = new RoomPicking(new THREE.Scene(), new THREE.PerspectiveCamera(), []);
    expect(pass.renderTargetDepthBuffer.texture.type).toBe(THREE.UnsignedByteType);
  });

  it('lights up one copy or one hit area, and follows when it moves', () => {
    const scene = new THREE.Scene();
    const mesh = new THREE.InstancedMesh(cube, solid, 2);
    mesh.setMatrixAt(0, at(1, 0));
    mesh.setMatrixAt(1, at(5, 0));
    const arm = new THREE.Group();
    scene.add(mesh, arm);
    const picking = new RoomPicking(scene, camera, [
      { id: 'one', name: 'One', object: { mesh, copy: 1 } },
      { id: 'knob', name: 'Knob', hit: { geometry: cube, on: arm } },
    ]);
    const lit = (): number[] => picking.pass.selectedObjects.map((o) => new THREE.Vector3().setFromMatrixPosition(o.matrix).x);
    picking.highlight(['one']);
    expect(lit()).toEqual([5]);
    picking.highlight(['knob']);
    expect(lit()).toEqual([0]);
    arm.position.x = 3;
    picking.again();
    expect(lit()).toEqual([3]);
    expect(Math.max(...picking.pointsOf('knob').map((p) => p[0]))).toBeCloseTo(3.25);
    picking.highlight([]);
    expect(picking.pass.enabled).toBe(false);
  });
});
