import type { Spot } from '@app/site3d/layout/site-layout';

/** Where a visit begins and Escape leads back to */
export const HOME = 'operations';
/** The chair in front of the player's computer */
export const SEAT = 'workstation';

/** Places to stand in the rooms, in their coordinates */
export const SPOTS: readonly Spot[] = [
  { id: HOME, room: 'operations', name: 'Operations room', eye: [-4.4, 1.62, -0.25], look: [-7.9, 1.15, -0.85] },
  { id: 'window', room: 'operations', name: 'Window', eye: [-7.75, 1.62, 0.62], look: [-7.05, 1.6, 1.74] },
  { id: SEAT, room: 'operations', name: 'Workstation', eye: [-7.47, 1.18, -1.62], look: [-7.47, 1.04, -2.36], part: 'workstation.1' },
  { id: 'equipment', room: 'equipment', name: 'Equipment room', eye: [3.0, 1.7, 1.5], look: [0.8, 0.8, 0.1] },
  { id: 'racks', room: 'equipment', name: 'Rack 1', eye: [1.35, 1.45, 1.35], look: [1.6, 1.15, 0.35] },
  { id: 'racks-rear', room: 'equipment', name: 'Behind rack 1', eye: [1.72, 1.5, -1.52], look: [1.6, 1.1, -0.55] },
  { id: 'racks-2', room: 'equipment', name: 'Rack 2', eye: [2.1, 1.5, 1.4], look: [2.27, 1.05, 0.35] },
  { id: 'racks-2-rear', room: 'equipment', name: 'Behind rack 2', eye: [2.35, 1.55, -1.5], look: [2.27, 1.2, -0.55] },
  { id: 'amplifiers', room: 'equipment', name: 'Amplifiers', eye: [2.275, 0.892, 0.86], look: [2.275, 0.852, 0.31], part: 'hpa.A' },
  { id: 'bench', room: 'equipment', name: 'Bench', eye: [-1.7, 1.55, 0.2], look: [-1.7, 0.95, -1.15], part: 'spectrum-analyzer' },
  // Close enough to read one unit at the front of rack 1. The view is aimed right of the unit, which leaves the buttons the right of the screen.
  { id: 'gpsdo', room: 'equipment', name: 'GPS reference A', eye: [1.66, 1.875, 0.645], look: [1.66, 1.875, 0.31], part: 'gpsdo.A' },
  { id: 'tx-modem', room: 'equipment', name: 'Transmit modem 1', eye: [1.66, 1.52, 0.645], look: [1.66, 1.52, 0.31], part: 'tx-modem.1' },
  { id: 'acu', room: 'equipment', name: 'Antenna control unit', eye: [1.66, 1.231, 0.645], look: [1.66, 1.231, 0.31], part: 'acu' },
  { id: 'redundancy', room: 'equipment', name: 'Redundancy controller', eye: [1.66, 1.075, 0.645], look: [1.66, 1.075, 0.31], part: 'redundancy-controller' },
];
