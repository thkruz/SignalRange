import type { RoomName } from './room-plan';

type Point = readonly [number, number, number];

export interface Spot {
  id: string;
  button: string;
  room: RoomName;
  from: Point;
  to: Point;
}

/** Places to stand, at eye height, in the coordinates of the rooms */
export const SPOTS: readonly Spot[] = [
  { id: 'operations', button: 'Operations room', room: 'operations', from: [-6.15, 1.62, -1.35], to: [-7.75, 1.15, 1.6] },
  { id: 'window', button: 'Window', room: 'operations', from: [-7.75, 1.62, 0.62], to: [-7.05, 1.6, 1.74] },
  { id: 'consoles', button: 'Consoles', room: 'operations', from: [-6.35, 1.6, -0.35], to: [-6.65, 1.2, -2.6] },
  { id: 'equipment', button: 'Equipment room', room: 'equipment', from: [-2.3, 1.62, 1.15], to: [1.3, 1.1, -0.35] },
  { id: 'racks', button: 'Rack 1', room: 'equipment', from: [1.35, 1.45, 1.3], to: [1.6, 1.15, 0.1] },
];
