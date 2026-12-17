import { PowerSwitch } from '@app/components/power-switch/power-switch';
import { ToggleSwitch } from '@app/components/toggle-switch/toggle-switch';
import { html } from '@app/engine/utils/development/formatter';
import { qs } from '@app/engine/utils/query-selector';
import { AlarmStatus, BaseEquipment } from '@app/equipment/base-equipment';
import { EventBus } from '@app/events/event-bus';
import type { TxModemAction } from '@app/events/events';
import { Events } from '@app/events/events';
import { SignalOrigin } from '@app/signal-origin';
import { SimClock } from '@app/simulation/sim-clock';
import { dBi, dBm, FECType, Hertz, IfFrequency, IfSignal, ModulationType } from '@app/types';
import { dbToLinearPower, linearPowerToDb } from '@app/utils/rftk-db';
import './transmitter.css';

export interface TransmitterModem {
  /** Index in modems array */
  id: number;
  /** Unit number */
  modem_number: number; // 1-4
  antenna_id: number;
  isPowered: boolean;
  isLoopback: boolean;
  isFaulted: boolean;
  isFaultSwitchUp: boolean;
  isTransmitting: boolean;
  isTransmittingSwitchUp: boolean;
  /**
   * True while the modem firmware boots after power-on. The front panel reads
   * BOOTING and carrier keying is locked out until the boot completes.
   */
  isBooting?: boolean;
  /** The active IF signal of this modem */
  ifSignal: IfSignal;
  /** Intermittent hardware fault causing periodic signal dropout (defaults to false) */
  intermittentFault?: boolean;
  /** Internal timing state: cycle start timestamp */
  intermittentFaultCycleStart?: number;
  /** True when signal is currently suppressed due to intermittent fault */
  isIntermittentDropout?: boolean;
}

export interface TransmitterState {
  uuid: string;
  team_id: number;
  server_id: number;
  modems: TransmitterModem[];
  activeModem: number;
}

/**
 * Transmitter - Single transmitter case containing 4 modems
 * Manages modem configuration and transmission state_
 * Extends Equipment base class for standard lifecycle
 */
export class Transmitter extends BaseEquipment {
  // State
  state: TransmitterState;
  private inputData: Partial<TransmitterModem> = {
    ifSignal: {} as IfSignal,
  };
  private lastRenderState: TransmitterState | null = null;

  /** Firmware boot time after power-on (ms of run time) */
  static readonly BOOT_TIME_MS = 4000;
  /** Overdue margin after which update() finishes a boot whose timer never fired */
  private static readonly BOOT_GRACE_MS = 1000;
  /** Power-down time (ms of run time) */
  private static readonly POWER_DOWN_MS = 250;
  /** Pending power-sequence timer per modem_number */
  private readonly powerTimers_: Map<number, number> = new Map();
  /** Run time each booting modem started its boot, per modem_number */
  private readonly bootStartRunMs_: Map<number, number> = new Map();

  // Power management
  private readonly powerBudget = 10 as dBm; // dBm (10 mW) total power budget

  // Intermittent fault timing constants (milliseconds)
  private static readonly FAULT_ON_MS = 4000; // ~4s signal active
  private static readonly FAULT_OFF_MS = 1000; // ~1s dropout
  private static readonly FAULT_VARIATION_MS = 500; // +-500ms variation
  powerSwitch: PowerSwitch;
  txToggleSwitch: ToggleSwitch;
  loopbackSwitch: ToggleSwitch;
  faultResetSwitch: ToggleSwitch;

  constructor(parentId: string, state?: Partial<TransmitterState>, teamId: number = 1, serverId: number = 1) {
    super(teamId);

    const defaults = Transmitter.getDefaultState();

    const uuid = state?.uuid ?? this.uuid;
    const team_id = state?.team_id ?? this.teamId;
    const server_id = state?.server_id ?? serverId;

    // Merge modem overrides by modem_number (so callers don't have to provide a full ordered array)
    const overridesByModemNumber = new Map<number, Partial<TransmitterModem>>((state?.modems ?? []).map((m) => [m.modem_number, m]));

    const modems: TransmitterModem[] = defaults.modems.map((def) => {
      const override = overridesByModemNumber.get(def.modem_number);

      const merged: TransmitterModem = {
        ...def,
        ...override,
        // Ensure identity fields remain correct unless explicitly overridden
        id: override?.id ?? def.id,
        modem_number: override?.modem_number ?? def.modem_number,
        ifSignal: {
          ...def.ifSignal,
          ...override?.ifSignal,
        },
      };

      // Fill in derived defaults unless overridden
      merged.ifSignal.serverId = override?.ifSignal?.serverId ?? server_id;
      merged.ifSignal.signalId = override?.ifSignal?.signalId ?? `${uuid}-${merged.modem_number}-default`;
      merged.ifSignal.origin = override?.ifSignal?.origin ?? SignalOrigin.TRANSMITTER;

      return merged;
    });

    this.state = {
      ...defaults,
      ...state,
      uuid,
      team_id,
      server_id,
      modems,
      activeModem: state?.activeModem ?? defaults.activeModem,
    };

    this.build(parentId);

    EventBus.getInstance().on(Events.UPDATE, this.update.bind(this));
    EventBus.getInstance().on(Events.SYNC, this.syncDomWithState.bind(this));
    EventBus.getInstance().once(Events.SYNC, this.initialSync.bind(this));
  }

