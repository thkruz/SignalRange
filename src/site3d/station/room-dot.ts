/**
 * @file room-dot - The dot in the middle of the view, and the light on what it points at
 * @description What the dot meets is a name that hangs in the room, a cable, or the front of a thing, in this order. The
 * front is outlined as it stands in the picture. While Tab is held everything that can be used is lit.
 */

import { type PerspectiveCamera, Vector3 } from 'three';
import { litThings } from '../interaction/highlight';
import { cornersOf, distanceTo, type Face } from './faces';
import type { Tag } from './tags';

/** Asking the cables is much work for each picture; the hand does not notice this delay */
const ASK_MS = 90;
/** A thin cable is only a few pixels wide, so one just beside the dot counts as well */
export const REACH = [[0, 0], ...Array.from({ length: 8 }, (_, i) => [5 * Math.cos((i * Math.PI) / 4), 5 * Math.sin((i * Math.PI) / 4)])];
const NAME_ROOM_PX = 6;
const SVG = 'http://www.w3.org/2000/svg';

export interface DotTag {
  readonly tag: Tag;
  readonly button: HTMLButtonElement;
}
export interface DotCable {
  readonly id: string;
  readonly name: string;
}
export interface DotScene {
  readonly tags: readonly DotTag[];
  readonly cables: readonly DotCable[];
  /** Pictures of the room are drawn with this */
  readonly eye: PerspectiveCamera;
  readonly width: number;
  readonly height: number;
  readonly isAll: boolean;
  /** The cable that was read stays lit */
  readonly read: string | undefined;
  readonly cableAt?: (x: number, y: number) => string | undefined;
  readonly showCable?: (...ids: string[]) => void;
  readonly unitAt?: (x: number, y: number) => string | undefined;
  readonly lampsOf?: (unit: string) => string;
}
export type Aimed = { readonly tag: Tag; readonly cable?: undefined } | { readonly cable: string };

const TAG = 'tag:';
const CABLE = 'cable:';

export class RoomDot {
  readonly el = document.createElement('div');
  private readonly lines_ = document.createElementNS(SVG, 'svg');
  private readonly name_ = document.createElement('p');
  private aimed_: Aimed | null = null;
  private askedMs_ = Number.NEGATIVE_INFINITY;
  private askedFor_ = '';
  private cable_: string | undefined;
  private unit_: string | undefined;
  /** It is under the dot and not beside it */
  private isExact_ = false;
  private litCables_ = '';
  private drawn_ = '';

  constructor() {
    this.el.className = 'station-room-aim';
    this.el.setAttribute('aria-hidden', 'true');
    const dot = Object.assign(document.createElement('i'), { className: 'station-room-dot' });
    const ask = Object.assign(document.createElement('p'), { className: 'station-room-ask', textContent: 'Click to look around' });
    this.name_.className = 'station-room-aim-name';
    this.el.append(this.lines_, dot, this.name_, ask);
  }

  /** What a click uses */
  get aimed(): Aimed | null {
    return this.aimed_;
  }

  /** Something else changed the light on the cables, or the player is elsewhere */
  forget(): void {
    this.litCables_ = '?';
    this.askedFor_ = '';
    this.cable_ = undefined;
    this.unit_ = undefined;
  }

  /** The cursor is back: no light and no dot. `words` are those of the unit whose button has the focus. */
  clear(scene: Pick<DotScene, 'tags' | 'read' | 'showCable'>, words = ''): void {
    this.aimed_ = null;
    this.askedFor_ = '';
    this.lightCables_(scene.read ? [scene.read] : [], scene.showCable);
    this.draw_('');
    if (this.name_.textContent !== words) this.name_.textContent = words;
    this.el.classList.remove('is-on');
    this.el.classList.toggle('is-told', words !== '');
    for (const { button } of scene.tags) button.classList.remove('is-lit');
  }

