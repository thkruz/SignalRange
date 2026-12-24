/** @file scene-views - The choice at the top of the editor between the bare scene and the equipment of one mission */
import type { PartKey, PartsCatalog, SiteLayout, Vec3 } from '../../layout/site-layout';
import { el } from '../dom';
import type { StationMission } from '../mission-parts';
import { type Extent, overlapsOf } from './overlaps';
import type { SceneRoom } from './scene-room';
import type { SceneSite, SceneView } from './scene-site';

/** The pieces that are not in every view, and not in this one */
export function hiddenIn(views: readonly SceneView[], id: string): Set<PartKey> {
  const here = new Set(views.find((v) => v.id === id)?.parts);

  return new Set(views.flatMap((v) => v.parts).filter((part) => !here.has(part)));
}

/** The missions that a piece is out in */
export function withPieces(
  needs: ReadonlyMap<PartKey, readonly StationMission[]>,
  views: readonly SceneView[],
  missions: readonly StationMission[]
): Map<PartKey, readonly StationMission[]> {
  const all = new Map(needs);
  for (const part of new Set(views.flatMap((v) => v.parts))) {
    const ids = new Set(views.filter((v) => v.id !== '' && v.parts.includes(part)).map((v) => v.id));
    const with_ = missions.filter((m) => ids.has(m.id));
    if (with_.length > 0) all.set(part, with_);
  }

  return all;
}

export class SceneViews {
  private id_ = '';

  private constructor(
    readonly views: readonly SceneView[],
    private readonly room_: SceneRoom,
    private readonly extents_: ReadonlyMap<PartKey, Extent>
  ) {
    room_.hidden = hiddenIn(views, '');
  }

  static async of(site: SceneSite, layout: SiteLayout, room: SceneRoom): Promise<SceneViews | undefined> {
    const views = await site.views?.();

    return views && new SceneViews(views, room, await room.extentsOf(layout, new Set(views.flatMap((v) => v.parts))));
  }

  isHidden(part: PartKey): boolean {
    return this.room_.hidden.has(part);
  }

  /** False if it is the view that was there */
  show(id: string): boolean {
    if (id === this.id_) return false;
    this.id_ = id;
    this.room_.hidden = hiddenIn(this.views, id);

    return true;
  }

  /** @param redraw Runs after another view was chosen */
  choice(redraw: (view: SceneView) => void): HTMLElement {
    const select = el(
      'select',
      { className: 'level-editor-spots', ariaLabel: 'Show', name: 'scene-view' },
      ...this.views.map((v) => el('option', { value: v.id, textContent: v.name, selected: v.id === this.id_ }))
    );
    select.onchange = () => {
      const view = this.views.find((v) => v.id === select.value);
      if (!view) return;
      this.show(view.id);
      redraw(view);
    };

    return select;
  }

  /** In every mission, also those that are not shown */
  problems(layout: SiteLayout, catalog: PartsCatalog): { readonly text: string; readonly at: Vec3; readonly part: PartKey; readonly view?: string }[] {
    return overlapsOf(layout, catalog, this.views, this.extents_).map(({ a, b, depth, at, views }) => ({
      text: `${a} and ${b} overlap by ${Math.round(depth * 1000)} mm in ${views.map((v) => v.name).join(', ')}.`,
      at,
      part: a,
      // The view that is shown, when it is seen there
      view: (views.find((v) => v.id === this.id_) ?? views[0]).id,
    }));
  }
}