  static getDefaultState(): TransmitterState {
    const modems: TransmitterModem[] = Array.from({ length: 4 }, (_, idx) => {
      const modemNumber = idx + 1;

      return {
        id: idx,
        modem_number: modemNumber,
        antenna_id: 1,
        ifSignal: {
          signalId: `default-${modemNumber}`,
          serverId: 1,
          noradId: 1,
          frequency: (1400 * 1e6) as IfFrequency, // 1.4 GHz IF
          power: -20 as dBm,
          bandwidth: (10 * 1e6) as Hertz, // 10 MHz
          modulation: 'QPSK',
          fec: '1/2',
          feed: '',
          polarization: null,
          isDegraded: false,
          origin: SignalOrigin.TRANSMITTER,
          noiseFloor: null,
          gainInPath: 0 as dBi,
        },
        isTransmitting: false,
        isTransmittingSwitchUp: false,
        isPowered: true,
        isLoopback: false,
        isFaulted: false,
        isFaultSwitchUp: false,
        intermittentFault: false,
        intermittentFaultCycleStart: undefined,
        isIntermittentDropout: false,
      };
    });

    return {
      uuid: 'default',
      team_id: 1,
      server_id: 1,
      modems,
      activeModem: 1,
    };
  }

  update(): void {
    this.recoverOrphanedBoots_();
    this.updateIntermittentFaultState_();
    this.checkForAlarms_();
  }

  /**
   * Update intermittent fault timing state for all modems.
   * Toggles signal dropout on a ~5 second cycle with variation.
   */
  private updateIntermittentFaultState_(): void {
    const now = SimClock.runMs();

    for (const modem of this.state.modems) {
      if (!modem.intermittentFault) {
        modem.isIntermittentDropout = false;
        modem.intermittentFaultCycleStart = undefined;
        continue;
      }

      // Initialize cycle start if needed
      // Modem state outlives a scenario; run time restarts at 0 with each one
      if (modem.intermittentFaultCycleStart === undefined || modem.intermittentFaultCycleStart > now) {
        modem.intermittentFaultCycleStart = now;
      }

      // Compute current dropout state (also stored for UI display)
      modem.isIntermittentDropout = this.computeIntermittentDropout_(modem, now);
    }
  }

  /**
   * Compute whether a modem is currently in intermittent dropout state.
   * This is computed dynamically based on timing to avoid stale state issues.
   */
  private computeIntermittentDropout_(modem: TransmitterModem, now: number): boolean {
    if (!modem.intermittentFault) return false;
    if (modem.intermittentFaultCycleStart === undefined) return false;

    // Calculate cycle position
    const cycleIndex = Math.floor(now / 10000);
    const variation = Math.sin(modem.id * 12.9898 + cycleIndex) * Transmitter.FAULT_VARIATION_MS;
    const onPeriod = Transmitter.FAULT_ON_MS + variation;

    // Calculate time within current cycle
    const timeSinceStart = now - modem.intermittentFaultCycleStart;
    const cyclePosition = timeSinceStart % (onPeriod + Transmitter.FAULT_OFF_MS);

    // In dropout if we're past the on period
    return cyclePosition >= onPeriod;
  }

  /**
   * Check if a modem is currently in intermittent dropout state.
   * Called by RF front-end modules to get real-time dropout status.
   */
  public isModemInIntermittentDropout(modem: TransmitterModem): boolean {
    const now = SimClock.runMs();
    const result = this.computeIntermittentDropout_(modem, now);

    // Debug logging (remove after debugging)
    if (modem.intermittentFault && Math.floor(now / 1000) !== this.lastDebugSecond_) {
      this.lastDebugSecond_ = Math.floor(now / 1000);
      const cycleStart = modem.intermittentFaultCycleStart ?? 0;
      const timeSinceStart = now - cycleStart;
      const cycleIndex = Math.floor(now / 10000);
      const variation = Math.sin(modem.id * 12.9898 + cycleIndex) * Transmitter.FAULT_VARIATION_MS;
      const onPeriod = Transmitter.FAULT_ON_MS + variation;
      const cycleLen = onPeriod + Transmitter.FAULT_OFF_MS;
      const cyclePosition = timeSinceStart % cycleLen;
      console.log(
        `[IntermittentFault] Modem ${modem.modem_number}: dropout=${result}, cyclePos=${cyclePosition.toFixed(0)}/${cycleLen.toFixed(0)}, onPeriod=${onPeriod.toFixed(0)}`
      );
    }

    return result;
  }

  private lastDebugSecond_: number = 0;

  initialSync(): void {
    this.inputData = structuredClone(this.activeModem);
  }

