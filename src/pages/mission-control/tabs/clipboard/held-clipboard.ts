import { Site3dStage } from '@app/campaigns/frontline/site3d/site3d-stage';
import { ImmersiveView } from '@app/presentation/immersive-view';
import { ScenarioManager } from '@app/scenario-manager';
import { HeldBoard, type HeldPage } from '@app/site3d/held/held-board';
import { hideHint } from '@app/site3d/interaction/menu';
import { ClipboardCover } from './clipboard-cover';
import type { ClipboardPage } from './clipboard-shell';
import './held-clipboard.css';

/** Workspace panels of the site view that are sheets on the clipboard */
const PANELS: Record<string, string> = { 'field-handover': 'site-handover-panel', 'field-records': 'site-records-panel' };

const isTextField = (el: Element | null): boolean =>
  el instanceof HTMLTextAreaElement ||
  el instanceof HTMLSelectElement ||
  (el instanceof HTMLInputElement && !/^(?:checkbox|radio|button|submit)$/u.test(el.type)) ||
  (el as HTMLElement | null)?.isContentEditable === true;

/** A window of the game, or something else held in full view, is in front of the clipboard */
const hasWindowInFront = (board: HTMLElement): boolean =>
  [...document.querySelectorAll<HTMLElement>('.modal, dialog[open]')].some((el) => !el.contains(board) && el.getClientRects().length > 0);

/** Borrow a panel from where it stands in the document, and put the same node back there afterwards */
function borrowed(id: string): Pick<HeldPage, 'take' | 'leave'> {
  let panel: HTMLElement | null = null;
  let place: Comment | null = null;

  return {
    take() {
      panel = document.getElementById(id);
      if (!panel) return null;
      place = document.createComment(id);
      panel.before(place);

      return panel;
    },
    leave() {
      if (place?.isConnected && panel) place.replaceWith(panel);
      else panel?.remove();
      panel = null;
      place = null;
    },
  };
}

/**
 * HeldClipboard - The clipboard of an immersive field mission, held up in the 3D scene. Tasks and forms are the same live
 * sheets as everywhere else; putting the board down keeps what was written, folded and scrolled.
 * Asked for with `field:open`, and tells with `field:held` that it is up.
 */
export class HeldClipboard {
  private static instance_: HeldClipboard | null = null;
  private board_: HeldBoard | null = null;
  private cover_: ClipboardCover | null = null;
  private pages_: ClipboardPage[] = [];
  private scrolled_: ReadonlyMap<string, number> = new Map();
  private lastPage_ = 'cover';
  private focusBack_: HTMLElement | null = null;
  /** Something else the player took up while holding the clipboard */
  private other_: string | null = null;
  private readonly unsubscribe_: () => void;

  /** Start listening, when the mission is one without the old screen */
  static install(openClipboard: () => void): void {
    HeldClipboard.dispose();
    if (ScenarioManager.getInstance().settings?.isFieldImmersive) HeldClipboard.instance_ = new HeldClipboard(openClipboard);
  }

  static get(): HeldClipboard | null {
    return HeldClipboard.instance_;
  }

  static dispose(): void {
    HeldClipboard.instance_?.dispose_();
    HeldClipboard.instance_ = null;
  }

  private constructor(private readonly openClipboard_: () => void) {
    document.addEventListener('field:open', this.onOpen_);
    document.addEventListener('field:held', this.onHeld_);
    document.addEventListener('keydown', this.onKey_, true);
    // Something held in full view covers the scene, and the clipboard with it
    this.unsubscribe_ = ImmersiveView.onChange((dialog, change) => {
      if (this.board_ && (change === 'open' || dialog.contains(this.board_.element))) this.putDown(true);
    });
  }

  get isUp(): boolean {
    return this.board_ !== null;
  }

