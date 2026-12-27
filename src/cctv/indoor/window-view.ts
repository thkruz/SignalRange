import { Matrix4, type PerspectiveCamera, Vector2, Vector3, Vector4 } from 'three';
import { OPS_ROOM, OPS_WINDOW, ROOM_DOOR, SHELTER_FLOOR } from './room-plan';

/** The window in the coordinates of the rooms */
export const GLASS = {
  get left() {
    return OPS_WINDOW.left;
  },
  get right() {
    return OPS_WINDOW.right;
  },
  get low() {
    return OPS_WINDOW.sill - SHELTER_FLOOR;
  },
  get high() {
    return OPS_WINDOW.head - SHELTER_FLOOR;
  },
  get z() {
    return OPS_WINDOW.glassZ;
  },
};

export interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The part of the picture, in whole pixels from the bottom left, that a flat opening can cover; null when it is out of view */
function inPicture(opening: readonly Vector3[], camera: PerspectiveCamera, width: number, height: number): Rectangle | null {
  const toClip = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const corners = opening.map(({ x, y, z }) => new Vector4(x, y, z, 1).applyMatrix4(toClip));
  // Cut off what lies behind the viewer before dividing by the distance
  const NEAR = 0.01;
  const seen: Vector2[] = [];
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % 4];
    if (a.w > NEAR) seen.push(new Vector2(a.x / a.w, a.y / a.w));
    if (a.w > NEAR === b.w > NEAR) return;
    const cut = a.clone().lerp(b, (a.w - NEAR) / (a.w - b.w));
    seen.push(new Vector2(cut.x / cut.w, cut.y / cut.w));
  });
  if (seen.length === 0) return null;
  const pixel = (v: number, size: number): number => Math.min(size, Math.max(0, (v / 2 + 0.5) * size));
  const x0 = Math.floor(pixel(Math.min(...seen.map((p) => p.x)), width));
  const x1 = Math.ceil(pixel(Math.max(...seen.map((p) => p.x)), width));
  const y0 = Math.floor(pixel(Math.min(...seen.map((p) => p.y)), height));
  const y1 = Math.ceil(pixel(Math.max(...seen.map((p) => p.y)), height));
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;

  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Room for the frame of the door, to all sides */
const FRAME = 0.1;

/** The part of the picture that shows the window. From the equipment room that is only what the way between the rooms leaves free. */
export function windowInPicture(camera: PerspectiveCamera, width: number, height: number): Rectangle | null {
  const { left, right, low, high, z } = GLASS;
  const glass = [new Vector3(left, low, z), new Vector3(right, low, z), new Vector3(right, high, z), new Vector3(left, high, z)];
  const seen = inPicture(glass, camera, width, height);
  const door = ROOM_DOOR;
  if (!seen || camera.matrixWorld.elements[12] <= door.x + FRAME) return seen;
  const [from, to] = [door.z - door.width / 2 - FRAME, door.z + door.width / 2 + FRAME];
  const top = OPS_ROOM.height;
  const way = inPicture([new Vector3(door.x, 0, from), new Vector3(door.x, 0, to), new Vector3(door.x, top, to), new Vector3(door.x, top, from)], camera, width, height);
  if (!way) return null;
  const [x, y] = [Math.max(seen.x, way.x), Math.max(seen.y, way.y)];
  const both = { x, y, width: Math.min(seen.x + seen.width, way.x + way.width) - x, height: Math.min(seen.y + seen.height, way.y + way.height) - y };

  return both.width < 2 || both.height < 2 ? null : both;
}

/**
 * Sets a camera in the yard to the eye in the room, with the glass as its near plane: rain and snow stay outside, and
 * the shelter's own wall does not stand in the way. `eye` must be up to date and look from inside.
 */
export function standAtWindow(yardCamera: PerspectiveCamera, eye: PerspectiveCamera, roomsToYard: Matrix4): void {
  yardCamera.near = eye.near;
  yardCamera.aspect = eye.aspect;
  yardCamera.fov = eye.fov;
  yardCamera.clearViewOffset();
  yardCamera.updateProjectionMatrix();
  yardCamera.matrixWorld.multiplyMatrices(roomsToYard, eye.matrixWorld).decompose(yardCamera.position, yardCamera.quaternion, yardCamera.scale);
  yardCamera.updateMatrixWorld(true);
  // Eric Lengyel, "Oblique View Frustum Depth Projection and Clipping"
  const out = new Vector3(0, 0, 1).transformDirection(roomsToYard);
  const point = new Vector3(GLASS.left, GLASS.low, GLASS.z - 0.01).applyMatrix4(roomsToYard);
  const normal = out.clone().transformDirection(yardCamera.matrixWorldInverse);
  const plane = new Vector4(normal.x, normal.y, normal.z, -normal.dot(point.applyMatrix4(yardCamera.matrixWorldInverse)));
  const p = yardCamera.projectionMatrix.elements;
  const far = new Vector4((Math.sign(plane.x) + p[8]) / p[0], (Math.sign(plane.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
  // Half of the usual scale pushes the tilted far plane well past the horizon
  plane.multiplyScalar(1 / plane.dot(far));
  p[2] = plane.x;
  p[6] = plane.y;
  p[10] = plane.z + 1;
  p[14] = plane.w;
  yardCamera.projectionMatrixInverse.copy(yardCamera.projectionMatrix).invert();
}
