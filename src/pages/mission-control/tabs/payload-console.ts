import { BaseElement } from '@app/components/base-element';
import { html } from '@app/engine/utils/development/formatter';
import { qs } from '@app/engine/utils/query-selector';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { downloadCommand, PAYLOAD_COMMANDS, PayloadCheckoutManager } from '@app/payload-checkout/payload-checkout-manager';
import type { PayloadCommandRecord, PayloadView } from '@app/payload-checkout/payload-session-api';
import './payload-tab.css';

const COMMAND_TEXT: Record<string, string> = {
  SET_MODE: 'Set mode',
  SET_EQUIPMENT: 'Move cover',
  SET_POINTING: 'Point camera (FLIGHT)',
  CAPTURE: 'Capture',
  LIST_IMAGES: 'List images',
  GET_IMAGE: 'Download',
};

const STAGE_CLASS: Record<string, string> = { completed: 'good', rejected: 'bad', refused: 'bad', failed: 'bad', accepted: 'busy', sent: 'busy' };

type Bay = 'a' | 'b';
export type SentCommand = keyof typeof PAYLOAD_COMMANDS;

export const clock = (utcMs: number): string => `${new Date(utcMs).toISOString().slice(11, 19)}Z`;
const escapeText = (text: string): string => text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;');