  /** Pick it up; false when there is no 3D scene to hold it in, and the old clipboard must do */
  pickUp(pages: ClipboardPage[], first = this.lastPage_): boolean {
    if (this.board_) return true;
    const stage = Site3dStage.getInstance();
    if (!stage.studio()) return false;
    this.pages_ = pages;
    hideHint();
    this.focusBack_ = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    this.cover_ ??= new ClipboardCover({ held: true, beforeWindow: () => this.putDown(true) });
    const cover = this.cover_;
    cover.refresh();
    const board = new HeldBoard({
      item: 'clipboard',
      label: 'Clipboard',
      pages: this.pages_.flatMap((page): HeldPage[] => {
        const panel = PANELS[page.id];
        if (page.id === 'cover') return [{ id: 'cover', label: 'Task sheet', mark: ['data-field-clipboard', 'cover'], take: () => cover.element }];

        return panel ? [{ id: page.id, label: page.label, badge: page.badge, mark: ['data-field-object', page.id], ...borrowed(panel) }] : [];
      }),
      first: PANELS[first] && !document.getElementById(PANELS[first]) ? 'cover' : first,
      studio: () => stage.studio(),
      onPutDown: () => this.putDown(),
    });
    this.board_ = board;
    this.other_ = null;
    void board.raise(ImmersiveView.topDialog() ?? document.body).then(() => {
      if (this.board_ === board) board.element.focus({ preventScroll: true });
    });
    board.setScrolled(this.scrolled_);
    this.tell_('clipboard');

    return true;
  }

  /** A form asked for from anywhere in the mission: show it on the clipboard. False when it is no sheet of it */
  showSheet(tabId: string): boolean {
    if (!PANELS[tabId] || !document.getElementById(PANELS[tabId])) return false;
    if (!this.board_) {
      this.lastPage_ = tabId;
      this.openClipboard_();
    }

    return this.board_?.show(tabId) ?? false;
  }

  putDown(isInstant = false): void {
    const board = this.board_;
    if (!board) return;
    this.board_ = null;
    this.scrolled_ = new Map(board.scrolled());
    this.lastPage_ = board.activePage ?? 'cover';
    const hadFocus = board.element.contains(document.activeElement);
    board.lower(isInstant);
    if (hadFocus && this.focusBack_?.isConnected) this.focusBack_.focus({ preventScroll: true });
    this.focusBack_ = null;
    this.tell_(this.other_);
  }

  private tell_(item: string | null): void {
    document.dispatchEvent(new CustomEvent('field:held', { detail: { item } }));
  }

  private readonly onOpen_ = (e: Event): void => {
    if ((e as CustomEvent<{ item?: string }>).detail?.item !== 'clipboard') return;
    if (this.board_) this.putDown();
    else this.openClipboard_();
  };

  /** The notebook or the radio is held beside the clipboard; when it goes, the clipboard is still up */
  private readonly onHeld_ = (e: Event): void => {
    const item = (e as CustomEvent<{ item: string | null }>).detail?.item ?? null;
    if (!this.board_ || item === 'clipboard') return;
    this.other_ = item;
    if (item === null) queueMicrotask(() => this.board_ && this.tell_('clipboard'));
  };

  private readonly onKey_ = (e: KeyboardEvent): void => {
    const board = this.board_;
    if (!board || e.repeat || e.ctrlKey || e.altKey || e.metaKey || hasWindowInFront(board.element)) return;
    const isMine = board.element.contains(document.activeElement);
    const isAway = e.key === 'Escape' ? isMine || this.other_ === null : e.key.toLowerCase() === 'c' && !isTextField(document.activeElement);
    if (!isAway) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    this.putDown();
  };

  private dispose_(): void {
    this.putDown(true);
    this.unsubscribe_();
    document.removeEventListener('field:open', this.onOpen_);
    document.removeEventListener('field:held', this.onHeld_);
    document.removeEventListener('keydown', this.onKey_, true);
    this.cover_?.dispose();
    this.cover_ = null;
  }
}
