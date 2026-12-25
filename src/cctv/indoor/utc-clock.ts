/**
 * @file utc-clock - The red clock on the north wall of operations
 * @description The room model has it as a print that shows one time for ever. This screen covers the print and shows the clock of the mission.
 */

import type { Bend } from '@app/site3d/layout/shell-bend';
import { Group, Mesh, MeshStandardMaterial, PlaneGeometry, Vector3 } from 'three';
import type { Materials } from './materials';
import { RoomUnit } from './room-unit';

/** The face of the clock in the model of the operations room, meters */
const FACE = { w: 0.4, h: 0.118 };
/** Its middle, 0.6 mm in front of the print */
const AT = [-4.39, 2.25, -2.7453] as const;

export function makeUtcClock(materials: Materials, bend?: Bend): RoomUnit {
  const geometry = new PlaneGeometry(FACE.w, FACE.h);
  // Screens are drawn for the models, whose pictures start at the top
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  const face = new Mesh(geometry, new MeshStandardMaterial({ name: 'Screen' }));
  face.name = 'Screen_utc';
  // A quarter of the size in the room, which is all the pixels that two words need
  face.userData = { w: (FACE.w * 1000) / 4, h: (FACE.h * 1000) / 4 };
  const clock = new RoomUnit('utc-clock', new Group().add(face), materials);
  clock.position.set(...AT);
  // It moves with the wall it hangs on
  if (bend) clock.position.add(new Vector3(...bend([...AT], [FACE.w / 2, FACE.h / 2, 0])));

  return clock;
}