  initializeDom(parentId: string): HTMLElement {
    const parentDom = super.initializeDom(parentId);

    this.txToggleSwitch = ToggleSwitch.create(`tx-transmit-switch-${this.state.uuid}${this.activeModem.modem_number}`, this.activeModem.isTransmittingSwitchUp);
    this.faultResetSwitch = ToggleSwitch.create(`tx-fault-reset-switch-${this.state.uuid}${this.activeModem.modem_number}`, this.activeModem.isFaultSwitchUp);
    this.loopbackSwitch = ToggleSwitch.create(`tx-loopback-switch-${this.state.uuid}${this.activeModem.modem_number}`, this.activeModem.isLoopback);
    this.powerSwitch = PowerSwitch.create(`tx-power-switch-${this.state.uuid}${this.activeModem.modem_number}`, this.activeModem.isPowered);

    parentDom.innerHTML = html`
      <div class="equipment-case transmitter-box">
        <div class="equipment-case-header">
          <div class="equipment-case-title">Transmitter Case ${this.uuidShort}</div>
          <div class="equipment-case-power-controls">
            <div class="equipment-case-main-power"></div>
            <div class="equipment-case-status-indicator">
              <span class="equipment-case-status-label">Status</span>
              <div class="led"></div>
            </div>
          </div>
        </div>

        <div class="transmitter-controls">
          <!-- Modem Selection Buttons -->
          <div class="modem-buttons">
            ${this.state.modems
              .map(
                (modem) => html`
              <button
                id="modem-${modem.modem_number}"
                class="btn-modem ${modem.modem_number === this.state.activeModem ? 'active' : ''} ${modem.isTransmitting ? 'transmitting' : ''}"
                data-modem="${modem.modem_number}">
                ${modem.modem_number}
              </button>
            `
              )
              .join('')}
          </div>

          <div class="transmitter-main-content">

            <!-- Active Modem Configuration -->
            <div class="tx-modem-config">
              <div class="config-row">
                <label>Antenna</label>
                <select class="input-tx-antenna" data-param="antenna_id">
                  <option value="1" ${this.inputData.antenna_id === 1 ? 'selected' : ''}>1</option>
                  <option value="2" ${this.inputData.antenna_id === 2 ? 'selected' : ''}>2</option>
                </select>
                <span class="current-value">${this.activeModem.antenna_id}</span>
              </div>

              <div class="config-row">
                <label>Freq (MHz)</label>
                <input
                  type="text"
                  class="input-tx-frequency"
                  data-param="frequency"
                  value="${(this.inputData.ifSignal?.frequency ?? this.activeModem.ifSignal.frequency) / 1e6}"
                />
                <span class="current-value">${this.activeModem.ifSignal.frequency / 1e6} MHz</span>
              </div>

              <div class="config-row">
                <label>BW (MHz)</label>
                <input
                  type="text"
                  class="input-tx-bandwidth"
                  data-param="bandwidth"
                  value="${(this.inputData.ifSignal?.bandwidth ?? this.activeModem.ifSignal.bandwidth) / 1e6}"
                />
                <span class="current-value">${this.activeModem.ifSignal.bandwidth / 1e6} MHz</span>
              </div>

              <div class="config-row">
                <label>Power (dBm)</label>
                <input
                  type="text"
                  class="input-tx-power"
                  data-param="power"
                  value="${this.inputData.ifSignal?.power ?? this.activeModem.ifSignal.power}"
                />
                <span class="current-value">${this.activeModem.ifSignal.power} dBm</span>
              </div>

              <div class="config-row">
                <label>Modulation</label>
                <select class="input-tx-modulation" data-param="modulation">
                  <option value="BPSK" ${this.inputData.ifSignal?.modulation === 'BPSK' ? 'selected' : ''}>BPSK</option>
                  <option value="QPSK" ${this.inputData.ifSignal?.modulation === 'QPSK' ? 'selected' : ''}>QPSK</option>
                  <option value="8QAM" ${this.inputData.ifSignal?.modulation === '8QAM' ? 'selected' : ''}>8QAM</option>
                  <option value="16QAM" ${this.inputData.ifSignal?.modulation === '16QAM' ? 'selected' : ''}>16QAM</option>
                </select>
                <span class="current-value">${this.activeModem.ifSignal.modulation}</span>
              </div>

              <div class="config-row">
                <label>FEC</label>
                <select class="input-tx-fec" data-param="fec">
                  <option value="1/2" ${this.inputData.ifSignal?.fec === '1/2' ? 'selected' : ''}>1/2</option>
                  <option value="2/3" ${this.inputData.ifSignal?.fec === '2/3' ? 'selected' : ''}>2/3</option>
                  <option value="3/4" ${this.inputData.ifSignal?.fec === '3/4' ? 'selected' : ''}>3/4</option>
                  <option value="5/6" ${this.inputData.ifSignal?.fec === '5/6' ? 'selected' : ''}>5/6</option>
                  <option value="7/8" ${this.inputData.ifSignal?.fec === '7/8' ? 'selected' : ''}>7/8</option>
                </select>
                <span class="current-value">${this.activeModem.ifSignal.fec}</span>
              </div>

              <div class="config-actions">
                <button class="btn-apply" data-action="apply">Apply</button>
              </div>
            </div>

            <div class="transmitter-right-content">
              <div class="config-row power-meter">
                <label>Power %</label>
                <div class="power-bar-container">
                  <div
                    class="power-bar ${this.getPowerPercentage() > 100 ? 'over-budget' : ''}"
                    style="width: ${Math.min(this.getPowerPercentage(), 100)}%">
                  </div>
                  <span class="power-percentage">${Math.round(this.getPowerPercentage())}%</span>
                </div>
              </div>
              <div class="led-indicators">
                <div class="status-indicator transmitting">
                  <span id="tx-transmitting-light" class="indicator-light ${this.activeModem.isTransmitting ? 'on' : 'off'}"></span>
                  <span class="indicator-label">TX</span>
                </div>
                <div class="status-indicator ${this.activeModem.isFaulted ? 'fault' : ''}">
                  <span id="tx-fault-light" class="indicator-light ${this.activeModem.isPowered ? 'on' : 'off'}"></span>
                  <span class="indicator-label">Fault</span>
                </div>
                <div class="status-indicator loopback">
                  <span id="tx-loopback-light" class="indicator-light ${this.activeModem.isLoopback ? 'on' : 'off'}"></span>
                  <span class="indicator-label">Loopback to<br />IF Filter</span>
                </div>
                <div class="status-indicator online">
                  <span id="tx-active-power-light" class="indicator-light ${this.activeModem.isPowered ? 'on' : 'off'}"></span>
                  <span class="indicator-label">Online</span>
                </div>
              </div>
              <div class="input-knobs">
                ${this.txToggleSwitch.html}
                ${this.faultResetSwitch.html}
                ${this.loopbackSwitch.html}
                ${this.powerSwitch.html}
              </div>
            </div>
        </div>
      </div>
      <!-- Bottom Status Bar -->
      <div class="equipment-case-footer">
        <div class="bottom-status-bar">
          SYSTEM NORMAL
        </div>
        <div>
      </div>
    </div>
    `;

    // Cache commonly used DOM nodes for efficient updates
    this.domCache['parent'] = parentDom;
    this.domCache['led'] = qs('.led', parentDom);
    this.state.modems.forEach((modem) => {
      this.domCache[`modemButton${modem.modem_number}`] = qs(`#modem-${modem.modem_number}`, parentDom);
    });
    this.domCache['inputAntenna'] = qs('.input-tx-antenna', parentDom);
    this.domCache['inputFrequency'] = qs('.input-tx-frequency', parentDom);
    this.domCache['inputBandwidth'] = qs('.input-tx-bandwidth', parentDom);
    this.domCache['inputPower'] = qs('.input-tx-power', parentDom);
    this.domCache['inputModulation'] = qs('.input-tx-modulation', parentDom);
    this.domCache['inputFec'] = qs('.input-tx-fec', parentDom);
    this.domCache['btnApply'] = qs('.btn-apply', parentDom);
    this.domCache['powerBar'] = qs('.power-bar', parentDom);
    this.domCache['powerPercentage'] = qs('.power-percentage', parentDom);
    this.domCache['txActivePowerLight'] = qs('#tx-active-power-light', parentDom);
    this.domCache['txTransmittingLight'] = qs('#tx-transmitting-light', parentDom);
    this.domCache['txFaultLight'] = qs('#tx-fault-light', parentDom);
    this.domCache['txLoopbackLight'] = qs('#tx-loopback-light', parentDom);
    this.domCache['bottom-status-bar'] = qs('.bottom-status-bar', parentDom);

    // If this.inputData is empty, initialize it with active modem data
    if (Object.keys(this.inputData).length === 0) {
      this.inputData = { ...this.activeModem };
    }

    // Initialize lastRenderState so first render always updates
    this.lastRenderState = structuredClone(this.state);

    return parentDom;
  }

