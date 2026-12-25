/**
 * @file shell-without - Takes things out of the model of a room that the model should not have
 * @description The whiteboard of the equipment room was built inside the shelter door. A new model would need a new light picture,
 * so its triangles are left out as the model is loaded. The source of the model no longer has it: remove this with the next build of the shell.
 */
import { Box3, type Object3D, Vector3 } from 'three';
import { isMesh } from '../scene/load-model';

const WHITEBOARD = new Box3(new Vector3(-3.07, 1.17, 1.45), new Vector3(-2.13, 1.82, 1.601));
/** What the board, its tray, its pens and its eraser are made of. The door around them is painted otherwise. */
const OF_THE_BOARD = new Set(['Print', 'PanelWhite', 'PlasticGrey', 'PanelBlack', 'KeyRed', 'KeyWhite', 'Blue', 'PanelCharcoal', 'CableGrey']);

/** Changes the meshes of `shell`, which must be its own copy; the geometry it shares with others is left as it is */
export function removeWhiteboard(shell: Object3D): number {
  let removed = 0;
  shell.updateMatrixWorld(true);
  shell.traverse((o) => {
    if (!isMesh(o) || !OF_THE_BOARD.has((o.material as { name: string }).name)) return;
    const { index } = o.geometry;
    const position = o.geometry.getAttribute('position');
    const corners = index?.count ?? position.count;
    const point = new Vector3();
    const kept: number[] = [];
    for (let i = 0; i + 2 < corners; i += 3) {
      const triangle = [0, 1, 2].map((k) => index?.getX(i + k) ?? i + k);
      if (!triangle.every((v) => WHITEBOARD.containsPoint(point.fromBufferAttribute(position, v).applyMatrix4(o.matrixWorld)))) kept.push(...triangle);
    }
    if (kept.length === corners) return;
    removed += (corners - kept.length) / 3;
    o.geometry = o.geometry.clone();
    o.geometry.setIndex(kept);
  });

  return removed;
}
