import {
  BackSide,
  BatchedMesh,
  BufferAttribute,
  type BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  InstancedMesh,
  type Material,
  type Mesh,
  MeshBasicMaterial,
  type MeshPhysicalMaterial,
  MeshStandardMaterial,
  type Object3D,
  SRGBColorSpace,
} from 'three';
import { isMesh } from './load-model';

/*
 * three.js builds one program for every combination of maps, flags and vertex colors, and the player waits for all of them at
 * a first picture. Here, materials that lack something get a neutral value for it, so that they all
 * use the same program.
 */

const pixel = (r: number, g: number, b: number): DataTexture => Object.assign(new DataTexture(new Uint8Array([r, g, b, 255])), { needsUpdate: true });
const WHITE = pixel(255, 255, 255);
const WHITE_PAINT = Object.assign(pixel(255, 255, 255), { colorSpace: SRGBColorSpace });
const FLAT = pixel(128, 128, 255);

const isPatched = (m: Material): boolean => Object.hasOwn(m, 'customProgramCacheKey');

/** Physical materials that use nothing which a standard one does not have, or that nobody could tell from it */
const isPlain = (m: MeshPhysicalMaterial): boolean =>
  m.isMeshPhysicalMaterial &&
  Math.abs(m.ior - 1.5) < 0.06 &&
  m.specularIntensity === 1 &&
  m.specularColor.getHex() === 0xffffff &&
  !m.specularColorMap &&
  !m.specularIntensityMap &&
  m.clearcoat + m.transmission + m.sheen + m.iridescence + m.anisotropy + m.dispersion === 0;

function asStandard(m: MeshPhysicalMaterial): MeshStandardMaterial {
  const standard = new MeshStandardMaterial().copy(m);
  if (isPatched(m)) Object.assign(standard, { onBeforeCompile: m.onBeforeCompile, customProgramCacheKey: m.customProgramCacheKey });

  return standard;
}

/** Gives the material the maps that others of its kind have. The new ones change nothing in the picture. */
function fill(m: MeshStandardMaterial, hasGlow: boolean, isBatched: boolean): void {
  const isGlass = m.transparent && m.side === DoubleSide && !m.alphaMap;
  if (m.transparent && !isGlass) return;
  // A batch keeps the places of its meshes in two pictures more, and is a program of its own in any case
  if (!isBatched) m.map ??= WHITE_PAINT;
  if (hasGlow || !isPatched(m)) m.emissiveMap ??= WHITE_PAINT;
  if ((m as MeshPhysicalMaterial).isMeshPhysicalMaterial || !isPatched(m)) return;
  if (!m.normalMap) {
    m.normalMap = FLAT;
    m.normalScale.setScalar(0);
  }
  m.roughnessMap ??= WHITE;
  // The light of a room in a picture takes the place of this one: no shader may have more than 16 pictures
  if (!m.lightMap && !isBatched) m.metalnessMap ??= WHITE;
}

const isWhite = (g: BufferGeometry): boolean => {
  const c = g.getAttribute('color');
  for (let i = 0; i < c.count; i++) if (c.getX(i) < 0.999 || c.getY(i) < 0.999 || c.getZ(i) < 0.999) return false;

  return true;
};

/** Four numbers for the color of every corner, white where the model says nothing */
function colorIn(g: BufferGeometry): void {
  const old = g.getAttribute('color');
  if (old?.itemSize === 4) return;
  const { count } = g.getAttribute('position');
  const color = new Uint16Array(count * 4).fill(65535);
  if (old)
    for (let i = 0; i < count; i++)
      color.set(
        [old.getX(i), old.getY(i), old.getZ(i)].map((v) => Math.round(Math.min(1, v) * 65535)),
        i * 4
      );
  g.setAttribute('color', new BufferAttribute(color, 4, true));
}

/**
 * Makes the materials below `root` use as few programs as their pictures allow. Call it after all shader changes and
 * before the first compile. In the yard, where most models have vertex colors and some glow, all get both.
 */
export function makeAlike(root: Object3D, { isYard = false } = {}): void {
  const standards = new Map<Material, MeshStandardMaterial>();
  const meshes = new Map<MeshStandardMaterial, Mesh[]>();
  const alike = (o: Mesh, m: Material): Material => {
    if (m instanceof MeshBasicMaterial && !m.transparent) m.map ??= WHITE_PAINT;
    if (!(m instanceof MeshStandardMaterial)) return m;
    let own: MeshStandardMaterial = m;
    if (isPlain(m as MeshPhysicalMaterial)) {
      own = standards.get(m) ?? asStandard(m as MeshPhysicalMaterial);
      standards.set(m, own);
    }
    meshes.set(own, [...(meshes.get(own) ?? []), o]);

    return own;
  };
  root.traverse((o) => {
    if (!isMesh(o)) return;
    o.material = Array.isArray(o.material) ? o.material.map((m) => alike(o, m)) : alike(o, o.material);
    if (o instanceof InstancedMesh && !o.instanceColor && o.material instanceof MeshStandardMaterial && o.count > 0) o.setColorAt(0, new Color(1, 1, 1));
  });
  for (const [m, users] of meshes) {
    const isBatched = users.some((o) => o instanceof BatchedMesh);
    fill(m, isYard, isBatched);
    // Otherwise the back and the front of every pane are drawn one after the other, each with its own program
    if (m.transparent && m.side === DoubleSide) m.forceSinglePass = true;
    if (m.transparent) continue;
    if (!isYard && m.vertexColors && users.every(({ geometry }) => !geometry.getAttribute('color') || isWhite(geometry))) m.vertexColors = false;
    // The few things in the rooms with colors of their own go with the few that show both sides. Shadows stay as they are.
    if (!isYard && m.vertexColors && m.side !== DoubleSide) Object.assign(m, { side: DoubleSide, shadowSide: BackSide });
    if (isYard || (m.side === DoubleSide && isPatched(m) && !isBatched)) {
      m.vertexColors = true;
      for (const { geometry } of users) colorIn(geometry);
    }
  }
}

/** What `renderer.compile` looks for in the material of a mesh. For counting programs without a graphics device. */
export function programKind(o: Mesh, m: MeshStandardMaterial): string {
  const color = m.vertexColors ? (o.geometry.getAttribute('color')?.itemSize ?? 0) : 0;
  const copies = o instanceof InstancedMesh ? `instanced${o.instanceColor ? ' colored' : ''}` : o instanceof BatchedMesh ? 'batched' : 'one';
  const maps = Object.entries(m)
    .filter(([name, value]) => /map$/iu.test(name) && name !== 'envMap' && value)
    .map(([name]) => name)
    .sort((a, b) => a.localeCompare(b));

  return [m.type, isPatched(m) ? m.customProgramCacheKey() : '', copies, color, m.side, m.transparent, m.alphaTest > 0, m.flatShading, m.alphaToCoverage, ...maps].join();
}

/** Below `root`, only what is to be seen. For `renderer.compile`, which would also build programs for hidden things. */
export function visibleIn(root: Object3D): Object3D {
  return {
    children: [],
    // The lights are found in the whole scene
    traverseVisible: () => undefined,
    traverse: (visit: (o: Object3D) => void) =>
      root.traverseVisible((o) => {
        if ((o as Mesh).material && [(o as Mesh).material].flat().every((m) => !m.visible)) return;
        visit(o);
      }),
  } as unknown as Object3D;
}