export function countdown(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(s / 60);
  const rest = String(s % 60).padStart(2, '0');
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/**
 * PayloadConsole - what every REED-1 console has: contact and camera state, two
 * picture bays, the image list, the commands and their history. A mission's own
 * tab adds the column on the right. It only shows what the ground system knows;
 * PayloadCheckoutManager judges what the player files.
 */
export abstract class PayloadConsole extends BaseElement {
  private static readonly UPDATE_INTERVAL_MS = 250;
  private static readonly MAX_COMMAND_ROWS = 6;

  private readonly boundUpdateHandler_: () => void;
  private readonly pictureUrls_ = new Map<number, string>();
  private readonly bays_: Record<Bay, number | null> = { a: null, b: null };
  private readonly rendered_ = new Map<string, string>();
  private lastSyncTime_ = 0;

  /** The first sync waits for activate(), when the fields of the mission's own tab exist. */
  constructor(containerId: string) {
    super();
    this.init_(containerId, 'replace');
    this.dom_ = qs('.payload-tab');
    this.dom_.addEventListener('click', (event) => this.onClick_(event));
    this.boundUpdateHandler_ = this.throttledSync_.bind(this);
    EventBus.getInstance().on(Events.UPDATE, this.boundUpdateHandler_);
  }

  /** A getter: the page is written before the fields of a subclass exist. */
  protected abstract get buttons_(): ReadonlyArray<readonly [SentCommand, string]>;
  /** Cards in the right column. */
  protected abstract sideHtml_(): string;
  /** After the shared parts are up to date. */
  protected abstract syncSide_(view: PayloadView, manager: PayloadCheckoutManager): void;
  /** A button that is not a command and does not show a picture. */
  protected abstract press_(button: HTMLElement, manager: PayloadCheckoutManager): void;
  /** Goes after a picture's number in the list of the filing card. */
  protected abstract pictureNote_(imageId: number, manager: PayloadCheckoutManager): string;

  protected get html_(): string {
    const bay = (id: Bay, name: string): string => html`
      <figure class="pl-bay" data-bay="${id}">
        <div class="pl-screen"><img alt="" hidden /><span class="pl-screen-note">No picture</span></div>
        <figcaption><span class="pl-bay-name">${name}</span><span class="pl-bay-facts"></span></figcaption>
      </figure>`;
    const button = (command: SentCommand, text: string): string => html`<button type="button" class="btn btn-outline-secondary" data-command="${command}">${text}</button>`;

    return html`
      <div class="payload-tab">
        <div class="pl-status">
          <h2 class="pl-title">REED-1 Camera</h2>
          <dl>
            <div><dt>Contact</dt><dd id="pl-contact">--</dd></div>
            <div><dt id="pl-pass-name">Next pass</dt><dd id="pl-pass">--</dd></div>
            <div><dt>Mode</dt><dd id="pl-mode">--</dd></div>
            <div><dt>Cover</dt><dd id="pl-cover">--</dd></div>
            <div><dt>UTC</dt><dd id="pl-utc">--</dd></div>
          </dl>
        </div>
        <div class="pl-grid">
          <div class="pl-column">
          <section class="card pl-pictures">
            <div class="card-header"><h3 class="card-title">Pictures</h3></div>
            <div class="card-body">
              <div class="pl-bays">${bay('a', 'Bay A')}${bay('b', 'Bay B')}</div>
              <table class="table table-sm pl-table mb-0">
                <thead><tr><th>ID</th><th>Captured</th><th>On the ground</th><th></th></tr></thead>
                <tbody id="pl-images"></tbody>
              </table>
            </div>
          </section>
          <section class="card pl-commands">
            <div class="card-header"><h3 class="card-title">Commands</h3></div>
            <div class="card-body">
              <div class="pl-buttons">
                ${this.buttons_.map(([command, text]) => button(command, text)).join('')}
              </div>
              <p id="pl-command-note" class="pl-note" role="status"></p>
              <table class="table table-sm pl-table mb-0">
                <thead><tr><th>Sent</th><th>Command</th><th>State</th><th>Answer</th></tr></thead>
                <tbody id="pl-history"></tbody>
              </table>
            </div>
          </section>
          </div>
          <div class="pl-column">${this.sideHtml_()}</div>
        </div>
      </div>`;
  }

  protected addEventListeners_(): void {
    // The constructor adds one click handler, once dom_ is the tab itself
  }

  private onClick_(event: Event): void {
    const target = (event.target as HTMLElement).closest<HTMLElement>('button');
    if (!target) {
      return;
    }
    const manager = PayloadCheckoutManager.getInstance();
    const { command, download, view } = target.dataset;
    if (command) {
      manager.send(PAYLOAD_COMMANDS[command as SentCommand]);
    } else if (download) {
      manager.send(downloadCommand(Number(download)));
    } else if (view) {
      this.show_(Number(view));
    } else {
      this.press_(target, manager);
    }
    this.sync_();
  }

  protected get chosenPicture_(): number {
    return Number(this.el_<HTMLSelectElement>('pl-picture').value);
  }

  protected say_(text: string, tone: 'good' | 'bad'): void {
    const verdict = this.el_('pl-verdict');
    verdict.textContent = text;
    verdict.dataset.tone = tone;
  }

  /** The dark reference, or else the first picture, stays in bay A. Every other one goes to bay B. */
  private show_(imageId: number): void {
    this.bays_[this.bays_.a === null || this.bays_.a === imageId ? 'a' : 'b'] = imageId;
  }

  private throttledSync_(): void {
    const now = Date.now();
    if (now - this.lastSyncTime_ >= PayloadConsole.UPDATE_INTERVAL_MS && this.dom_?.style.display !== 'none') {
      this.lastSyncTime_ = now;
      this.sync_();
    }
  }

  private sync_(): void {
    const manager = PayloadCheckoutManager.getInstance();
    const { view } = manager;
    if (manager.hasFailed || !view) {
      this.write_('pl-command-note', manager.hasFailed ? 'The REED-1 ground system did not start. Reload the mission to try again.' : 'Starting the REED-1 ground system.');
      this.enableCommands_(false);
      return;
    }
    this.syncStatus_(view, manager.isCatchingUp);
    this.syncPictures_(view, manager);
    this.syncHistory_(view.commands);
    this.syncSide_(view, manager);
  }

  private syncStatus_(view: PayloadView, isCatchingUp: boolean): void {
    this.write_('pl-contact', view.isInContact ? 'IN CONTACT' : 'NO CONTACT');
    this.el_('pl-contact').dataset.tone = view.isInContact ? 'good' : 'off';
    this.write_('pl-pass-name', view.nextPass?.kind === 'set' ? 'Pass ends in' : 'Next pass in');
    this.write_('pl-pass', view.nextPass ? countdown(view.nextPass.inS) : '--');
    this.write_('pl-mode', view.mode ?? '--');
    this.write_('pl-cover', view.cover === null ? '--' : `${view.cover}${view.isInContact ? '' : ' (last known)'}`);
    this.write_('pl-utc', clock(view.utcMs));

    let note = '';
    if (isCatchingUp) {
      note = 'Following the clock.';
    } else if (!view.isInContact && !view.nextPass) {
      note = 'No more passes are planned for this shift. Restart the mission to try again.';
    } else if (!view.isInContact) {
      note = 'Commands need a live pass. REED-1 is below the horizon.';
    } else if (view.refuseReason) {
      note = view.refuseReason;
    }
    this.write_('pl-command-note', note);
    this.enableCommands_(note === '');
  }

  private enableCommands_(isEnabled: boolean): void {
    for (const button of this.dom_?.querySelectorAll<HTMLButtonElement>('[data-command], [data-download]') ?? []) {
      button.disabled = !isEnabled;
    }
  }

  private syncPictures_(view: PayloadView, manager: PayloadCheckoutManager): void {
    const { pictures } = manager.desk.state;
    for (const { imageId } of pictures) {
      const jpeg = !this.pictureUrls_.has(imageId) && manager.picture(imageId);
      if (jpeg) {
        this.pictureUrls_.set(imageId, URL.createObjectURL(new Blob([new Uint8Array(jpeg)], { type: 'image/jpeg' })));
        this.show_(imageId);
      }
    }
    this.syncBay_('a', manager);
    this.syncBay_('b', manager);

    const ids = [...new Set([...view.listed, ...view.images].map((image) => image.imageId))].sort((a, b) => a - b);
    const rows = ids.map((id) => {
      const file = view.images.find((image) => image.imageId === id);
      const capturedMs = file?.capturedUtcMs ?? view.listed.find((image) => image.imageId === id)?.capturedUtcMs;
      const isHere = this.pictureUrls_.has(id);
      let state = 'Not downloaded';
      if (file) {
        state = file.status === 'ok' ? `Verified, ${file.chunksHave}/${file.chunksTotal} parts` : `${file.status}, ${file.chunksHave}/${file.chunksTotal} parts`;
      }
      if (manager.isUnreadable(id)) {
        state = 'Arrived, but this browser cannot show it. Reload the mission.';
      }
      const action = isHere
        ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-view="${id}">Show</button>`
        : `<button type="button" class="btn btn-sm btn-outline-secondary" data-download="${id}"${this.el_('pl-command-note').textContent ? ' disabled' : ''}>Download</button>`;
      return `<tr><td>${id}</td><td>${capturedMs ? clock(capturedMs) : '--'}</td><td>${state}</td><td class="text-end">${action}</td></tr>`;
    });
    this.replace_('pl-images', rows.join('') || '<tr><td colspan="4">No image list yet</td></tr>');

    this.replace_('pl-picture', [...this.pictureUrls_.keys()].map((id) => `<option value="${id}">${id}${this.pictureNote_(id, manager)}</option>`).join(''));
  }

  private syncBay_(bay: Bay, manager: PayloadCheckoutManager): void {
    const imageId = this.bays_[bay];
    const url = imageId === null ? undefined : this.pictureUrls_.get(imageId);
    const frame = this.dom_?.querySelector<HTMLElement>(`[data-bay="${bay}"]`);
    const image = frame?.querySelector('img');
    const facts = frame?.querySelector('.pl-bay-facts');
    if (!frame || !image || !facts || !url) {
      return;
    }
    if (image.src !== url) {
      image.src = url;
      image.alt = `Picture ${imageId}`;
      image.hidden = false;
      frame.querySelector('.pl-screen-note')?.remove();
    }
    const picture = manager.desk.state.pictures.find((p) => p.imageId === imageId);
    const text = picture ? `ID ${imageId} · captured ${clock(picture.capturedAtMs)} · checksum OK · peak level ${picture.brightest} of 255` : '';
    if (facts.textContent !== text) {
      facts.textContent = text;
    }
  }

  private syncHistory_(commands: readonly PayloadCommandRecord[]): void {
    const rows = commands
      .slice(0, PayloadConsole.MAX_COMMAND_ROWS)
      .map(
        (c) =>
          `<tr><td>${clock(c.issuedAtMs)}</td><td>${COMMAND_TEXT[c.name] ?? escapeText(c.name)}</td><td class="pl-stage" data-tone="${STAGE_CLASS[c.stage] ?? 'bad'}">${escapeText(c.stage)}</td><td>${escapeText(c.reason ?? c.answer ?? '')}</td></tr>`
      );
    this.replace_('pl-history', rows.join('') || '<tr><td colspan="4">No commands yet</td></tr>');
  }

  protected el_<T extends HTMLElement = HTMLElement>(id: string): T {
    return qs<T>(`#${id}`, this.dom_ ?? undefined);
  }

  protected write_(id: string, text: string): void {
    const element = this.el_(id);
    if (element.textContent !== text) {
      element.textContent = text;
    }
  }

  /** Writes rows only when they changed, and keeps the choice in a list box. */
  protected replace_(id: string, markup: string): void {
    if (this.rendered_.get(id) === markup) {
      return;
    }
    this.rendered_.set(id, markup);
    const element = this.el_(id);
    const chosen = element instanceof HTMLSelectElement ? element.value : '';
    element.innerHTML = markup;
    if (element instanceof HTMLSelectElement && chosen) {
      element.value = chosen;
    }
  }

  public activate(): void {
    if (this.dom_) {
      this.dom_.style.display = 'block';
    }
    this.sync_();
  }

  public deactivate(): void {
    if (this.dom_) {
      this.dom_.style.display = 'none';
    }
  }

  public dispose(): void {
    EventBus.getInstance().off(Events.UPDATE, this.boundUpdateHandler_);
    for (const url of this.pictureUrls_.values()) {
      URL.revokeObjectURL(url);
    }
    this.dom_?.remove();
  }
}
