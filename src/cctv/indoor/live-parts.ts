import { BatchedMesh, type BufferGeometry, Color, Group, type Material, type Mesh, MeshBasicMaterial, MeshStandardMaterial, type Side, Vector3, Vector4 } from 'three';
import { ledMaterial } from './materials';

/** Fewer than this of one material are drawn one by one */
const FEWEST = 4;
const LIT = new Color();

const hidden = new Map<Side, Material>();
/** For a part that something else draws. Rays still find it. */
function drawnElsewhere(side: Side): Material {
  const material = hidden.get(side) ?? new MeshBasicMaterial({ name: 'drawn elsewhere', visible: false, side });
  hidden.set(side, material);

  return material;
}

/** One material for all status lamps: the color of a lamp comes with its place in the batch, and the fourth number says that it is on */
function lampMaterial(): MeshStandardMaterial {
  const m = ledMaterial();
  m.emissive.set('#ffffff');
  m.emissiveIntensity = 1.7;
  m.color.set('#565957').multiplyScalar(0.6);
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader
      .replace('#include <color_fragment>', 'diffuseColor.rgb=mix(diffuseColor.rgb,vColor.rgb*.4,vColor.a);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance*=vColor.rgb*vColor.a;');
  };
  m.customProgramCacheKey = () => 'lamps';

  return m;
}

/** Only shapes that store their numbers in the same way fit into one batch: the packed models do not all use the same */
const formatOf = ({ attributes }: BufferGeometry): string =>
  Object.keys(attributes)
    .sort()
    .map((name) => {
      const { array, itemSize, normalized } = attributes[name];

      return `${name}:${array.constructor.name}:${itemSize}:${normalized}`;
    })
    .join();

interface Part {
  mesh: Mesh;
  /** Of a lamp: what its unit writes to */
  lamp: MeshStandardMaterial | null;
}

/** Parts of one material: each keeps its own place and, if it is a lamp, its own light */
class Batch {
  readonly mesh: BatchedMesh;
  private readonly shown_: Float32Array;
  private readonly lit_: number[];

  constructor(
    readonly parts: readonly Part[],
    material: Material
  ) {
    const shapes = new Set(parts.map(({ mesh }) => mesh.geometry as BufferGeometry));
    const total = (count: (g: BufferGeometry) => number): number => [...shapes].reduce((n, g) => n + count(g), 0);
    this.mesh = new BatchedMesh(
      parts.length,
      total((g) => g.getAttribute('position').count),
      total((g) => g.index?.count ?? 0),
      material
    );
    const [{ mesh: first }] = parts;
    this.mesh.name = `live ${material.name}`;
    Object.assign(this.mesh, { castShadow: first.castShadow, receiveShadow: first.receiveShadow });
    // The batches one after the other: they need programs of their own, and going back and forth costs what they save
    this.mesh.renderOrder = first.renderOrder + 0.5;
    this.mesh.userData.isOverlay = first.userData.isOverlay;
    // Then a picture in which nothing moves takes no work here at all
    this.mesh.sortObjects = this.mesh.perObjectFrustumCulled = false;
    const ids = new Map([...shapes].map((g) => [g, this.mesh.addGeometry(g)]));
    this.shown_ = new Float32Array(parts.length * 16).fill(Number.NaN);
    this.lit_ = parts.map(() => -1);
    for (const { mesh } of parts) this.mesh.addInstance(ids.get(mesh.geometry) as number);
    this.follow();
    this.mesh.computeBoundingSphere();
    // A key moves by millimeters
    if (this.mesh.boundingSphere) this.mesh.boundingSphere.radius += 0.1;
  }

  /** Puts the parts where their units have them */
  follow(): void {
    for (let i = 0; i < this.parts.length; i++) {
      const { mesh, lamp } = this.parts[i];
      const { elements } = mesh.matrixWorld;
      const at = i * 16;
      let isSame = true;
      for (let k = 0; k < 16 && isSame; k++) isSame = this.shown_[at + k] === Math.fround(elements[k]);
      if (!isSame) {
        this.shown_.set(elements, at);
        this.mesh.setMatrixAt(i, mesh.matrixWorld);
      }
      if (!lamp) continue;
      const hex = lamp.emissive.getHex();
      if (this.lit_[i] === hex) continue;
      this.lit_[i] = hex;
      const { r, g, b } = LIT.copy(lamp.emissive);
      this.mesh.setColorAt(i, new Vector4(r, g, b, Number(hex !== 0)));
    }
  }
}

/**
 * The lamps, keys and switches of the units, drawn together. An equipment room has 230 lamps with a material each and 400
 * keys, and changing from one to the next cost the processor more than all else in a picture (#498). The units go on
 * moving and lighting their own parts, which are no longer drawn themselves.
 */
export class LiveParts {
  readonly group = new Group();
  private readonly batches_: Batch[] = [];

  /** Needs the world matrices of the parts */
  constructor(meshes: readonly Mesh[], roomOf: (at: Vector3) => string) {
    const lamps = lampMaterial();
    const kinds = new Map<string, { material: Material; parts: Part[] }>();
    const at = new Vector3();
    for (const mesh of meshes) {
      const own = mesh.material;
      // A mirrored part would show its inside
      if (Array.isArray(own) || !(own instanceof MeshStandardMaterial) || own.transparent || !mesh.geometry.index || mesh.matrixWorld.determinant() < 0) continue;
      const isLamp = own.name === 'Led';
      const material = isLamp ? lamps : own;
      const { castShadow, receiveShadow, renderOrder, userData, geometry } = mesh;
      const room = roomOf(at.setFromMatrixPosition(mesh.matrixWorld));
      const key = [material.uuid, room, castShadow, receiveShadow, renderOrder, userData.isOverlay === true, formatOf(geometry)].join();
      const kind = kinds.get(key) ?? { material, parts: [] };
      kind.parts.push({ mesh, lamp: isLamp ? own : null });
      kinds.set(key, kind);
    }
    for (const { material, parts } of kinds.values()) {
      if (parts.length < FEWEST) continue;
      const batch = new Batch(parts, material);
      for (const { mesh } of parts) mesh.material = drawnElsewhere(material.side);
      this.batches_.push(batch);
      this.group.add(batch.mesh);
    }
  }

  /** Before a picture, once the world matrices are right */
  follow(): void {
    for (const batch of this.batches_) batch.follow();
  }

  dispose(): void {
    for (const { mesh } of this.batches_) mesh.dispose();
  }
}
