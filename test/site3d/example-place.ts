import type { Place } from '@app/site3d/interaction/place';
import * as THREE from 'three';

/** The smallest useful place: a switch to set, and a clock to read. This is all that a new place has to write. */
export function examplePlace(sim: { override: boolean; time: string }): Place & { scene: THREE.Scene } {
  const scene = new THREE.Scene();
  const box = (x: number, size: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshBasicMaterial());
    mesh.position.set(x, 1.2, 0);
    scene.add(mesh);

    return mesh;
  };
  const [lever, clock] = [box(0, 0.05), box(4, 0.3)];

  return {
    scene,
    spots: [
      { id: 'panel', room: 'equipment', name: 'the antenna control unit', eye: [0, 1.6, 2], look: [0, 1.2, 0] },
      { id: 'clock', room: 'equipment', name: 'the station clock', eye: [4, 1.6, 2], look: [4, 1.2, 0], part: 'station-clock' },
    ],
    parts: () => [
      {
        id: 'override',
        name: 'Local override switch',
        object: lever,
        spot: 'panel',
        state: () => (sim.override ? 'Override on' : 'Override off'),
        closeup: { size: 0.4, dir: [0, 0, 1] },
        actions: () => [
          {
            id: 'toggle',
            label: sim.override ? 'Switch override off' : 'Switch override on',
            run: () => {
              sim.override = !sim.override;
            },
          },
        ],
      },
      { id: 'station-clock', name: 'Station clock', object: clock, state: () => sim.time, closeup: { size: 0.6, dir: [0, 0, 1] } },
    ],
  };
}
