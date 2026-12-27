/**
 * @file site3d-stage - The one 3D view of the Campaign 6 site
 * @description The Site tab and the close-ups share it. When 3D is not available (no graphics hardware, files missing)
 * callers keep the painted views.
 */

import type { Studio } from '@app/site3d/held/board-picture';
import { SceneStage } from '@app/site3d/interaction/stage';
import { camp } from './camp-places';
import { doorWalk, indoors } from './overlay';
import postLayout from './post.json';
import type { SiteScene } from './scene';
import { type SiteMode3d, targetKey } from './site3d-map';
import type { SiteState } from './site3d-state';
import './site3d.css';

export class Site3dStage extends SceneStage<SiteMode3d, SiteState, SiteScene> {
  private static instance_: Site3dStage | null = null;

  static skyBlocked(mode: SiteMode3d, az: number, el: number): boolean {
    const stage = Site3dStage.instance_;
    return stage?.isReady(mode) && stage.scene_ ? stage.scene_.skyBlocked(az, el) : false;
  }

  static getInstance(): Site3dStage {
    if (!Site3dStage.instance_) {
      const stage = new Site3dStage({
        open: async (mode, state, step) => (await import('./scene')).SiteScene.create(mode, mode === 'post' ? postLayout : camp, state, step),
        route: (mode, from, to) => (mode === 'camp' ? doorWalk(from, to) : []),
        isIndoors: (mode, at) => mode === 'camp' && indoors(at),
      });
      Site3dStage.instance_ = stage;
      // For e2e: is the 3D site up, is the camera still with everything clickable, which object (hit) or target (seen) is in front
      // at a place on the picture, and the target of an overlay element (keyOf)
      if (__DEV_HOOKS__) {
        (window as unknown as { __site3d?: unknown }).__site3d = {
          stage: () => stage,
          status: () => stage.status_,
          walking: () => stage.isBusy(),
          hit: (x: number, y: number) => stage.scene_?.hit(x, y) ?? null,
          seen: (x: number, y: number) => stage.scene_?.seen(x, y) ?? null,
          keyOf: targetKey,
          lookedMs: () => stage.lookedMs_,
        };
      }
    }

    return Site3dStage.instance_;
  }

  /** The place the player stands in, to draw something held in it; null without a 3D view */
  studio(): (Studio & { key: string }) | null {
    const pose = this.pose();

    return this.scene_ && this.status_ === 'ready' && pose ? this.scene_.studio(pose) : null;
  }
}
