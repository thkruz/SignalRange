import { DraggableBox } from '@app/engine/ui/draggable-box';
import { html } from '@app/engine/utils/development/formatter';
import { getEl } from '@app/engine/utils/get-el';
import { displayViewport } from '@app/game-menu/display-viewport';
import { clampBoxTop } from '@app/modal/clamp-box-top';
import { ObjectivesManager } from '@app/objectives/objectives-manager';
import { minimalHudShown } from '@app/presentation/minimal-hud/minimal-hud-policy';
import { revealActiveObjective, updateChecklistWithMotion } from '@app/presentation/transitions';
import { Sfx } from '@app/sound/sfx-enum';
import SoundManager from '@app/sound/sound-manager';
import './draggable-html-box.css';

/** The brief is a page of this site. A key pressed in it stays there, so the page tells the game about Escape. */
const DOCS_ORIGIN = 'https://docs.signalrange.space';
const ESCAPE_MESSAGE = 'signalrange:escape';

export class DraggableHtmlBox extends DraggableBox {
  /** Live boxes, so Escape can close the topmost one */
  private static readonly instances_ = new Set<DraggableHtmlBox>();
  private static isEscapeBound_ = false;

  readonly popupDom: HTMLElement;
  isOpen: boolean = true;
  onClose: () => void;

  /**
   * Escape closes the topmost open popup (brief, checklist, working document).
   * Keys pressed inside the brief's cross-origin iframe never reach this
   * page (nats-s06-F5); handlePageMessage_ takes Escape from there. A key another
   * owner already handled (a decision above this box, a confirm dialog) is left
   * alone, so one press closes one thing.
   */
  private static handleEscape_(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    let top: DraggableHtmlBox | null = null;
    let topZ = -Infinity;
    for (const box of DraggableHtmlBox.instances_) {
      // The box's own element, not a lookup by id: a later scenario reuses the id
      const el = box.boxEl;
      if (!el?.isConnected) {
        // Its page was torn down; forget it
        DraggableHtmlBox.instances_.delete(box);
        continue;
      }
      if (!box.isOpen || el.style.display === 'none') continue;
      const z = Number(el.style.zIndex) || 0;
      if (z > topZ) {
        topZ = z;
        top = box;
      }
    }
    if (top) {
      e.preventDefault();
      SoundManager.getInstance().play(Sfx.UI_BACK);
      top.close();
    }
  }

  /** Escape pressed in the page of an open box counts as pressed on its frame, so the usual order of Escape holds */
  private static handlePageMessage_({ origin, source, data }: MessageEvent): void {
    if (origin !== DOCS_ORIGIN || (data as { type?: unknown } | null)?.type !== ESCAPE_MESSAGE) return;
    for (const box of DraggableHtmlBox.instances_) {
      const frame = box.boxEl?.querySelector('iframe');
      if (!box.isOpen || !frame?.isConnected || !source || frame.contentWindow !== source) continue;
      frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return;
    }
  }

  private readonly htmlId_: string;
  /** What had the focus when the mission brief opened; it gets the focus back on close */
  private opener_: HTMLElement | null = null;

  constructor(title: string, id: string, url?: string, parentId = 'sandbox-page') {
    super(`draggable-html-box-${id}`, {
      title,
      parentId,
      hasSiteDockButton: id === 'checklist',
      boxContentHtml: html`
      <div id="draggable-html-box-content-${id}" ${url ? 'class="draggable-html-box__page" ' : ''}style="width:100%;height:100%;">
        ${
          url
            ? `<iframe src="${url}" title="${title}" style="width:600px;height:600px;max-height:calc(70vh - 49px);border:none;"></iframe>
        <div class="draggable-html-box__foot"><button type="button" class="draggable-html-box__foot-close">Close</button></div>`
            : ''
        }
      </div>
    `.trim(),
    });

    this.htmlId_ = id;
    this.popupDom = getEl(`draggable-html-box-content-${id}`);
    this.popupDom.querySelector('.draggable-html-box__foot-close')?.addEventListener('click', () => this.close());

    // Register this box as opened for objective tracking
    ObjectivesManager.registerOpenedBox(id);

    DraggableHtmlBox.instances_.add(this);
    if (!DraggableHtmlBox.isEscapeBound_) {
      document.addEventListener('keydown', DraggableHtmlBox.handleEscape_);
      window.addEventListener('message', DraggableHtmlBox.handlePageMessage_);
      DraggableHtmlBox.isEscapeBound_ = true;
    }

    this.onOpen();
  }

