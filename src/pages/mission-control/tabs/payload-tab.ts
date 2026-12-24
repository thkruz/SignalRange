import { html } from '@app/engine/utils/development/formatter';
import { FRAME_LABELS, type FrameLabel, type Judgement, type RefusalReason } from '@app/payload-checkout/black-frame';
import { PayloadCheckoutManager } from '@app/payload-checkout/payload-checkout-manager';
import type { PayloadView } from '@app/payload-checkout/payload-session-api';
import { clock, PayloadConsole } from './payload-console';

const LABEL_TEXT: Record<FrameLabel, string> = {
  'dark-reference': 'Dark reference',
  'missing-data': 'Missing data',
  'camera-fault': 'Camera fault',
};

/** Says which evidence disagrees, not which answer is right. */
const REFUSAL_TEXT: Record<RefusalReason, string> = {
  'picture-not-verified': 'That picture is not on the ground with a verified checksum.',
  'picture-has-data': 'That picture is not black. It needs no label.',
  'picture-is-complete': 'Every byte arrived and the checksum matches. Nothing is missing from this file.',
  'reading-not-found': 'Pick a cover reading from the telemetry log.',
  'reading-not-at-capture': 'That reading was not taken next to the capture. Compare its time with the capture time.',
  'reading-does-not-explain': 'The readings around the capture do not agree on CLOSED, so they do not explain a black picture.',
  'reading-pending': 'Telemetry has no cover reading after that capture yet. Wait for the next one.',
  'cover-explains-frame': 'Telemetry gives another reason for the black picture. Read the cover state at the capture time.',
  'dark-reference-missing': 'File the dark reference first. The camera check compares two pictures.',
  'no-completed-capture': 'No completed capture on this console made that picture.',
  'taken-before-reference': 'That picture is older than the dark reference. It cannot show what changed after it.',
  'cover-not-open': 'Telemetry does not show the cover OPEN on both sides of that capture. Take the picture again with the cover open.',
  'picture-is-dark': 'That picture is black. It shows that the cover closes, not that the camera sees.',
};

/**
 * PayloadTab - camera checkout console
 *
 * Adds the cover telemetry log, and the shift log where the player files what
 * each picture proves.
 *
 * Only registered when the scenario declares settings.payloadCheckout.
 */
export class PayloadTab extends PayloadConsole {
  private loggedReadings_ = 0;
  private citedAtMs_: number | null = null;

  protected get buttons_() {
    return [
      ['openCover', 'Open cover'],
      ['closeCover', 'Close cover'],
      ['capture', 'Capture'],
      ['list', 'List images'],
    ] as const;
  }

  protected sideHtml_(): string {
    const labels = FRAME_LABELS.map(
      (label) => html`
        <label class="form-check mb-1">
          <input class="form-check-input" type="radio" name="pl-label" value="${label}" />
          <span class="form-check-label">${LABEL_TEXT[label]}</span>
        </label>`
    ).join('');

    return html`
          <section class="card pl-telemetry">
            <div class="card-header"><h3 class="card-title">Cover telemetry</h3></div>
            <div class="card-body p-0"><ol id="pl-readings" class="pl-readings" aria-label="Cover readings, newest first"></ol></div>
          </section>
          <section class="card pl-filing">
            <div class="card-header"><h3 class="card-title">Shift log</h3></div>
            <div class="card-body">
              <label class="pl-field">Picture <select id="pl-picture" class="form-select form-select-sm"></select></label>
              <div class="pl-field">Cover reading <output id="pl-cited">Pick one in the telemetry log</output></div>
              <fieldset class="pl-field"><legend>This picture is</legend>${labels}</fieldset>
              <div class="pl-buttons">
                <button type="button" class="btn btn-primary" id="pl-file" disabled>File label</button>
                <button type="button" class="btn btn-outline-primary" id="pl-approve" disabled>Approve camera with this picture</button>
              </div>
              <p id="pl-verdict" class="pl-verdict" role="status"></p>
              <ul id="pl-record" class="pl-record"></ul>
            </div>
          </section>`;
  }

  protected press_(button: HTMLElement, manager: PayloadCheckoutManager): void {
    const { reading } = button.dataset;
    if (reading) {
      this.cite_(Number(reading));
    } else if (button.id === 'pl-file') {
      this.file_(manager);
    } else if (button.id === 'pl-approve') {
      this.tell_(manager.approve(this.chosenPicture_), 'Camera approved. The entry is in the shift log.');
    }
  }

  protected pictureNote_(imageId: number, manager: PayloadCheckoutManager): string {
    return imageId === manager.desk.state.record.darkReferenceId ? ' (dark reference)' : '';
  }

  protected syncSide_(_view: PayloadView, manager: PayloadCheckoutManager): void {
    const hasPicture = manager.desk.state.pictures.length > 0;
    this.el_<HTMLButtonElement>('pl-file').disabled = !hasPicture;
    this.el_<HTMLButtonElement>('pl-approve').disabled = !hasPicture;
    this.syncReadings_(manager);
    this.syncRecord_(manager);
  }

  private file_(manager: PayloadCheckoutManager): void {
    const label = this.dom_?.querySelector<HTMLInputElement>('input[name="pl-label"]:checked')?.value as FrameLabel | undefined;
    if (!label || this.citedAtMs_ === null) {
      this.say_('Pick a cover reading and a label first.', 'bad');
      return;
    }
    const imageId = this.chosenPicture_;
    const judgement = manager.label({ imageId, label, citedReadingAtMs: this.citedAtMs_ });
    const reference = manager.desk.state.record.darkReferenceId;
    this.tell_(judgement, reference === imageId ? 'Filed as a dark reference.' : `Right. Picture ${reference} is older and stays the dark reference.`);
  }

  private tell_(judgement: Judgement, success: string): void {
    if ('reason' in judgement) {
      this.say_(REFUSAL_TEXT[judgement.reason], 'bad');
    } else {
      this.say_(success, 'good');
    }
  }

  private cite_(atMs: number): void {
    this.citedAtMs_ = atMs;
    const reading = PayloadCheckoutManager.getInstance().desk.state.coverReadings.find((r) => r.atMs === atMs);
    this.el_('pl-cited').textContent = reading ? `${clock(atMs)} ${reading.cover}` : '--';
    for (const row of this.el_('pl-readings').querySelectorAll('button')) {
      row.setAttribute('aria-pressed', String(Number(row.dataset.reading) === atMs));
    }
  }

  /** Adds rows at the top, so a row the player is on keeps its focus. */
  private syncReadings_(manager: PayloadCheckoutManager): void {
    const { coverReadings } = manager.desk.state;
    const list = this.el_('pl-readings');
    for (const { atMs, cover } of coverReadings.slice(this.loggedReadings_)) {
      list.insertAdjacentHTML(
        'afterbegin',
        `<li><button type="button" data-reading="${atMs}" aria-pressed="false"><span>${clock(atMs)}</span><span class="pl-cover-${cover.toLowerCase()}">${cover}</span></button></li>`
      );
    }
    this.loggedReadings_ = coverReadings.length;
  }

  private syncRecord_(manager: PayloadCheckoutManager): void {
    const { darkReferenceId, approvedId } = manager.desk.state.record;
    this.replace_(
      'pl-record',
      [
        darkReferenceId === null ? '' : `<li>Picture ${darkReferenceId}: dark reference, cover CLOSED</li>`,
        approvedId === null ? '' : `<li>Picture ${approvedId}: camera approved, cover OPEN</li>`,
      ].join('')
    );
  }
}
