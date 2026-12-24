import type { HPAModuleCore } from '@app/equipment/rf-front-end/hpa-module/hpa-module-core';
import { formatWarmupTime } from '@app/equipment/rf-front-end/hpa-module/hpa-texts';
import { TimeSkipController } from '@app/simulation/time-skip-controller';
import type { HpaOperatingState } from '@klgs/equipment';

const STATE_BADGES: Record<HpaOperatingState, { text: string; style: string }> = {
  off: { text: 'Off', style: 'off' },
  warming: { text: 'Warming up', style: 'warning' },
  standby: { text: 'Standby, ready', style: 'good' },
  transmit: { text: 'Transmit', style: 'good' },
};

/** The amplifier's state and its warm-up on the TX Chain card. Shows nothing for an amplifier without a warm-up. */
export class HpaWarmupPanel {
  private readonly stateRow_: HTMLElement | null;
  private readonly badge_: HTMLElement | null;
  private readonly box_: HTMLElement | null;
  private readonly text_: HTMLElement | null;
  private readonly waitButton_: HTMLButtonElement | null;
  private readonly boundWait_ = (): void => this.wait_();

  constructor(
    private readonly hpa_: HPAModuleCore,
    containerEl: HTMLElement
  ) {
    this.stateRow_ = containerEl.querySelector('#hpa-state-row');
    this.badge_ = containerEl.querySelector('#hpa-state');
    this.box_ = containerEl.querySelector('#hpa-warmup');
    this.text_ = containerEl.querySelector('#hpa-warmup-text');
    this.waitButton_ = containerEl.querySelector('#hpa-warmup-wait');
    this.waitButton_?.addEventListener('click', this.boundWait_);
    this.sync();
  }

  sync(): void {
    if (!this.hpa_.hasWarmup) return;

    const state = this.hpa_.operatingState;
    const { text, style } = STATE_BADGES[state];
    this.stateRow_?.classList.remove('d-none');
    if (this.badge_) {
      this.badge_.textContent = text;
      this.badge_.className = `status-badge status-badge-${style}`;
    }
    this.box_?.classList.toggle('d-none', state !== 'warming');
    if (this.text_ && state === 'warming') {
      const time = formatWarmupTime(this.hpa_.warmupRemainingMs);
      this.text_.textContent = this.hpa_.isEnableRequested ? `Warm-up: ${time} left. Enable is remembered: output comes on when ready.` : `Warm-up: ${time} left`;
    }
  }

  dispose(): void {
    this.waitButton_?.removeEventListener('click', this.boundWait_);
  }

  private wait_(): void {
    TimeSkipController.getInstance().startWarmupWait(this.hpa_, 'HPA warm-up');
  }
}