  /** The Working Document docks in a column beside the Checklist, not over its body (c6-s13-F8, c6-s14-F6) */
  protected override siteDockColumn_(): boolean {
    return this.htmlId_ === 'working-document';
  }

  protected getBoxContentHtml(): string {
    return ''; // Not used
  }

  protected onOpen(): void {
    super.onOpen();
    this.isOpen = true;
  }

  /**
   * On the field console (the tent control is present) the checklist docks at
   * the top right on first open, clear of the Site scene hotspots; elsewhere
   * it centres as before. The player can still drag it (c6-s02-F5).
   */
  protected placeOnFirstOpen(boxContent: HTMLElement): void {
    if (this.boxId !== 'draggable-html-box-checklist' || !document.getElementById('tent-control')) {
      super.placeOnFirstOpen(boxContent);
      return;
    }
    // Narrow and top-right: the strip beside the scene is empty, while a bottom dock covered the Service checks table (c6-s02-F5)
    this.dockBesideSite_(boxContent, false);
  }

  /** The checklist re-opens (objective change, icon click) docked beside the Site stage, never at a dragged spot */
  protected shouldRedockOnOpen(): boolean {
    return this.boxId === 'draggable-html-box-checklist' && this.canDockBesideSite();
  }

  open(cb?: () => void): void {
    const active = document.activeElement as HTMLElement | null;
    if (this.htmlId_ === 'mission-brief' && active !== document.body && !this.boxEl?.contains(active)) this.opener_ = active;
    super.open(cb);
    const dockBtn = this.boxEl?.querySelector<HTMLElement>('.draggable-box__site-dock-btn');
    if (dockBtn) {
      const dockable = this.canDockBesideSite();
      dockBtn.style.display = dockable ? '' : 'none';
      dockBtn.closest('.draggable-box__title-bar')?.classList.toggle('has-site-dock', dockable);
    }
    this.isOpen = true;
    this.keepOnScreen_();
    revealActiveObjective(this.popupDom);
  }

  /** The checklist grows with its current step: pull it back up when its foot leaves the screen */
  private keepOnScreen_(): void {
    const el = this.boxEl;
    if (this.boxId !== 'draggable-html-box-checklist' || !el?.offsetHeight) return;
    const top = parseFloat(el.style.top);
    if (Number.isFinite(top)) el.style.top = `${clampBoxTop(top, el.offsetHeight, displayViewport().height, window.scrollY)}px`;
  }

  /**
   * An objective change brings the checklist back to its dock: a dragged open box returns to the strip, and a closed
   * one re-opens there so the player sees the new open rows (c6-s02-F5). No-op where the checklist is not docked,
   * and under the field HUD, where the checklist lives on the clipboard and opens only when the player turns to it.
   */
  redockForObjectiveChange(): void {
    if (minimalHudShown()) return;
    if (this.shouldRedockOnOpen()) {
      this.open();
    }
  }

  updateContent(lastChecklistHtml_: string) {
    updateChecklistWithMotion(this.popupDom, lastChecklistHtml_);
    this.keepOnScreen_();
  }

  close(cb?: () => void): void {
    // Only when the focus would otherwise be lost: a player who moved on to something else keeps it
    const active = document.activeElement;
    const holdsFocus = active === document.body || !!this.boxEl?.contains(active);
    super.close(cb);
    if (holdsFocus && this.opener_?.isConnected) this.opener_.focus();
    this.opener_ = null;
    if (this.onClose) {
      this.onClose();
    }
    this.isOpen = false;
  }
}
