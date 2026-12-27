/** Ground connections at the forward post. Layout coordinates are meters, Z up. */
import * as THREE from 'three';
import layout from './post.json';
import type { World } from './world';

const position = (x: number, y: number, z: number) => new THREE.Vector3(x, z, -y);

export class GroundConnections {
  private readonly fittings_ = new THREE.Group();
  private readonly clamp_: THREE.Mesh;
  private readonly bolt_: THREE.Mesh;

  constructor(world: World) {
    const materials = new Map<string, THREE.MeshStandardMaterial>();
    world.items.get('generator-site')?.traverse((o) => {
      if (o instanceof THREE.Mesh) materials.set(o.material.name, o.material);
    });
    const metal = materials.get('Brass')?.clone() ?? new THREE.MeshStandardMaterial({ color: 0xc99b50 });
    const wire = materials.get('EarthWire')?.clone() ?? new THREE.MeshStandardMaterial({ color: 0x619937 });
    metal.vertexColors = false;
    wire.vertexColors = false;
    const clamp = (key: string, at: THREE.Vector3) => {
      const group = new THREE.Group();
      group.name = 'ground-' + key;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.022, 0.026), metal);
      mesh.position.copy(at);
      // The head sits against the front face when tight. The exposed shank shows the gap.
      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.006, 6), metal);
      head.rotation.x = Math.PI / 2;
      head.position.set(0.008, 0.002, 0.016);
      const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.006, 10), metal);
      shank.position.y = -0.006;
      head.add(shank);
      mesh.add(head);
      group.add(mesh);
      world.items.set(group.name, group);
      this.fittings_.add(group);
      return { mesh, head };
    };
    const bond = (key: string, from: THREE.Vector3, to: THREE.Vector3) => {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.17, 12), metal);
      rod.position.copy(to);
      rod.position.y = 0.085;
      const mid = from.clone().lerp(to, 0.5);
      mid.y = 0.02;
      const path = new THREE.CatmullRomCurve3([from, mid, to]);
      this.fittings_.add(rod, new THREE.Mesh(new THREE.TubeGeometry(path, 16, 0.0045, 8, false), wire));
      clamp(key, to);
    };
    const { generator, skylink } = layout;
    bond('mast', position(skylink.at[0], skylink.at[1], 0.16), position(skylink.at[0] + 0.4, skylink.at[1] - 0.3, 0.1));
    bond('entry', position(-1.045, -0.063, 0.16), position(-1.3, -0.4, 0.1));
    // The generator rod, wire and seated clamp are already baked into generator-site.
    const at = position(0.6, -0.36, 0.1).applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(generator.turn));
    const fitting = clamp('generator', at.add(position(generator.at[0], generator.at[1], 0)));
    this.clamp_ = fitting.mesh;
    this.bolt_ = fitting.head;
    this.clamp_.scale.set(1.1, 1.12, 1.1);
    world.scene.add(this.fittings_);
  }

  show(fastened: boolean | undefined): void {
    this.fittings_.visible = fastened !== undefined;
    this.bolt_.position.z = fastened ? 0.016 : 0.022;
    this.clamp_.position.y = fastened ? 0.1 : 0.095;
    this.clamp_.rotation.set(0, THREE.MathUtils.degToRad(layout.generator.turn), fastened ? 0 : 0.28);
  }
}
