import type { HPAModuleCore } from '@app/equipment/rf-front-end/hpa-module/hpa-module-core';

/** What the panel says of a command in Local: where control is, and nothing about what to do with it */
export const HPA_LOCAL_REFUSAL = 'HPA is in Local. Amplifier control is on the redundancy controller in Rack 1';

/**
 * Station limit and high power trip on the HPA card. The reset sits under a cover that has to be lifted first, and that
 * drops again after a reset. Hidden at stations without the protection, and absent in older layouts.
 */
export class HpaProtectionPanel {
  private readonly panel_: HTMLElement | null;
  private readonly cover_: HTMLButtonElement | null;
  private readonly reset_: HTMLButtonElement | null;
  private isCoverLifted_ = false;
  /** Why the last reset was refused, until the cover is closed or the trip is gone */
  private refusal_: string | null = null;
  private readonly boundCover_ = this.toggleCover_.bind(this);
  private readonly boundReset_ = this.resetTrip_.bind(this);

  constructor(
    private readonly hpa_: HPAModuleCore,
    private readonly container_: HTMLElement,
    private readonly onReset_: () => void
  ) {
    this.panel_ = this.find_('hpa-protection');
    this.cover_ = this.find_('hpa-trip-cover');
    this.reset_ = this.find_('hpa-trip-reset');
    this.cover_?.addEventListener('click', this.boundCover_);
    this.reset_?.addEventListener('click', this.boundReset_);
  }

  sync(): void {
    if (!this.panel_) return;
    this.panel_.classList.toggle('d-none', !this.hpa_.isProtected);
    if (!this.hpa_.isProtected) return;

    const { isLimiting, isTripped, state } = this.hpa_;
    if (isLimiting) this.badge_('hpa-limit-status', 'LIMITING', 'hpa-badge-limiting');
    else if (!state.isPowered || !state.isHpaEnabled) this.badge_('hpa-limit-status', '--', 'status-badge-off');
    // The limit is a stop of level control: without it nothing holds the output back
    else if (this.hpa_.isAlcEnabled) this.badge_('hpa-limit-status', 'Normal', 'status-badge-good');
    else this.badge_('hpa-limit-status', 'ALC OFF', 'hpa-badge-limiting');

    this.badge_('hpa-trip-status', isTripped ? 'TRIPPED' : 'Ready', isTripped ? 'hpa-badge-tripped' : 'status-badge-good');
    if (!isTripped) this.isCoverLifted_ = false;
    if (!this.isCoverLifted_) this.refusal_ = null;
    this.note_(isTripped ? (this.refusal_ ?? `Tripped at ${this.hpa_.tripText}`) : null);

    this.syncCover_();
  }

  dispose(): void {
    this.cover_?.removeEventListener('click', this.boundCover_);
    this.reset_?.removeEventListener('click', this.boundReset_);
  }

  private toggleCover_(): void {
    this.isCoverLifted_ = this.hpa_.isTripped && !this.isCoverLifted_;
    this.syncCover_();
    if (this.isCoverLifted_) this.reset_?.focus();
  }

  private resetTrip_(): void {
    if (!this.isCoverLifted_) return;

    const reason = this.hpa_.handleTripReset();
    this.refusal_ = reason ? `Reset refused: ${this.hpa_.isLocal ? HPA_LOCAL_REFUSAL : reason}` : null;
    this.sync();
    this.onReset_();
  }

  private syncCover_(): void {
    if (this.cover_) {
      this.cover_.disabled = !this.hpa_.isTripped;
      this.cover_.setAttribute('aria-expanded', String(this.isCoverLifted_));
      this.cover_.textContent = this.isCoverLifted_ ? 'Close cover' : 'Lift cover';
    }
    if (this.reset_) this.reset_.disabled = !this.isCoverLifted_;
  }

  private badge_(id: string, text: string, className: string): void {
    const el = this.find_(id);
    if (!el || el.textContent === text) return;
    el.textContent = text;
    el.className = `status-badge ${className}`;
  }

  private note_(text: string | null): void {
    const el = this.find_('hpa-trip-note');
    if (!el) return;
    if (el.textContent !== (text ?? '')) el.textContent = text ?? '';
    el.classList.toggle('d-none', text === null);
  }

  private find_<T extends HTMLElement>(id: string): T | null {
    return this.container_.querySelector<T>(`#${id}`);
  }
}