  protected addListeners_(parentDom: HTMLElement): void {
    // Modem selection buttons
    const modemButtons = parentDom.querySelectorAll('.btn-modem');
    modemButtons.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const modemNum = Number.parseInt((e.target as HTMLElement).dataset.modem || '1');
        this.setActiveModem(modemNum);
      });
    });

    // Input changes
    const inputs = parentDom.querySelectorAll('input, select');
    inputs.forEach((input) => {
      input.addEventListener('change', (e) => this.handleInputChange(e));
    });

    // Apply button
    const btnApply = qs('.btn-apply', parentDom);
    btnApply?.addEventListener('click', () => this.applyChanges());

    // Power and Transmit Toggle Switches
    this.txToggleSwitch.addEventListeners(this.toggleTransmit.bind(this));
    this.faultResetSwitch.addEventListeners(this.toggleFaultReset.bind(this));
    this.loopbackSwitch.addEventListeners(this.toggleTestMode.bind(this));
    this.powerSwitch.addEventListeners(this.togglePower.bind(this));
  }

  protected checkForAlarms_(): void {
    this.updateStatusBar(this.domCache['bottom-status-bar'], this.getStatusAlarms());
  }

  public getStatusAlarms(): AlarmStatus[] {
    const alarms: AlarmStatus[] = [];

    for (const modem of this.state.modems) {
      if (modem.isFaulted) {
        alarms.push({
          message: `Modem ${modem.modem_number} Faulted`,
          severity: 'error',
        });
      }
      // A powered-down modem reports nothing; the fault stays latched and
      // alarms again when it is powered (phase 27, s08-F2)
      if (modem.intermittentFault && modem.isPowered) {
        alarms.push({
          message: `Modem ${modem.modem_number} Intermittent Fault`,
          severity: 'warning',
        });
      }
      if (modem.isLoopback) {
        alarms.push({
          message: `Modem ${modem.modem_number} in Loopback Mode`,
          severity: 'info',
        });
      }
      if (modem.isTransmitting) {
        const modemPower = this.calculatePowerBudgetLoad_(modem.ifSignal.bandwidth, modem.ifSignal.power);
        if (!this.validatePowerConsumption(modemPower, 100)) {
          alarms.push({
            message: `Modem ${modem.modem_number} Power Exceeds Max Transmit Power`,
            severity: 'error',
          });
        }
        if (!this.validatePowerConsumption(modemPower, 90)) {
          alarms.push({
            message: `Modem ${modem.modem_number} Power Approaching Max Transmit Power`,
            severity: 'warning',
          });
        }
      }
    }

    return alarms;
  }

  private togglePower(isOn: boolean): void {
    this.handlePowerToggle(isOn);
  }

  protected initialize_(): void {
    this.syncDomWithState();
  }

  sync(data: Partial<TransmitterState>): void {
    if (data.modems) {
      this.state.modems = data.modems;
    }
    this.state.activeModem = data.activeModem ?? this.state.activeModem;
    this.syncDomWithState();
  }

  /**
   * Private Methods
   */

  get activeModem(): TransmitterModem {
    return this.state.modems.find((m) => m.modem_number === this.state.activeModem) ?? this.state.modems[0];
  }

  /**
   * Public API for adapters - Modem selection
   */
  public setActiveModem(modemNumber: number): void {
    this.state.activeModem = modemNumber;
    this.inputData = structuredClone(this.activeModem);
    this.syncDomWithState();

    // Emit event for modem change
    this.emit(Events.TX_ACTIVE_MODEM_CHANGED, {
      uuid: this.uuid,
      activeModem: modemNumber,
    });
  }

  private handleInputChange(e: Event): void {
    const target = e.target as HTMLInputElement | HTMLSelectElement;
    const param = target.dataset.param;
    if (!param) return;

    let value: any = target.value;

    // Parse based on parameter type using switch
    switch (param) {
      case 'power':
        // Allow negative numbers for power
        if (value.match(/[^0-9-]/g)) return;
        this.inputData.ifSignal.power = (Number.parseFloat(value) || 0) as dBm;
        break;
      case 'frequency':
        value = Number.parseFloat(value) || 0;
        // Convert MHz to Hertz
        this.inputData.ifSignal.frequency = (value * 1e6) as IfFrequency;
        break;
      case 'bandwidth':
        value = Number.parseFloat(value) || 0;
        // Convert MHz to Hertz
        this.inputData.ifSignal.bandwidth = (value * 1e6) as IfFrequency;
        break;
      case 'antenna_id':
        this.inputData.antenna_id = Number.parseInt(value);
        break;
      case 'modulation':
        this.inputData.ifSignal.modulation = value as ModulationType;
        break;
      case 'fec':
        this.inputData.ifSignal.fec = value as FECType;
        break;
      default:
        throw new Error(`Unknown parameter '${param}' in transmitter input change`);
    }
  }

  private toggleTransmit(): void {
    this.handleTransmitToggle(!this.activeModem.isTransmittingSwitchUp);
  }

  private toggleFaultReset(): void {
    const modemNumber = this.activeModem.modem_number;
    this.activeModem.isFaultSwitchUp = true;

    // Clear the fault and release the reset switch after a short press
    SimClock.setTimeout(() => {
      const modem = this.findModem_(modemNumber);
      if (!modem) return;
      if (!modem.isTransmitting) {
        modem.isFaulted = false;
      }
      this.faultResetSwitch.deactivate();
      modem.isFaultSwitchUp = false;

      this.emitModemChanged_(modem);
    }, 250);

    this.emitModemChanged_(this.activeModem, 'fault-reset');
  }

  private toggleTestMode(): void {
    this.activeModem.isLoopback = !this.activeModem.isLoopback;

    this.emitModemChanged_(this.activeModem, this.activeModem.isLoopback ? 'loopback-on' : 'loopback-off');
    this.syncDomWithState();
  }

  private updateTransmissionState() {
    // Check power budget if turning on
    if (this.activeModem.isTransmitting) {
      const modemPower = this.calculatePowerBudgetLoad_(this.activeModem.ifSignal.bandwidth, this.activeModem.ifSignal.power);
      if (!this.validatePowerConsumption(modemPower)) {
        this.activeModem.isFaulted = true;
      }
    }
  }

  /**
   * Calculate power budget load for transmitter resource allocation.
   *
   * Wider bandwidth signals at the same power level use more transmitter capacity.
   * This is NOT the RF signal power - it's a metric for budget/resource management.
   *
   * The formula accounts for total energy content: a wider bandwidth signal at
   * the same power level represents more total energy that the transmitter must handle.
   *
   * @param bandwidth Signal bandwidth in Hz
   * @param powerDbm Signal power in dBm (total power, not power density)
   * @returns Power budget load metric in dBm-equivalent
   */
  private calculatePowerBudgetLoad_(bandwidth: Hertz, powerDbm: dBm): dBm {
    const bandwidthMHz = bandwidth / 1e6;
    return (powerDbm + linearPowerToDb(bandwidthMHz)) as dBm;
  }

  /**
   * Public API for adapters - Power budget percentage
   */
  public getPowerPercentage(): number {
    const activeModem = this.activeModem;

    if (!activeModem.isPowered) return 0;

    const modemPower = this.calculatePowerBudgetLoad_(activeModem.ifSignal.bandwidth, activeModem.ifSignal.power);
    return Math.round(this.budgetPercent_(modemPower));
  }

  /**
   * Share of the budget a load uses, %: a ratio of powers, 100·10^((load −
   * budget)/10) (Phase 19.6; it was a ratio of the two dB numbers, which went
   * negative for a load under 0 dBm). 100 % is still load = budget.
   */
  private budgetPercent_(loadDbm: number): number {
    return 100 * dbToLinearPower(loadDbm - this.powerBudget);
  }

  private validatePowerConsumption(modemPower: number, maxPercent = 100): boolean {
    return Math.round(this.budgetPercent_(modemPower)) <= maxPercent;
  }

  /**
   * Public API for adapters - Configuration handlers
   */
  public handleAntennaChange(antennaId: number): void {
    this.inputData.antenna_id = antennaId;
  }

  public handleFrequencyChange(frequencyMHz: number): void {
    if (!this.inputData.ifSignal?.signalId) {
      this.inputData.ifSignal = { ...this.activeModem.ifSignal };
    }
    this.inputData.ifSignal.frequency = (frequencyMHz * 1e6) as IfFrequency;
  }

  public handleBandwidthChange(bandwidthMHz: number): void {
    if (!this.inputData.ifSignal?.signalId) {
      this.inputData.ifSignal = { ...this.activeModem.ifSignal };
    }
    this.inputData.ifSignal.bandwidth = (bandwidthMHz * 1e6) as Hertz;
  }

  public handlePowerChange(powerDbm: number): void {
    if (!this.inputData.ifSignal?.signalId) {
      this.inputData.ifSignal = { ...this.activeModem.ifSignal };
    }
    this.inputData.ifSignal.power = powerDbm as dBm;
  }

  public handleModulationChange(modulation: string): void {
    if (!this.inputData.ifSignal?.signalId) {
      this.inputData.ifSignal = { ...this.activeModem.ifSignal };
    }
    this.inputData.ifSignal.modulation = modulation as ModulationType;
  }

  public handleFecChange(fec: string): void {
    if (!this.inputData.ifSignal?.signalId) {
      this.inputData.ifSignal = { ...this.activeModem.ifSignal };
    }
    this.inputData.ifSignal.fec = fec as FECType;
  }

  /**
   * Stop every modem carrying traffic for a satellite (handover safing,
   * nats-s11-F6): the carrier leaves the IF, not just the muted BUC.
   * @param reason why, for the Ops Log ("handover" logs "... STOPPED (handover)")
   * @returns how many modems were stopped
   */
  public stopTransmittingFor(noradId: number, reason?: string): number {
    const stoppedModems: TransmitterModem[] = [];
    for (const modem of this.state.modems) {
      if (modem.isTransmitting && modem.ifSignal?.noradId === noradId) {
        modem.isTransmitting = false;
        modem.isTransmittingSwitchUp = false;
        stoppedModems.push(modem);
      }
    }
    const stopped = stoppedModems.length;
    if (stopped > 0) {
      this.updateTransmissionState();
      // One event per stopped modem, so each stop is logged like a manual one,
      // marked with its reason so it does not read as an operator action
      for (const modem of stoppedModems) {
        this.emitModemChanged_(modem, 'transmit-off', reason);
      }
      this.syncDomWithState();
    }

    return stopped;
  }

  /**
   * Public API for adapters - Control switches
   */
  /**
   * Key or unkey the active modem's carrier.
   *
   * A modem that is off or still booting cannot key its carrier: the request
   * is refused (not queued), the switch state stays off and the DOM is
   * re-synced so the switch snaps back. The operator keys the carrier again
   * once the modem is up.
   * @returns true when the request was applied
   */
  public handleTransmitToggle(isEnabled: boolean): boolean {
    const activeModem = this.activeModem;
    const modemIndex = this.state.modems.findIndex((m) => m.modem_number === this.state.activeModem);

    if (isEnabled && (!activeModem.isPowered || activeModem.isBooting)) {
      activeModem.isTransmittingSwitchUp = false;
      // Force a re-render even though no state changed, so the switch snaps back
      this.lastRenderState = null;
      this.syncDomWithState();

      return false;
    }

    const wasTransmitting = this.state.modems[modemIndex].isTransmitting;
    this.activeModem.isTransmittingSwitchUp = isEnabled;
    this.state.modems[modemIndex].isTransmitting = isEnabled;
    this.updateTransmissionState();

    // The event carries the modem that was switched (not modems[modem.id]:
    // an authored id that is not the array index named the wrong modem in
    // the Ops Log, nats-r3-s11-F1)
    let action: TxModemAction | undefined;
    if (isEnabled !== wasTransmitting) {
      action = isEnabled ? 'transmit-on' : 'transmit-off';
    }
    this.emitModemChanged_(this.state.modems[modemIndex], action);

    this.syncDomWithState();

    return true;
  }

  public handleFaultReset(): void {
    this.toggleFaultReset();
  }

  public handleLoopbackToggle(isEnabled: boolean): void {
    const changed = this.activeModem.isLoopback !== isEnabled;
    this.activeModem.isLoopback = isEnabled;

    let action: TxModemAction | undefined;
    if (changed) {
      action = isEnabled ? 'loopback-on' : 'loopback-off';
    }
    this.emitModemChanged_(this.activeModem, action);

    this.syncDomWithState();
  }

  /**
   * Power the active modem on or off.
   *
   * Power-on starts a firmware boot of BOOT_TIME_MS: the modem reports
   * isBooting (front panel BOOTING) and refuses carrier keying until the boot
   * completes. Powering off cancels a boot in progress.
   */
  public handlePowerToggle(isEnabled: boolean): void {
    const modem = this.activeModem;
    const modemNumber = modem.modem_number;

    if (isEnabled && modem.isBooting) {
      return; // Already booting; a second power-on does not restart the boot
    }

    // A new power command supersedes any pending power sequence
    SimClock.clearTimer(this.powerTimers_.get(modemNumber));
    this.powerTimers_.delete(modemNumber);

    if (isEnabled) {
      if (modem.isPowered) {
        return; // Already up (a pending power-down, if any, is cancelled above)
      }

      modem.isBooting = true;
      this.bootStartRunMs_.set(modemNumber, SimClock.runMs());
      this.emitModemChanged_(modem, 'power-on');
      this.syncDomWithState();

      this.powerTimers_.set(
        modemNumber,
        SimClock.setTimeout(() => this.completeBoot_(modemNumber), Transmitter.BOOT_TIME_MS)
      );

      return;
    }

    // Turning off power stops transmission and drops the carrier switch:
    // after the next boot the operator must key the carrier deliberately
    modem.isTransmitting = false;
    modem.isTransmittingSwitchUp = false;
    modem.isFaulted = false;

    if (modem.isBooting) {
      modem.isBooting = false;
      this.bootStartRunMs_.delete(modemNumber);
      this.emitModemChanged_(modem);
      this.syncDomWithState();
    }

    this.powerTimers_.set(
      modemNumber,
      SimClock.setTimeout(() => {
        this.powerTimers_.delete(modemNumber);
        // Look the modem up again: state may hold a new object by now
        const current = this.findModem_(modemNumber);
        if (!current) return;
        current.isPowered = false;
        this.emitModemChanged_(current, 'power-off');
        this.syncDomWithState();
      }, Transmitter.POWER_DOWN_MS)
    );
  }

  /** True while the given modem (default: the active one) is booting */
  public isModemBooting(modemNumber: number = this.state.activeModem): boolean {
    return this.state.modems.find((m) => m.modem_number === modemNumber)?.isBooting === true;
  }

  /**
   * Run time left in the given modem's boot (ms), or 0 when it is not booting.
   * The front panel shows it as the boot countdown.
   */
  public getBootRemainingMs(modemNumber: number = this.state.activeModem): number {
    const startedAt = this.bootStartRunMs_.get(modemNumber);
    if (startedAt === undefined || !this.isModemBooting(modemNumber)) return 0;

    return Math.max(0, Transmitter.BOOT_TIME_MS - (SimClock.runMs() - startedAt));
  }

  private findModem_(modemNumber: number): TransmitterModem | undefined {
    return this.state.modems.find((m) => m.modem_number === modemNumber);
  }

  /**
   * Finish a boot. The modem is looked up by number at completion time, not
   * captured at power-on: an Apply or a sync during the boot may have put a
   * new modem object into state, and finishing the stale one left the live
   * modem in BOOTING forever (nats-r3-s03-F1).
   */
  private completeBoot_(modemNumber: number): void {
    this.powerTimers_.delete(modemNumber);
    this.bootStartRunMs_.delete(modemNumber);
    const modem = this.findModem_(modemNumber);
    if (!modem) return;
    modem.isBooting = false;
    modem.isPowered = true;
    this.emitModemChanged_(modem, 'boot-complete');
    this.syncDomWithState();
  }

  /**
   * SimClock.reset() drops pending timers. A boot whose timer was dropped (run
   * time went backwards) would leave the modem locked out forever, so finish it.
   */
  private recoverOrphanedBoots_(): void {
    if (this.bootStartRunMs_.size === 0) return;

    const now = SimClock.runMs();
    for (const modem of this.state.modems) {
      const startedAt = this.bootStartRunMs_.get(modem.modem_number);
      if (startedAt === undefined) continue;
      // Timer dropped by a clock reset, or overdue (the boot must always finish)
      const overdue = now - startedAt > Transmitter.BOOT_TIME_MS + Transmitter.BOOT_GRACE_MS;
      if (modem.isBooting && (now < startedAt || overdue)) {
        this.completeBoot_(modem.modem_number);
      }
    }
  }

  private emitModemChanged_(modem: TransmitterModem, action?: TxModemAction, reason?: string): void {
    this.emit(Events.TX_CONFIG_CHANGED, {
      uuid: this.uuid,
      modem: modem.modem_number,
      config: modem,
      ...(action ? { action } : {}),
      ...(reason ? { reason } : {}),
    });
  }

  /**
   * Public API for adapters - Apply pending configuration changes
   */
  public applyChanges(): void {
    this.updateTransmissionState();

    // Find the correct array index for the active modem
    const modemIndex = this.state.modems.findIndex((m) => m.modem_number === this.state.activeModem);
    if (modemIndex === -1) {
      console.warn('[Transmitter.applyChanges] Could not find modem with modem_number:', this.state.activeModem);
      return;
    }

    // Update the modem configuration in place, merging ifSignal properties.
    // In place keeps the modem's identity, so a boot in progress (and any other
    // holder of the object) sees the applied config; replacing the object
    // wedged a boot started before the Apply (nats-r3-s03-F1).
    const modem = this.state.modems[modemIndex];
    modem.antenna_id = this.inputData.antenna_id ?? modem.antenna_id;
    modem.ifSignal = {
      ...modem.ifSignal,
      ...this.inputData.ifSignal,
    };

    this.emitModemChanged_(modem, 'config');

    // Reset inputData to match the newly applied state
    this.inputData = structuredClone(this.state.modems[modemIndex]);

    this.syncDomWithState();
  }

  syncDomWithState(): void {
    // Avoid unnecessary DOM updates by shallow comparing serialized state
    if (JSON.stringify(this.state) === JSON.stringify(this.lastRenderState)) {
      return; // No changes, skip update
    }

    const parentDom = this.domCache['parent'];

    // Update status
    const isTransmitting = this.state.modems.some((m) => m.isTransmitting);
    const somePower = this.state.modems.some((m) => m.isPowered);
    if (somePower) {
      this.domCache['led'].className = `led ${isTransmitting ? 'led-red' : 'led-green'}`;
    } else {
      this.domCache['led'].className = `led`;
    }

    // Update modem buttons
    const modemButtons = parentDom.querySelectorAll('.btn-modem');
    modemButtons.forEach((btn) => {
      const modemNum = Number((btn as HTMLElement).dataset['modem']);
      const modem = this.state.modems.find((m) => m.modem_number === modemNum);
      const isActive = modemNum === this.state.activeModem;
      const transmittingClass = modem?.isTransmitting ? 'transmitting' : '';
      btn.className = `btn-modem ${isActive ? 'active' : ''} ${transmittingClass}`.trim();
    });

    // Sync active modem inputs
    const activeModem = this.activeModem;

    if (this.domCache['inputAntenna']) {
      const sel = this.domCache['inputAntenna'] as HTMLSelectElement;
      for (const element of sel.options) {
        element.selected = Number(element.value) === (this.inputData.antenna_id ?? activeModem.antenna_id);
      }
    }

    // Convert Hertz to MHz for display
    const freqHz = this.inputData.ifSignal?.frequency ?? activeModem.ifSignal.frequency ?? 0;
    (this.domCache['inputFrequency'] as HTMLInputElement).value = freqHz ? String(freqHz / 1e6) : '';

    // Convert Hertz to MHz for display
    const bwHz = this.inputData.ifSignal?.bandwidth ?? activeModem.ifSignal.bandwidth ?? 0;
    (this.domCache['inputBandwidth'] as HTMLInputElement).value = bwHz ? String(bwHz / 1e6) : '';

    (this.domCache['inputPower'] as HTMLInputElement).value = String(this.inputData.ifSignal?.power ?? activeModem.ifSignal.power ?? '');
    (this.domCache['inputModulation'] as HTMLSelectElement).value = String(this.inputData.ifSignal?.modulation ?? activeModem.ifSignal.modulation ?? '');
    (this.domCache['inputFec'] as HTMLSelectElement).value = String(this.inputData.ifSignal?.fec ?? activeModem.ifSignal.fec ?? '');

    // Update current-value labels (antenna, freq, bw, power, modulation, fec)
    const currentValueEls = parentDom.querySelectorAll('.tx-modem-config .current-value');
    if (activeModem && currentValueEls.length >= 6) {
      (currentValueEls[0] as HTMLElement).textContent = String(activeModem.antenna_id);
      (currentValueEls[1] as HTMLElement).textContent = `${activeModem.ifSignal.frequency / 1e6} MHz`;
      (currentValueEls[2] as HTMLElement).textContent = `${activeModem.ifSignal.bandwidth / 1e6} MHz`;
      (currentValueEls[3] as HTMLElement).textContent = `${activeModem.ifSignal.power} dBm`;
      (currentValueEls[4] as HTMLElement).textContent = String(activeModem.ifSignal.modulation);
      (currentValueEls[5] as HTMLElement).textContent = String(activeModem.ifSignal.fec);
    }

    // Update power meter
    const pct = this.getPowerPercentage();
    if (this.domCache['powerBar']) {
      const bar = this.domCache['powerBar'];
      bar.style.width = `${Math.min(pct, 100)}%`;
      if (pct > 100) bar.classList.add('over-budget');
      else bar.classList.remove('over-budget');
    }
    if (this.domCache['powerPercentage']) {
      this.domCache['powerPercentage'].textContent = `${Math.round(pct)}%`;
    }

    // Update transmit button active class
    this.txToggleSwitch.sync(this.activeModem.isTransmittingSwitchUp);
    this.faultResetSwitch.sync(this.activeModem.isFaultSwitchUp);
    this.loopbackSwitch.sync(this.activeModem.isLoopback);
    this.powerSwitch.sync(activeModem.isPowered);

    // Update physical light indicators
    this.domCache['txActivePowerLight'].className = `indicator-light ${activeModem.isPowered ? 'on' : 'off'}`;
    this.domCache['txTransmittingLight'].className = `indicator-light ${activeModem.isTransmitting ? 'on' : 'off'}`;
    this.domCache['txFaultLight'].className = `indicator-light ${activeModem.isPowered ? 'on' : 'off'}`;
    this.domCache['txFaultLight'].parentElement.className = `status-indicator ${activeModem.isFaulted ? 'fault' : ''}`;
    this.domCache['txLoopbackLight'].className = `indicator-light ${activeModem.isLoopback ? 'on' : 'off'}`;
    // Save snapshot
    this.lastRenderState = structuredClone(this.state);
  }
}
