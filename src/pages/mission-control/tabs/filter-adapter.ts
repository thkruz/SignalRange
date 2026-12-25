import { qs } from '@app/engine/utils/query-selector';
import { Receiver } from '@app/equipment/receiver/receiver';
import { FILTER_BANDWIDTH_CONFIGS, IfFilterBankModuleCore, IfFilterBankState } from '@app/equipment/rf-front-end/filter-module/filter-module-core';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { ScenarioManager } from '@app/scenario-manager';

/**
 * FilterAdapter - Bridges IfFilterBankModuleCore state to web controls
 *
 * Provides bidirectional synchronization between:
 * - DOM select control (bandwidth selector) → Filter Core handler
 * - Filter Core state changes → DOM updates
 *
 * Prevents circular updates via state comparison
 */
export class FilterAdapter {
  private readonly filterModule: IfFilterBankModuleCore;
  private readonly containerEl: HTMLElement;
  private readonly receiver_: Receiver | null;
  private lastStateString: string = '';
  private readonly domCache_: Map<string, HTMLElement> = new Map();
  private readonly boundHandlers: Map<string, EventListener> = new Map();
  private readonly stateChangeHandler: (state: Partial<IfFilterBankState>) => void;
  private readonly boundUpdateHandler_: () => void;

  constructor(filterModule: IfFilterBankModuleCore, containerEl: HTMLElement, receiver: Receiver | null = null) {
    this.filterModule = filterModule;
    this.containerEl = containerEl;
    this.receiver_ = receiver;

    // Bind state change handler
    this.stateChangeHandler = (state: Partial<IfFilterBankState>) => {
      this.syncDomWithState_(state);
    };

    // Bind update handler for signal status (needs simulation tick to have processed signals)
    this.boundUpdateHandler_ = this.updateSignalStatus_.bind(this);

    this.initialize();
  }

  private initialize(): void {
    // Cache DOM elements
    this.setupDomCache_();

    // Setup DOM event listeners for user input
    this.setupInputListeners_();

    // Listen to Filter state changes via EventBus
    EventBus.getInstance().on(Events.RF_FE_FILTER_CHANGED, this.stateChangeHandler as any);

    // Listen to UPDATE for signal status (needs simulation tick to process signals through filter)
    EventBus.getInstance().on(Events.UPDATE, this.boundUpdateHandler_);

    // Initial sync
    this.syncDomWithState_(this.filterModule.state);
  }

  private setupDomCache_(): void {
    this.domCache_.set('bandwidthSelect', qs('#filter-bandwidth', this.containerEl));
    this.domCache_.set('bandwidthDisplay', qs('#filter-bandwidth-display', this.containerEl));
    this.domCache_.set('insertionLossDisplay', qs('#filter-insertion-loss-display', this.containerEl));
    this.domCache_.set('noiseFloorDisplay', qs('#filter-noise-floor-display', this.containerEl));

    // Signal status indicator (optional - may not exist in tests)
    const statusRow = this.containerEl.querySelector('#filter-signal-status-row');
    if (statusRow) this.domCache_.set('signalStatusRow', statusRow as HTMLElement);

    const signalStatus = this.containerEl.querySelector('#filter-signal-status');
    if (signalStatus) this.domCache_.set('signalStatus', signalStatus as HTMLElement);
  }

  private setupInputListeners_(): void {
    const bandwidthSelect = this.domCache_.get('bandwidthSelect') as HTMLSelectElement;

    // Bandwidth selector
    bandwidthSelect?.addEventListener('change', this.bandwidthHandler_.bind(this));
    this.boundHandlers.set('bandwidth', this.bandwidthHandler_.bind(this));
  }

  private bandwidthHandler_(e: Event): void {
    const index = parseInt((e.target as HTMLSelectElement).value, 10);
    this.filterModule.handleBandwidthChange(index);
    this.syncDomWithState_(this.filterModule.state);
  }

  update(): void {
    this.syncDomWithState_(this.filterModule.state);
  }

  private syncDomWithState_(state: Partial<IfFilterBankState>): void {
    // Prevent circular updates
    const stateStr = JSON.stringify(state);
    if (stateStr === this.lastStateString) return;
    this.lastStateString = stateStr;

    // Update bandwidth selector
    if (state.bandwidthIndex !== undefined) {
      const select = this.domCache_.get('bandwidthSelect') as HTMLSelectElement;
      if (select) select.value = state.bandwidthIndex.toString();
    }

    // Update bandwidth display
    if (state.bandwidth !== undefined) {
      const display = this.domCache_.get('bandwidthDisplay');
      const config = FILTER_BANDWIDTH_CONFIGS[state.bandwidthIndex || 0];
      if (display) display.textContent = config.label;
    }

    // Update insertion loss display
    if (state.insertionLoss !== undefined) {
      const display = this.domCache_.get('insertionLossDisplay');
      if (display) display.textContent = `${state.insertionLoss.toFixed(1)} dB`;
    }

    // Update noise floor display
    if (state.noiseFloor !== undefined) {
      const display = this.domCache_.get('noiseFloorDisplay');
      if (display) display.textContent = `${state.noiseFloor.toFixed(0)} dBm`;
    }
  }

  /**
   * Update the signal status indicator based on bandwidth clipping.
   * Shows "Nominal" when filter bandwidth is sufficient, "Clipped" when too narrow.
   * Hidden on advanced difficulty.
   */
  private updateSignalStatus_(): void {
    const statusRow = this.domCache_.get('signalStatusRow');
    const statusEl = this.domCache_.get('signalStatus');

    if (!statusRow || !statusEl) return;

    // Check difficulty - hide on advanced
    const difficulty = ScenarioManager.getInstance().data.difficulty;
    if (difficulty === 'advanced') {
      if (!statusRow.classList.contains('d-none')) statusRow.classList.add('d-none');
      return;
    }
    if (statusRow.classList.contains('d-none')) statusRow.classList.remove('d-none');

    // Get signal info from receiver
    if (!this.receiver_) {
      FilterAdapter.badge_(statusEl, '--', 'status-badge status-badge-none');
      return;
    }

    const signalInfo = this.receiver_.getSignalsInBandwidth();

    if (!signalInfo.hasCarrier) {
      FilterAdapter.badge_(statusEl, '--', 'status-badge status-badge-none');
    } else if (signalInfo.isBandwidthClipped) {
      FilterAdapter.badge_(statusEl, 'Clipped', 'status-badge status-badge-degraded');
    } else {
      FilterAdapter.badge_(statusEl, 'Nominal', 'status-badge status-badge-good');
    }
  }

  dispose(): void {
    // Remove EventBus listeners
    EventBus.getInstance().off(Events.RF_FE_FILTER_CHANGED, this.stateChangeHandler as any);
    EventBus.getInstance().off(Events.UPDATE, this.boundUpdateHandler_);

    // Remove DOM event listeners
    const bandwidthSelect = qs('#filter-bandwidth', this.containerEl) as HTMLSelectElement;
    const bandwidthHandler = this.boundHandlers.get('bandwidth');

    if (bandwidthSelect && bandwidthHandler) {
      bandwidthSelect.removeEventListener('change', bandwidthHandler);
    }

    this.boundHandlers.clear();
  }

  /** Called every frame: writing the same words again would still style the page */
  private static badge_(el: HTMLElement, text: string, className: string): void {
    if (el.textContent !== text) el.textContent = text;
    if (el.className !== className) el.className = className;
  }
}