  point(scene: DotScene, nowMs: number): void {
    const { tags, cables } = scene;
    const underDot = this.under_(scene, nowMs);
    const inView = tags.flatMap(({ button }, i) => (button.hidden ? [] : [`${TAG}${i}`]));
    const { main, all } = litThings({ isLocked: true, underDot, underCursor: null, focused: null, isShowingAll: scene.isAll, inView });
    const cable = main?.startsWith(CABLE) ? main.slice(CABLE.length) : undefined;
    this.aimed_ = main === null ? null : cable === undefined ? { tag: tags[Number(main.slice(TAG.length))].tag } : { cable };
    const shown = cable ?? scene.read;
    this.lightCables_(scene.isAll ? cables.map(({ id }) => id) : shown === undefined ? [] : [shown], scene.showCable);
    const lit = new Set(all);
    tags.forEach(({ button }, i) => button.classList.toggle('is-lit', lit.has(`${TAG}${i}`)));
    this.draw_(all.flatMap((id) => (id.startsWith(TAG) ? [this.outline_(scene, tags[Number(id.slice(TAG.length))].tag, id === main)] : [])).join(''));
    // A unit's lamps are told in words under the dot, where a cable's name goes
    const name = cable !== undefined ? (cables.find(({ id }) => id === cable)?.name ?? '') : this.unit_ === undefined ? '' : (scene.lampsOf?.(this.unit_) ?? '');
    if (this.name_.textContent !== name) this.name_.textContent = name;
    this.el.classList.toggle('is-on', main !== null);
    this.el.classList.remove('is-told');
  }

  private under_(scene: DotScene, nowMs: number): string | null {
    const { tags, eye, width, height } = scene;
    const signed = tags.findIndex(({ tag, button }) => {
      if (button.hidden || tag.corners) return false;
      const { x, y } = new Vector3(...tag.at).project(eye);

      return (Math.abs(x) * width) / 2 <= button.offsetWidth / 2 + NAME_ROOM_PX && (Math.abs(y) * height) / 2 <= button.offsetHeight / 2 + NAME_ROOM_PX;
    });
    if (signed >= 0) return `${TAG}${signed}`;

    const isExact = this.askCable_(scene, nowMs);
    if (this.cable_ !== undefined && isExact) return `${CABLE}${this.cable_}`;
    const [px, py, pz] = eye.position.toArray();
    const [dx, dy, dz] = eye.getWorldDirection(new Vector3()).toArray();
    const [near] = tags
      .flatMap(({ tag }, i) => {
        const face = tag.corners ?? tag.face;
        const far = face && distanceTo(face, [px, py, pz], [dx, dy, dz]);

        return far === undefined ? [] : [{ i, far }];
      })
      .sort((a, b) => a.far - b.far);
    if (near) return `${TAG}${near.i}`;

    return this.cable_ === undefined ? null : `${CABLE}${this.cable_}`;
  }

  /** The cable at the dot, or else beside it. Asked again only when the view has changed. */
  private askCable_({ eye, width, height, cableAt, unitAt }: DotScene, nowMs: number): boolean {
    if (!cableAt) return false;
    const view = [...eye.position.toArray(), ...eye.quaternion.toArray()].map((v) => v.toFixed(4)).join();
    if (view === this.askedFor_ || nowMs - this.askedMs_ < ASK_MS) return this.isExact_;
    this.askedFor_ = view;
    this.askedMs_ = nowMs;
    this.cable_ = undefined;
    this.unit_ = unitAt?.(0, 0);
    for (const [i, [x, y]] of REACH.entries()) {
      this.cable_ = cableAt((x / Math.max(1, width)) * 2, (y / Math.max(1, height)) * 2);
      this.isExact_ = i === 0;
      if (this.cable_ !== undefined) break;
    }

    return this.isExact_;
  }

  private lightCables_(ids: readonly string[], showCable?: (...ids: string[]) => void): void {
    const key = ids.join();
    if (key === this.litCables_) return;
    this.litCables_ = key;
    showCable?.(...ids);
  }

  /** The outline of a front in the picture. None when a corner of it is behind the player. */
  private outline_({ eye, width, height }: DotScene, tag: Tag, isMain: boolean): string {
    const face: Face | undefined = tag.corners ?? tag.face;
    const points = face && cornersOf(face).map((p) => new Vector3(...p).project(eye));
    if (!points || points.some(({ z }) => z > 1)) return '';
    const at = points.map(({ x, y }) => `${(((x + 1) * width) / 2).toFixed(1)},${(((1 - y) * height) / 2).toFixed(1)}`).join(' ');

    return `<polygon points="${at}"${isMain ? ' class="is-main"' : ''}/>`;
  }

  private draw_(shapes: string): void {
    if (shapes === this.drawn_) return;
    this.drawn_ = shapes;
    this.lines_.innerHTML = shapes;
  }
}
