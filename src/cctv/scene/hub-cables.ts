import { BufferAttribute, CatmullRomCurve3, Group, type Material, MathUtils, Mesh, TubeGeometry, Vector3 } from 'three';

/** Right of the feed's axis, above it, behind the dish's vertex (meters); then how far the point follows the feed, 0 to 1 */
type Point = readonly [number, number, number, number];

interface Line {
  material: 'Rubber' | 'SafetyYellow';
  radius: number;
  points: readonly Point[];
}

/** The feed's axis and the vertex of the 9 m dish, for the antenna at azimuth 0 and elevation 0 */
const FEED = { up: 4.849, south: -1.969 };

const LINES: readonly Line[] = [
  // Flexible waveguide from the transmitter to the orthomode transducer
  {
    material: 'Rubber',
    radius: 0.023,
    points: [
      [-0.095, 0, 0.712, 1],
      [-0.2, -0.01, 0.72, 1],
      [-0.36, -0.1, 0.84, 0.5],
      [-0.5, -0.17, 0.93, 0.1],
      [-0.59, -0.14, 0.93, 0],
      [-0.6, -0.13, 0.87, 0],
    ],
  },
  // Coax from the low-noise block to the junction box
  {
    material: 'Rubber',
    radius: 0.008,
    points: [
      [0.232, 0, 0.88, 1],
      [0.245, -0.03, 0.925, 1],
      [0.36, -0.2, 0.93, 0.6],
      [0.5, -0.46, 0.88, 0.1],
      [0.575, -0.5, 0.66, 0],
      [0.575, -0.43, 0.58, 0],
    ],
  },
  // Dry air to the feed
  {
    material: 'SafetyYellow',
    radius: 0.006,
    points: [
      [0.6, 0.05, 0.72, 0],
      [0.52, -0.02, 0.74, 0],
      [0.4, 0.12, 0.4, 0.2],
      [0.24, 0.15, 0.235, 0.7],
      [0.1, 0.085, 0.235, 1],
    ],
  },
];

/** The lines inside the hub that end on the feed. They bend when polarization turns it. */
export class HubCables {
  readonly object = new Group();
  private polarization_ = Number.NaN;

  constructor(materials: ReadonlyMap<string, Material>) {
    for (const { material } of LINES) this.object.add(new Mesh(undefined, materials.get(material)));
  }

  setPolarization(degrees: number): void {
    if (Math.abs(degrees - this.polarization_) < 0.05) return;
    this.polarization_ = degrees;
    for (const [i, { points, radius }] of LINES.entries()) {
      const path = points.map(([x, up, depth, follows]) => {
        const turn = MathUtils.degToRad(degrees) * follows;
        const [c, s] = [Math.cos(turn), Math.sin(turn)];

        return new Vector3(x * c - up * s, FEED.up + x * s + up * c, FEED.south + depth);
      });
      const mesh = this.object.children[i] as Mesh;
      mesh.geometry.dispose();
      mesh.geometry = new TubeGeometry(new CatmullRomCurve3(path, false, 'centripetal'), 48, radius, 12);
      // The model's materials are shaded by baked light in the vertices: full light here
      const count = mesh.geometry.getAttribute('position').count;
      mesh.geometry.setAttribute('color', new BufferAttribute(new Float32Array(count * 4).fill(1), 4));
    }
  }
}
