/**
 * @file Hint Modal - Shows hint with 50% point penalty confirmation
 * @description Modal that displays condition hints with penalty warning
 */

import bulbPng from '@app/assets/icons/bulb.png';
import { DraggableModal } from '@app/engine/ui/draggable-modal';
import { html } from '@app/engine/utils/development/formatter';
import { getEl } from '@app/engine/utils/get-el';
import { EventBus } from '@app/events/event-bus';
import { Events, HintShownData } from '@app/events/events';
import { HintManager } from './hint-manager';
import './hint-modal.css';

interface HintModalState {
  objectiveId: string;
  conditionIndex: number;
  hint: string;
  penaltyPoints: number;
  objectiveTitle: string;
}

/**
 * Modal for confirming hint requests with penalty warning
 */
export class HintModal extends DraggableModal {
  private static readonly MODAL_ID = 'hint-modal';
  private static instance_: HintModal | null = null;

  private currentState_: HintModalState | null = null;
  /** How many stages of the open hint are on screen */
  private stagesShown_ = 1;
  private readonly boundHintShownHandler_: (data: HintShownData) => void;

  private constructor() {
    super(HintModal.MODAL_ID, {
      title: 'Request Hint',
      width: '420px',
    });

    this.boundHintShownHandler_ = this.handleHintShown_.bind(this);
    EventBus.getInstance().on(Events.HINT_SHOWN, this.boundHintShownHandler_);
  }

  static getInstance(): HintModal {
    HintModal.instance_ ??= new HintModal();
    return HintModal.instance_;
  }

  /**
   * Show the hint confirmation modal
   */
  showConfirmation(objectiveId: string, conditionIndex: number, hint: string, penaltyPoints: number, objectiveTitle: string): void {
    this.currentState_ = {
      objectiveId,
      conditionIndex,
      hint,
      penaltyPoints,
      objectiveTitle,
    };

    this.open(() => {
      this.renderConfirmation_();
      this.attachEventListeners_();
    });
  }

  /**
   * Show the hint directly without confirmation (for already-revealed hints)
   */
  showHintDirectly(objectiveId: string, conditionIndex: number, hint: string): void {
    this.currentState_ = {
      objectiveId,
      conditionIndex,
      hint,
      penaltyPoints: 0,
      objectiveTitle: '',
    };

    this.open(() => {
      this.renderHint_();
      this.attachEventListeners_();
    });
  }

  protected getModalContentHtml(): string {
    return html`
      <div class="hint-modal-content">
        <div id="hint-confirmation" class="hint-confirmation">
          <div class="hint-warning-icon"><img src="${bulbPng}" alt="Hint Icon" /></div>
          <p class="hint-warning-text">
            Viewing this hint will reduce your score for the objective
            <strong id="hint-objective-title"></strong> by <strong>50%</strong>.
          </p>
          <p class="hint-penalty-amount" id="hint-penalty-amount"></p>
          <div class="hint-buttons">
            <button id="hint-cancel-btn" class="hint-btn hint-btn-cancel">Cancel</button>
            <button id="hint-confirm-btn" class="hint-btn hint-btn-confirm">Reveal Hint (-50%)</button>
          </div>
        </div>
        <div id="hint-display" class="hint-display" style="display: none;">
          <div class="hint-label">Hint:</div>
          <p id="hint-text" class="hint-text"></p>
          <div class="hint-buttons">
            <button id="hint-more-btn" class="hint-btn hint-btn-cancel">Tell me more (no extra cost)</button>
            <button id="hint-close-btn" class="hint-btn hint-btn-confirm">Got it</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderConfirmation_(): void {
    if (!this.currentState_) return;

    const confirmationEl = getEl('hint-confirmation');
    const displayEl = getEl('hint-display');
    const objectiveTitleEl = getEl('hint-objective-title');
    const penaltyAmountEl = getEl('hint-penalty-amount');

    if (confirmationEl) confirmationEl.style.display = 'block';
    if (displayEl) displayEl.style.display = 'none';

    if (objectiveTitleEl) {
      objectiveTitleEl.textContent = `"${this.currentState_.objectiveTitle}"`;
    }

    if (penaltyAmountEl) {
      penaltyAmountEl.textContent = `-${this.currentState_.penaltyPoints} points`;
    }
  }

  private renderHint_(): void {
    if (!this.currentState_) return;

    const confirmationEl = getEl('hint-confirmation');
    const displayEl = getEl('hint-display');

    if (confirmationEl) confirmationEl.style.display = 'none';
    if (displayEl) displayEl.style.display = 'block';

    this.stagesShown_ = 1;
    this.renderStages_();
  }

  private renderStages_(): void {
    const stages = this.currentState_?.hint.split('\n') ?? [];
    const textEl = getEl('hint-text');
    const moreBtn = getEl('hint-more-btn');

    if (textEl) textEl.textContent = stages.slice(0, this.stagesShown_).join('\n\n');
    if (moreBtn) moreBtn.style.display = this.stagesShown_ < stages.length ? '' : 'none';
  }

  private handleMore_(): void {
    this.stagesShown_++;
    this.renderStages_();
  }

  private attachEventListeners_(): void {
    const cancelBtn = getEl('hint-cancel-btn');
    const confirmBtn = getEl('hint-confirm-btn');
    const closeBtn = getEl('hint-close-btn');
    const moreBtn = getEl('hint-more-btn');

    cancelBtn?.addEventListener('click', () => this.handleCancel_());
    confirmBtn?.addEventListener('click', () => this.handleConfirm_());
    closeBtn?.addEventListener('click', () => this.handleClose_());
    if (moreBtn) moreBtn.onclick = () => this.handleMore_();
  }

  private handleCancel_(): void {
    this.close();
    this.currentState_ = null;
  }

  private handleConfirm_(): void {
    if (!this.currentState_) return;

    // Request the hint through HintManager (this emits HINT_REQUESTED and HINT_SHOWN)
    HintManager.getInstance().requestHint(this.currentState_.objectiveId, this.currentState_.conditionIndex);
  }

  private handleHintShown_(data: HintShownData): void {
    // Update state with revealed hint and show it
    if (this.currentState_ && this.currentState_.objectiveId === data.objectiveId && this.currentState_.conditionIndex === data.conditionIndex) {
      this.renderHint_();
    }
  }

  private handleClose_(): void {
    this.close();
    this.currentState_ = null;
  }

  /**
   * Destroy the singleton instance and clean up event listeners
   */
  static destroy(): void {
    if (HintModal.instance_) {
      EventBus.getInstance().off(Events.HINT_SHOWN, HintModal.instance_.boundHintShownHandler_);
      // The modal DOM is created lazily under a fixed id; a new instance would
      // insert a second container with the same ids
      document.getElementById(`${HintModal.MODAL_ID}-container`)?.remove();
      HintModal.instance_ = null;
    }
  }
}
