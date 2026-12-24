import { html } from '@app/engine/utils/development/formatter';
import type { PayloadCheckoutManager } from '@app/payload-checkout/payload-checkout-manager';
import type { PayloadView } from '@app/payload-checkout/payload-session-api';
import { type AngleReading, FRESH_MS, STEADY_DEG, type SurveyJudgement, type SurveyRefusal, type SurveyWindow } from '@app/payload-checkout/survey';
import type { SurveyDesk } from '@app/payload-checkout/survey-desk';
import { clock, countdown, PayloadConsole } from './payload-console';

/** Says which evidence is missing. */
const REFUSAL_TEXT: Record<SurveyRefusal, string> = {
  'no-contact': 'A clearance needs live telemetry. REED-1 is below the horizon.',
  'no-window-soon': 'No window is left in this pass. Clear the camera in the pass that has one.',
  'cover-not-open': 'Telemetry did not read OPEN for the camera cover.',
  'angle-unknown': 'There is no measured angle. An unknown angle clears nothing.',
  'angle-stale': 'The last measured angle was too old to say where the camera looks.',
  'still-turning': `The camera was still turning: the measured angle was above ${STEADY_DEG}°.`,
  'one-reading': `Only one reading was at ${STEADY_DEG}° or less. The rule needs two in a row.`,
  'picture-not-verified': 'That picture is not on the ground with a verified checksum.',
  'no-completed-capture': 'No completed capture on this console made that picture.',
  'outside-window': 'That exposure was not inside a window, so the reach is not under it.',
  'reach-not-in-picture': 'The reach is not in that picture.',
};

const TARGET_TEXT: Record<NonNullable<PayloadView['pointing']>['target'], string> = { OFF: 'None', SUN: 'The Sun', NADIR: 'Straight down', UNKNOWN: 'Unknown' };

const CHART = { width: 320, height: 150, left: 30, bottom: 18, pastMs: 240_000, aheadMs: 120_000, topDeg: 90 };

/**
 * SurveyTab - river survey console
 *
 * Adds the measured pointing angle with the survey window drawn over it, and the
 * river desk's request, where the player clears the camera and files the picture.
 */
export class SurveyTab extends PayloadConsole {
  protected get buttons_() {
    return [
      ['nadir', 'Ask FLIGHT to point straight down'],
      ['openCover', 'Open cover'],
      ['closeCover', 'Close cover'],
      ['capture', 'Capture'],
      ['list', 'List images'],
    ] as const;
  }

  protected sideHtml_(): string {
    return html`
      <section class="card pl-pointing">
        <div class="card-header"><h3 class="card-title">Angle from straight down</h3></div>
        <div class="card-body">
          <div class="pl-angle"><output id="pl-angle">--</output><span id="pl-angle-note"></span></div>
          <div id="pl-chart" class="pl-chart"></div>
          <div class="pl-field">Target <output id="pl-target">--</output></div>
          <div class="pl-field">Last readings <ol id="pl-angles" class="pl-angles"></ol></div>
        </div>
      </section>
      <section class="card pl-filing">
        <div class="card-header"><h3 class="card-title">River desk request</h3></div>
        <div class="card-body">
          <p class="pl-request"><strong id="pl-reach"></strong><span id="pl-window" role="status"></span></p>
          <ol id="pl-windows" class="pl-windows"></ol>
          <p class="pl-note">Rule: cover OPEN, and two readings in a row at ${STEADY_DEG}° or less, before the shutter. One exposure per pass.</p>
          <div class="pl-buttons"><button type="button" class="btn btn-primary" id="pl-clear" disabled>Clear the camera to shoot</button></div>
          <label class="pl-field mt-2">Picture <select id="pl-picture" class="form-select form-select-sm"></select></label>
          <div class="pl-buttons"><button type="button" class="btn btn-outline-primary" id="pl-slot" disabled>File as before the crest</button></div>
          <p id="pl-verdict" class="pl-verdict" role="status"></p>
          <ul id="pl-record" class="pl-record"></ul>
        </div>
      </section>`;
  }

  protected press_(button: HTMLElement, manager: PayloadCheckoutManager): void {
    const { survey } = manager;
    if (survey && button.id === 'pl-clear') {
      this.tell_(survey.clear(), 'Camera cleared for the window of this pass.');
    } else if (survey && button.id === 'pl-slot') {
      this.tell_(survey.fileBeforeCrest(this.chosenPicture_), 'Filed. The river desk has its picture from before the crest.');
    }
  }

  private tell_(judgement: SurveyJudgement, success: string): void {
    if ('reason' in judgement) {
      this.say_(REFUSAL_TEXT[judgement.reason], 'bad');
    } else {
      this.say_(success, 'good');
    }
  }

  protected pictureNote_(imageId: number, manager: PayloadCheckoutManager): string {
    return imageId === manager.survey?.state.record.beforeCrestId ? ' (before the crest)' : '';
  }

  protected syncSide_(view: PayloadView, manager: PayloadCheckoutManager): void {
    const { survey, surveyPlan } = manager;
    if (!survey || !surveyPlan) {
      return;
    }
    this.write_('pl-reach', surveyPlan.reach);
    this.syncAngle_(view, survey);
    this.syncWindows_(view.utcMs, survey);
    this.syncFiling_(manager, survey);
  }

