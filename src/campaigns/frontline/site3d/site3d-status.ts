/**
 * @file site3d-status - What stands in place of the picture while the 3D site is not there
 * @description The site is only shown in 3D: while it loads, or after it failed, the player reads a line of text
 * and after a failure can try again.
 */

import type { SiteMode3d } from './site3d-map';
import { Site3dStage } from './site3d-stage';
import type { SiteState } from './site3d-state';

const TEXT = {
  loading: 'Loading the 3D site',
  failed: 'The 3D site did not load.',
  none: 'This browser cannot show 3D.',
};

/**
 * Put the status line into `parent`, or take it away when the site is up. Rewritten only when it changes, so the
 * button under the pointer stays the same one.
 */
export function syncSite3dStatus(parent: HTMLElement, mode: SiteMode3d, state: () => SiteState | null): void {
  const stage = Site3dStage.getInstance();
  let kind: keyof typeof TEXT | null = 'loading';
  if (stage.isReady(mode)) kind = null;
  else if (!Site3dStage.supported() || (stage.failedOn(mode) && !stage.canRetry())) kind = 'none';
  else if (stage.failedOn(mode)) kind = 'failed';

  let box = parent.querySelector<HTMLElement>(':scope > .site3d-status');
  if (!kind) {
    box?.remove();

    return;
  }
  if (box?.dataset.kind === kind) return;
  if (!box) {
    box = document.createElement('div') as unknown as HTMLElement;
    box.className = 'site3d-status';
    box.setAttribute('role', 'status');
    parent.append(box);
  }
  box.dataset.kind = kind;
  box.replaceChildren(Object.assign(document.createElement('p'), { textContent: TEXT[kind] }));
  if (kind !== 'failed') return;
  const again = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-outline-warning', textContent: 'Try again' });
  again.addEventListener('click', () => {
    const now = state();
    if (!now) return;
    stage.load(mode, now);
    syncSite3dStatus(parent, mode, state);
  });
  box.append(again);
}
