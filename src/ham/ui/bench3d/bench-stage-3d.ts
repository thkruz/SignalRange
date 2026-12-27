/**
 * @file bench-stage-3d - The one 3D bench picture of the app
 */

import { SceneStage } from '@app/site3d/interaction/stage';
import type { BenchScene3d, BenchView3dState } from './bench-scene-3d';

export class Bench3dStage extends SceneStage<string, BenchView3dState, BenchScene3d> {
  private static instance_: Bench3dStage | null = null;

  static getInstance(): Bench3dStage {
    if (!Bench3dStage.instance_) {
      let route: BenchView3dState['place']['route'] | null = null;
      const stage = new Bench3dStage({
        open: async (_site, state, step) => {
          route = state.place.route;

          return (await import('./bench-scene-3d')).BenchScene3d.create(state, step);
        },
        route: (_site, from, to) => route?.(from, to) ?? [],
        isIndoors: () => true,
      });
      Bench3dStage.instance_ = stage;
      // For e2e: is the 3D bench up, and is the camera still with everything clickable
      if (__DEV_HOOKS__) (window as unknown as { __bench3d?: unknown }).__bench3d = { status: () => stage.status_, walking: () => stage.isBusy(), stage: () => stage };
    }

    return Bench3dStage.instance_;
  }

  /** The laptop's screen was painted again */
  screenPainted(): void {
    this.scene_?.screenPainted();
    this.changed('picture');
  }

  isUp(): boolean {
    return this.status_ === 'ready';
  }

  hasFailed(): boolean {
    return this.status_ === 'failed';
  }
}