  private syncAngle_(view: PayloadView, survey: SurveyDesk): void {
    const { angles } = survey.state;
    const last = angles.at(-1);
    const isLive = last !== undefined && view.isInContact && view.utcMs - last.atMs <= FRESH_MS;
    this.write_('pl-angle', isLive && last.angleDeg !== null ? `${last.angleDeg.toFixed(1)}°` : '--');
    this.write_('pl-angle-note', isLive ? 'measured' : 'no live reading');
    this.write_('pl-target', view.pointing ? `${TARGET_TEXT[view.pointing.target]}${view.isInContact ? '' : ' (last known)'}` : '--');
    this.replace_(
      'pl-angles',
      angles
        .slice(-4)
        .reverse()
        .map((r) => `<li><span>${clock(r.atMs)}</span><span>${r.angleDeg === null ? 'unknown' : `${r.angleDeg.toFixed(1)}°`}</span></li>`)
        .join('')
    );
    this.replace_('pl-chart', this.chart_(angles, survey.windows, view.utcMs));
  }

  private syncWindows_(nowMs: number, survey: SurveyDesk): void {
    const next = survey.windows.find((window) => nowMs <= window.closesAtMs);
    let text = 'No window left on this shift';
    if (next) {
      text = nowMs < next.opensAtMs ? `Window opens in ${countdown((next.opensAtMs - nowMs) / 1000)}` : `WINDOW OPEN, closes in ${countdown((next.closesAtMs - nowMs) / 1000)}`;
    }
    this.write_('pl-window', text);
    this.el_('pl-window').dataset.tone = next && nowMs >= next.opensAtMs ? 'good' : 'off';
    this.replace_(
      'pl-windows',
      survey.windows
        .map((w) => `<li${nowMs > w.closesAtMs ? ' class="is-over"' : ''}>${clock(w.opensAtMs)} to ${clock(w.closesAtMs)}${nowMs > w.closesAtMs ? ', over' : ''}</li>`)
        .join('')
    );
  }

  private syncFiling_(manager: PayloadCheckoutManager, survey: SurveyDesk): void {
    const { captures, pictures } = manager.desk.state;
    const { clearedWindow, beforeCrestId } = survey.state.record;
    this.el_<HTMLButtonElement>('pl-clear').disabled = clearedWindow !== null;
    this.el_<HTMLButtonElement>('pl-slot').disabled = pictures.length === 0 || beforeCrestId !== null;
    if (survey.isShotSpent) {
      const capture = this.dom_?.querySelector<HTMLButtonElement>('[data-command="capture"]');
      if (capture) {
        capture.disabled = true;
      }
    }
    const refused = captures.flatMap((capture) => {
      const reason = survey.refusalOf(capture);
      return reason ? [`<li>Picture ${capture.imageId}: not usable. ${REFUSAL_TEXT[reason]}</li>`] : [];
    });
    this.replace_(
      'pl-record',
      [
        clearedWindow === null ? '' : `<li>Camera cleared for ${clock(survey.windows[clearedWindow].opensAtMs)}</li>`,
        ...refused,
        beforeCrestId === null ? '<li>Before the crest: no picture yet</li>' : `<li>Before the crest: picture ${beforeCrestId}</li>`,
        '<li>After the crest: not due on this shift</li>',
      ].join('')
    );
  }

  /** The measured angle over the last minutes. The scale is stretched near zero, where the limit is. */
  private chart_(angles: readonly AngleReading[], windows: readonly SurveyWindow[], nowMs: number): string {
    const { width, height, left, bottom, pastMs, aheadMs, topDeg } = CHART;
    const from = nowMs - pastMs;
    const x = (atMs: number): number => left + ((Math.min(Math.max(atMs, from), nowMs + aheadMs) - from) / (pastMs + aheadMs)) * (width - left);
    const y = (deg: number): number => 4 + (1 - Math.sqrt(Math.min(deg, topDeg) / topDeg)) * (height - bottom - 4);

    let path = '';
    let previousMs = Number.NEGATIVE_INFINITY;
    for (const { atMs, angleDeg } of angles.filter((reading) => reading.atMs >= from)) {
      if (angleDeg !== null) {
        path += `${atMs - previousMs > FRESH_MS ? 'M' : 'L'}${x(atMs).toFixed(1)} ${y(angleDeg).toFixed(1)}`;
        previousMs = atMs;
      }
    }
    const shades = windows
      .filter((w) => w.closesAtMs > from && w.opensAtMs < nowMs + aheadMs)
      .map((w) => `<rect class="pl-chart-window" x="${x(w.opensAtMs).toFixed(1)}" y="0" width="${(x(w.closesAtMs) - x(w.opensAtMs)).toFixed(1)}" height="${height - bottom}" />`);
    const lines = [80, 45, 20, STEADY_DEG].map(
      (deg) =>
        `<line class="${deg === STEADY_DEG ? 'pl-chart-limit' : 'pl-chart-grid'}" x1="${left}" x2="${width}" y1="${y(deg)}" y2="${y(deg)}" /><text x="${left - 5}" y="${y(deg) + 4}" text-anchor="end">${deg}°</text>`
    );
    const now = x(nowMs).toFixed(1);
    return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Measured angle over the last four minutes, with the limit of ${STEADY_DEG} degrees and the survey window">
      ${shades.join('')}${lines.join('')}
      <line class="pl-chart-now" x1="${now}" x2="${now}" y1="0" y2="${height - bottom}" />
      <text x="${now}" y="${height - 4}" text-anchor="middle">now</text>
      <text x="${left}" y="${height - 4}">-4 min</text>
      <text x="${width}" y="${height - 4}" text-anchor="end">+2 min</text>
      <path class="pl-chart-line" d="${path}" />
    </svg>`;
  }
}
