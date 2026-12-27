import { PowerSwitch } from '@app/components/power-switch/power-switch';
import { html } from '@app/engine/utils/development/formatter';
import { qs } from '@app/engine/utils/query-selector';
import { AntennaCore } from '@app/equipment/antenna';
import { AlarmStatus, BaseEquipment } from '@app/equipment/base-equipment';
import { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { plantPowers } from '@app/physical/plant-bridge';
import { Rng } from '@app/simulation/rng';
import { SimClock } from '@app/simulation/sim-clock';
import { isCableLost, isWithoutPower } from '@app/site3d/faults/fault-state';
import { FECType, IfSignal, MHz, ModulationType } from '@app/types';
import {
  CARRIER_DETECT_CN_DB,
  type DemodulatorReading,
  type EquipmentContext,
  openLine,
  ReceiveModem,
  type ReceiveModemConnections,
  type ReceiveModemEvent,
  type ReceiveModemInput,
  type ReceiveModemMemory,
  TUNER_AGC_RANGE_DB,
} from '@klgs/equipment';
import type { DemodEqualizer } from '@rftk';
import { ADCDegradationResult, adcDegradationFrom } from './adc-degradation';
import { Modcod, modcodFor, requiredCnDb as requiredCnForModcod, symbolRateHz } from './modcod';
import './receiver.css';

/**
 * A modem's lock history on its current tuning (Phase 31 D1): whether it has
 * had lock and, once it drops it, when. Kept until the modem relocks, is
 * retuned (frequency, bandwidth, modulation or FEC) or is powered off, so a
 * lock loss stays visible while the modem is out.
 */
export interface ModemLockTransition {
  /** The modem was locked on this tuning */
  hadLock: boolean;
  /** Run time (ms) the lock was lost; null while it holds */
  lockLostAtMs: number | null;
  /** Carrier the modem was last locked to */
  lastSignalId: string;
}

export interface ReceiverModemState {
  antenna_id: number;
  modemNumber: number; // 1-4
  frequency: MHz; // MHz
  bandwidth: MHz; // MHz
  modulation: ModulationType;
  fec: FECType;
  isPowered: boolean;
  /**
   * Automatic frequency control: when enabled the modem center frequency slews
   * toward the received carrier (rate-limited), tracking Doppler drift.
   * Opt-in: when omitted/false tuning is fully manual (legacy behavior).
   */
  isAfcEnabled?: boolean;
}

export interface ReceiverState {
  uuid: string;
  team_id: number;
  server_id: number;
  modems: ReceiverModemState[];
  activeModem: number;
  availableSignals: {
    id: string;
    feed: string;
    isDegraded: boolean;
  }[];
  /**
   * Demodulator equalization (phase 51 MODEM-BW-01): professional satellite modems run an adaptive MMSE
   * equalizer (the default); hobbyist SDR software on backyard stations does not ('none')
   */
  equalizer?: DemodEqualizer;
  /** Lock memory of each modem that was read, by modem number. Present in saves only (see `saveState`). */
  deviceMemory?: { runMs: number; modems: Record<string, ReceiveModemMemory> };
}

/** Simulation steps from a restore until a signal sent through a satellite is back at the station */
const LOCK_RESTORE_STEPS = 4;

/**
 * Signal information for IQ constellation display.
 * Uses relaxed filtering to show signals even when modem config doesn't match.
 */
export interface IQSignalInfo {
  hasCarrier: boolean; // Any RF signal in bandwidth
  hasLock: boolean; // Modem can demodulate (mod + FEC match)
  actualModulation: ModulationType | null;
  configuredModulation: ModulationType;
  cnRatio_dB: number; // Carrier-to-noise ratio (raw, before ADC effects)
  frequencyOffset_Hz: number; // Offset from center frequency
  modulationMismatch: boolean;
  fecMismatch: boolean;
  /** ADC degradation result (clipping/quantization effects) */
  adcDegradation?: ADCDegradationResult;
  /** Effective C/N ratio after ADC penalty applied */
  effectiveCnRatio_dB?: number;
  /** Carrier label pair (modulation/FEC) differs from the modem's: no lock whatever the C/N */
  formatMismatch?: boolean;
  /** Signal ID of the carrier the modem is measuring */
  targetSignalId?: string;
  /** Symbol rate of the target carrier (occupied bandwidth / (1 + roll-off)), Hz */
  symbolRate_Hz?: number;
  /** Es/N0 before the ADC: C / (k T Rs + interference in the carrier's band), dB */
  esN0_dB?: number;
  /** Es/N0 after the ADC's quantization and clipping noise, dB; this is what locks */
  effectiveEsN0_dB?: number;
  /** Es/N0 lost to untracked LO phase noise, dB (Phase 19.6) */
  phaseNoisePenalty_dB?: number;
  /** Carrier to noise-plus-interference density, C/(N0 + I0), dB-Hz: C/N + 10 log10(modem bandwidth) */
  cn0_dBHz?: number;
  /** The modem's MODCOD (its configured labels); null for labels no demodulator locks to */
  modcod?: Modcod | null;
  /** Es/N0 the modem's MODCOD needs (DVB-S2 QEF + implementation loss), dB */
  requiredEsN0_dB?: number;
  /** Effective Es/N0 minus the required Es/N0, dB */
  lockMargin_dB?: number;
  /** Lock tracker state: acquiring = above threshold, waiting out the acquisition time */
  lockState?: 'locked' | 'acquiring' | 'unlocked';
  /** Locked with less than 1 dB of margin (with 0.5 dB recovery hysteresis) */
  isLowMargin?: boolean;
  /** Noise floor in dBm (for debugging/teaching) */
  noiseFloor_dBm?: number;
  /** Signal level in dBm (for debugging/teaching) */
  signalLevel_dBm?: number;
  /** Expected bandwidth from modem configuration (Hz) */
  expectedBandwidth_Hz?: number;
  /** Usable bandwidth after IF filter clipping (Hz) */
  usableBandwidth_Hz?: number;
  /** True if bandwidth was significantly clipped by IF filter */
  /** The IF filter's -3 dB passband cuts into the carrier's occupied band (phase 51: informational, the cost is in Es/N0) */
  isBandwidthClipped?: boolean;
  /** The modem's set symbol rate is not the carrier's: 'wide' when the setting is higher. No timing loop pulls in a wrong rate */
  symbolRateMismatch?: 'wide' | 'narrow';
  /** Es/N0 the IF filter and notches cost at the decision point (ISI and noise shaping), dB; negative is a gain */
  filterDistortion_dB?: number;
  /** Thermal noise floor in dBm (before adding interference) */
  thermalNoiseFloor_dBm?: number;
  /** Total interference power in modem bandwidth (dBm), undefined if no interference */
  interferencePower_dBm?: number;
  /** Number of interfering signals in modem bandwidth */
  interferenceCount?: number;
}

/**
 * Receiver - Single receiver case containing 4 modems
 * Manages modem configuration and signal reception state
 * Extends Equipment base class for standard lifecycle
 */
export class Receiver extends BaseEquipment {
  state: ReceiverState;
  private inputData: Partial<ReceiverModemState> = {};
  private readonly antennas_: AntennaCore[];
  private lastRenderState: ReceiverState | null = null;
  private mediaCache: { [url: string]: HTMLImageElement | HTMLVideoElement | HTMLIFrameElement } = {};
  private videoPlayTime: { [url: string]: number } = {};
  powerSwitch: PowerSwitch;
  rfFrontEnd_: RFFrontEndCore | null = null;
  /** The A or B of its unit in the station's rooms */
  roomTag?: string;
  /** The placeholder uuid getDefaultState() carries, never a real receiver's */
  private static readonly DEFAULT_UUID_ = 'default';

  constructor(parentId: string, antennas: AntennaCore[], state?: Partial<ReceiverState>, teamId: number = 1, serverId: number = 1) {
    super(teamId);

    this.antennas_ = antennas;

    const defaults = Receiver.getDefaultState();

    // getDefaultState() carries the placeholder uuid 'default': a receiver
    // built from it (a second station's {...getDefaultState(), ...}) takes its
    // own, so its events tag the right station and its DOM ids stay unique
    // (Phase 33 D9, nats-r7-s03-F1)
    const uuid = state?.uuid !== undefined && state.uuid !== Receiver.DEFAULT_UUID_ ? state.uuid : this.uuid;
    const team_id = state?.team_id ?? this.teamId;
    const server_id = state?.server_id ?? serverId;

    // Merge modem overrides by modemNumber (so callers don't have to provide a full ordered array)
    const overridesByModemNumber = new Map<number, Partial<ReceiverModemState>>((state?.modems ?? []).map((m) => [m.modemNumber, m]));

    const modems: ReceiverModemState[] = defaults.modems.map((def) => {
      const override = overridesByModemNumber.get(def.modemNumber);
      return {
        ...def,
        ...override,
        // Ensure identity field remains correct unless explicitly overridden
        modemNumber: override?.modemNumber ?? def.modemNumber,
      };
    });

    this.state = {
      ...defaults,
      ...state,
      uuid,
      team_id,
      server_id,
      modems,
      activeModem: state?.activeModem ?? defaults.activeModem,
      availableSignals: state?.availableSignals ?? defaults.availableSignals,
    };

    this.build(parentId);

    this.followClock_();
    EventBus.getInstance().on(Events.SYNC, this.syncDomWithState.bind(this));
    EventBus.getInstance().once(Events.SYNC, this.initialSync.bind(this));
  }

  /**
   * Lock threshold expressed as C/N (dB) in the carrier's occupied bandwidth
   * (= a modem tuned to the carrier's bandwidth): the MODCOD's Es/N0 threshold
   * (DVB-S2 QEF + 1 dB implementation loss) less 10 log(1 + roll-off).
   * QPSK 3/4: 5.03 dB Es/N0 = 4.24 dB C/N. Infinity for labels that never lock.
   */
  static requiredCnDb(modulation: string, fec = '3/4'): number {
    const modcod = modcodFor(modulation, fec);
    if (!modcod) return Number.POSITIVE_INFINITY;
    const rs = symbolRateHz(1);
    return requiredCnForModcod(modcod, 1, rs);
  }

  /** Added to run time: after a restore, the times in the saved lock memory go on from the save */
  private clockOffsetMs_ = 0;
  /** Lock memory from a save, until `lockRestoreSteps_` is 0 */
  private savedLocks_: ReceiverState['deviceMemory'];
  /**
   * The station's own signal needs some steps to come back from the satellite: transmitter, antenna, satellite. The
   * modems get their lock memory again in each of them, so none loses a carrier that is still on its way.
   */
  private lockRestoreSteps_ = 0;
  private readonly klgsContext_: EquipmentContext = {
    clock: { runMs: () => SimClock.runMs() + this.clockOffsetMs_, nowMs: () => SimClock.nowMs() },
    // One draw per name, not a stream: an attempt draws the same acquisition time in every run of a seed
    random: (name) => {
      const next = () => Rng.hashUniform(`${Rng.getSeed()}:${name}`);
      return {
        next,
        uniform: (min, max) => min + (max - min) * next(),
        gaussian: () => {
          throw new Error('the demodulator draws no gaussian numbers');
        },
      };
    },
  };
  /** The klgs modem behind each modem number, built when it is first read */
  private readonly receiveModems_ = new Map<number, { device: ReceiveModem; modem: ReceiverModemState }>();

  /** The klgs modem working on this state object. Apply and sync replace the object; the lock carries on. */
  private receiveModem_(modem: ReceiverModemState, memory?: ReceiveModemMemory): ReceiveModem {
    const known = this.receiveModems_.get(modem.modemNumber);
    if (known) {
      known.modem = modem;
      return known.device;
    }

    const receiver = this;
    const config = {
      get id() {
        return `${receiver.state.server_id}:${modem.modemNumber}`;
      },
      get equalizer() {
        return receiver.state.equalizer;
      },
    };
    const entry = { modem } as { device: ReceiveModem; modem: ReceiverModemState };
    entry.device = new ReceiveModem(
      this.klgsContext_,
      config,
      {
        get isPowered() {
          return entry.modem.isPowered;
        },
        get isAfcEnabled() {
          return entry.modem.isAfcEnabled ?? false;
        },
        get tuning() {
          const { frequency, bandwidth, modulation, fec } = entry.modem;
          return { centerHz: frequency * 1e6, bandwidthHz: bandwidth * 1e6, modulation, fec };
        },
        // Only automatic frequency control writes here, and it moves the frequency alone
        set tuning({ centerHz }) {
          entry.modem.frequency = (centerHz / 1e6) as MHz;
        },
      },
      memory
    );
    this.receiveModems_.set(modem.modemNumber, entry);
    return entry.device;
  }

  static getDefaultState(): ReceiverState {
    const modems: ReceiverModemState[] = Array.from({ length: 4 }, (_, idx) => {
      const modemNumber = idx + 1;

      return {
        modemNumber,
        antenna_id: modemNumber <= 2 ? 1 : 2,
        frequency: 1400 as MHz, // IF Band after downconversion
        bandwidth: 20 as MHz,
        modulation: 'QPSK' as ModulationType,
        fec: '1/2' as FECType,
        isPowered: true,
      };
    });

    return {
      uuid: 'default',
      team_id: 1,
      server_id: 1,
      modems,
      activeModem: 1,
      availableSignals: [],
    };
  }

  /** The modem's power switch AND the physical plant's supply (read time only; the switch state is never rewritten) */
  private modemLive_(modem: { isPowered: boolean }): boolean {
    return modem.isPowered && this.hasSupply_();
  }

  update(): void {
    // Run every modem each step, so acquisition time accrues whether or not anything is looking at it
    this.receiveModems.forEach((modem, index) => this.stepModem_(modem, index));
    this.afterStep();
  }

  private stepModem_(modem: ReceiveModem, index: number): void {
    const event = modem.update(this.modemInput_(index));
    if (event) this.onReceiveModemEvent(index, event);
  }

  private hasOwnPower_(): boolean {
    return !isWithoutPower(this.rfFrontEnd_?.groundStationId, `rx-modem.${this.roomTag}`);
  }

  private hasSupply_(): boolean {
    return plantPowers('modem') && this.hasOwnPower_();
  }

  private hasCable_(index: number): boolean {
    return !isCableLost(this.rfFrontEnd_?.groundStationId, `rx-modem.${this.roomTag}:Receiver ${'ABCD'[index]} input`);
  }

  /** What each modem lost, in the order of `receiveModems`. No entry for one that has everything. */
  connections(): (ReceiveModemConnections | undefined)[] {
    if (!this.hasOwnPower_()) return this.state.modems.map(() => ({ hasSupply: false }));

    return this.state.modems.map((_, index) => (this.hasCable_(index) ? undefined : { isIfConnected: false }));
  }

  /** The klgs receive modems, in the order of `state.modems` */
  get receiveModems(): ReceiveModem[] {
    if (this.savedLocks_) {
      this.receiveModems_.clear();
      for (const modem of this.state.modems) {
        const memory = this.savedLocks_.modems[modem.modemNumber];
        // Null: a carrier that is not back yet is not reported as lost
        this.receiveModem_(modem, memory && { ...memory, wasLocked: null });
      }
      if (--this.lockRestoreSteps_ === 0) this.savedLocks_ = undefined;
    }
    return this.state.modems.map((modem) => this.receiveModem_(modem));
  }

  /** Reports a lock that changed in a step. `index` is the modem's place in `receiveModems`. */
  onReceiveModemEvent(index: number, event: ReceiveModemEvent): void {
    this.emit(event === 'locked' ? Events.RX_SIGNAL_FOUND : Events.RX_SIGNAL_LOST, { uuid: this.uuid, modem: this.state.modems[index].modemNumber });
  }

  afterStep(): void {
    this.checkForAlarms_();
    this.syncDomWithState();
  }

  public handleAfcToggle(modemNumber: number, isEnabled: boolean): void {
    const modem = this.state.modems.find((m) => m.modemNumber === modemNumber);
    if (modem) {
      modem.isAfcEnabled = isEnabled;
    }
  }

  public handleModemFrequencyChange(modemNumber: number, frequencyMHz: number): void {
    const modem = this.state.modems.find((m) => m.modemNumber === modemNumber);
    if (modem) {
      modem.frequency = frequencyMHz as MHz;
    }
  }

  public handleModemConfigChange(modemNumber: number, config: { modulation?: ModulationType; fec?: FECType; bandwidthMHz?: number }): void {
    const modem = this.state.modems.find((m) => m.modemNumber === modemNumber);
    if (!modem) return;

    if (config.modulation !== undefined) {
      modem.modulation = config.modulation;
    }
    if (config.fec !== undefined) {
      modem.fec = config.fec;
    }
    if (config.bandwidthMHz !== undefined && config.bandwidthMHz > 0) {
      modem.bandwidth = config.bandwidthMHz as MHz;
    }
  }

  initialSync(): void {
    this.inputData = { ...this.activeModem };
  }

  initializeDom(parentId: string): HTMLElement {
    const parentDom = super.initializeDom(parentId);
    const ledColor = this.getLedColor();
    const feedUrl = this.getVisibleSignals()[0]?.feed || '';

    this.powerSwitch = PowerSwitch.create(`rx-power-switch-${this.state.uuid}${this.activeModem.modemNumber}`, this.activeModem.isPowered);

    parentDom.innerHTML = html`
      <div class="equipment-case receiver-box">
        <div class="equipment-case-header">
          <div class="equipment-case-title">Receiver Case ${this.uuidShort}</div>
          <div class="equipment-case-power-controls">
            <div class="equipment-case-main-power"></div>
            <div class="equipment-case-status-indicator">
              <span class="equipment-case-status-label">Status</span>
              <div class="led ${ledColor}"></div>
            </div>
          </div>
        </div>

        <div class="receiver-controls">
          <!-- Modem Selection Buttons -->
          <div class="modem-buttons">
            ${this.state.modems
              .map(
                (modem) => html`
              <button id="modem-${modem.modemNumber}"
                class="btn-modem ${modem.modemNumber === this.state.activeModem ? 'active' : ''} ${this.getModemStatusClass(modem)}"
                data-modem="${modem.modemNumber}">
                ${modem.modemNumber}
              </button>
            `
              )
              .join('')}
          </div>

          <!-- Main content area with config and video side by side -->
          <div class="receiver-main-content">
            <!-- Active Modem Configuration -->
            <div class="rx-modem-config">
              <div class="config-row">
                <label>Antenna</label>
                <select class="input-rx-antenna" data-param="antenna_id">
                  <option value="1" ${this.inputData.antenna_id === 1 ? 'selected' : ''}>1</option>
                  <option value="2" ${this.inputData.antenna_id === 2 ? 'selected' : ''}>2</option>
                </select>
                <span class="current-value">${this.inputData.antenna_id ?? 1}</span>
              </div>

              <div class="config-row">
                <label>Freq (MHz)</label>
                <input
                  type="text"
                  class="input-rx-frequency"
                  data-param="frequency"
                  value="${this.inputData.frequency ?? this.activeModem?.frequency}"
                />
                <span class="current-value">${this.activeModem?.frequency} MHz</span>
              </div>

              <div class="config-row">
                <label>BW (MHz)</label>
                <input
                  type="text"
                  class="input-rx-bandwidth"
                  data-param="bandwidth"
                  value="${this.inputData.bandwidth ?? this.activeModem?.bandwidth}"
                />
                <span class="current-value">${this.activeModem?.bandwidth} MHz</span>
              </div>

              <div class="config-row">
                <label>Modulation</label>
                <select class="input-rx-modulation" data-param="modulation">
                  <option value="BPSK" ${this.inputData.modulation === 'BPSK' ? 'selected' : ''}>BPSK</option>
                  <option value="QPSK" ${this.inputData.modulation === 'QPSK' ? 'selected' : ''}>QPSK</option>
                  <option value="8QAM" ${this.inputData.modulation === '8QAM' ? 'selected' : ''}>8QAM</option>
                  <option value="16QAM" ${this.inputData.modulation === '16QAM' ? 'selected' : ''}>16QAM</option>
                </select>
                <span class="current-value">${this.activeModem?.modulation}</span>
              </div>

              <div class="config-row">
                <label>FEC</label>
                <select class="input-rx-fec" data-param="fec">
                  <option value="1/2" ${this.inputData.fec === '1/2' ? 'selected' : ''}>1/2</option>
                  <option value="2/3" ${this.inputData.fec === '2/3' ? 'selected' : ''}>2/3</option>
                  <option value="3/4" ${this.inputData.fec === '3/4' ? 'selected' : ''}>3/4</option>
                  <option value="5/6" ${this.inputData.fec === '5/6' ? 'selected' : ''}>5/6</option>
                  <option value="7/8" ${this.inputData.fec === '7/8' ? 'selected' : ''}>7/8</option>
                </select>
                <span class="current-value">${this.activeModem?.fec}</span>
              </div>

              <div class="config-actions">
                <button class="btn-apply" data-action="apply">Apply</button>
              </div>
            </div>

            <!-- Video Monitor -->
            <div class="video-monitor">
              <div class="monitor-screen ${feedUrl.length > 0 ? 'signal-found' : 'no-signal'}">
                ${
                  feedUrl.length > 0
                    ? html`<div class="signal-indicator">
                      <video class="video-feed" src="/videos/${feedUrl}" alt="Video Feed" autoplay muted loop />
                    </div>`
                    : html`<span class="no-signal-text">NO SIGNAL</span>`
                }
              </div>
            </div>

            <!-- Power Switch -->
            <div class="status-indicator online">
              <span id="rx-active-power-light" class="indicator-light ${this.activeModem.isPowered ? 'on' : 'off'}"></span>
              <span class="indicator-label">Online</span>
              ${this.powerSwitch.html}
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
    </div>
    `;

    // Cache frequently used DOM nodes for efficient updates
    this.domCache['parent'] = parentDom;
    this.domCache['led'] = qs('.led', parentDom);
    this.state.modems.forEach((modem) => {
      this.domCache[`modemButton${modem.modemNumber}`] = qs(`#modem-${modem.modemNumber}`, parentDom);
    });
    this.domCache['inputAntenna'] = qs('.input-rx-antenna', parentDom);
    this.domCache['inputFrequency'] = qs('.input-rx-frequency', parentDom);
    this.domCache['inputBandwidth'] = qs('.input-rx-bandwidth', parentDom);
    this.domCache['inputModulation'] = qs('.input-rx-modulation', parentDom);
    this.domCache['inputFec'] = qs('.input-rx-fec', parentDom);
    this.domCache['btnApply'] = qs('.btn-apply', parentDom);
    this.domCache['monitorScreen'] = qs('.monitor-screen', parentDom);
    this.domCache['rxActivePowerLight'] = qs('#rx-active-power-light', parentDom);
    this.domCache['bottom-status-bar'] = qs('.bottom-status-bar', parentDom);

    const currentValueEls = parentDom.querySelectorAll('.current-value');
    this.domCache['currentValueAntenna'] = currentValueEls[0] as HTMLElement;
    this.domCache['currentValueFrequency'] = currentValueEls[1] as HTMLElement;
    this.domCache['currentValueBandwidth'] = currentValueEls[2] as HTMLElement;
    this.domCache['currentValueModulation'] = currentValueEls[3] as HTMLElement;
    this.domCache['currentValueFec'] = currentValueEls[4] as HTMLElement;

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

    this.powerSwitch.addEventListeners(this.togglePower.bind(this));
  }

  protected checkForAlarms_(): void {
    this.updateStatusBar(this.domCache['bottom-status-bar'], this.getStatusAlarms());
  }

  public getStatusAlarms(): AlarmStatus[] {
    const alarms: AlarmStatus[] = [];

    // Any powered modem decoding a carrier, not the active modem's
    // availableSignals: a modem tab click rebuilt that list, so the alarm
    // vanished and was re-stamped (Phase 32 D15, nats-r7-s14-F2)
    if (this.state.modems.some((modem) => this.modemLive_(modem) && this.getVisibleSignals(modem).length > 0)) {
      alarms.push({
        message: `Signal(s) Detected`,
        severity: 'info',
      });
    }

    return alarms;
  }

  private togglePower(isOn: boolean): void {
    SimClock.setTimeout(
      () => {
        this.activeModem.isPowered = isOn;

        this.emit(Events.RX_CONFIG_CHANGED, {
          uuid: this.uuid,
          modem: this.state.activeModem,
          config: this.state.modems.find((m) => m.modemNumber === this.state.activeModem),
        });
        this.syncDomWithState();
      },
      isOn ? 4000 : 250
    );
  }

  protected initialize_(): void {
    this.syncDomWithState();

    // Listen for antenna changes
    this.subscribeToAntennaEvents();
  }

  connectRfFrontEnd(rfFrontEnd: RFFrontEndCore) {
    this.rfFrontEnd_ = rfFrontEnd;
  }

  private subscribeToAntennaEvents() {
    this.on(Events.ANTENNA_STATE_CHANGED, () => {
      this.syncDomWithState();
    });

    this.on(Events.TX_CONFIG_CHANGED, () => {
      this.syncDomWithState();
    });

    this.on(Events.TX_TRANSMIT_CHANGED, () => {
      this.syncDomWithState();
    });
  }

  /** The state plus the modems' lock memory, so a restored receiver does not lose its carrier */
  get saveState(): ReceiverState {
    const modems = Object.fromEntries([...this.receiveModems_].map(([number, { device }]) => [number, device.snapshot().memory]));
    return { ...this.state, deviceMemory: this.savedLocks_ ?? { runMs: this.klgsContext_.clock.runMs(), modems } };
  }

  public sync(data: Partial<ReceiverState>): void {
    if (data.modems) {
      this.state.modems = data.modems;
    }
    if (data.deviceMemory) {
      this.clockOffsetMs_ = data.deviceMemory.runMs - SimClock.runMs();
      this.savedLocks_ = data.deviceMemory;
      this.lockRestoreSteps_ = LOCK_RESTORE_STEPS;
    }
    this.state.activeModem = data.activeModem ?? this.state.activeModem;
    this.syncDomWithState();
  }

  /**
   * Private Methods
   */

  get activeModem(): ReceiverModemState {
    return this.state.modems.find((m) => m.modemNumber === this.state.activeModem) ?? this.state.modems[0];
  }

  get antennas(): AntennaCore[] {
    return this.antennas_;
  }

  /**
   * Public API Methods - For Adapter Pattern
   */

  public setActiveModem(modemNumber: number): void {
    this.state.activeModem = modemNumber;
    this.inputData = { ...this.activeModem };
    this.syncDomWithState();

    // Emit event for modem change
    this.emit(Events.RX_ACTIVE_MODEM_CHANGED, {
      uuid: this.uuid,
      activeModem: modemNumber,
    });
  }

  public handleAntennaChange(antennaId: number): void {
    this.inputData.antenna_id = antennaId;
  }

  public handleFrequencyChange(frequencyMHz: number): void {
    this.inputData.frequency = frequencyMHz as MHz;
  }

  public handleBandwidthChange(bandwidthMHz: number): void {
    this.inputData.bandwidth = bandwidthMHz as MHz;
  }

  public handleModulationChange(modulation: ModulationType): void {
    this.inputData.modulation = modulation;
  }

  public handleFecChange(fec: FECType): void {
    this.inputData.fec = fec;
  }

  public handlePowerToggle(isEnabled: boolean): void {
    this.togglePower(isEnabled);
  }

  public hasSignalForModem(modem: ReceiverModemState): boolean {
    const visibleSignals = this.getVisibleSignals(modem);
    return visibleSignals.some((s) => s.feed !== '');
  }

  public isSignalDegraded(modem: ReceiverModemState): boolean {
    const visibleSignals = this.getVisibleSignals(modem);
    if (visibleSignals.length === 0) return false;

    // Check if any signal is degraded
    return visibleSignals.some((s) => s.isDegraded);
  }

  /**
   * Get SNR (C/N ratio) for a modem in dB
   * Returns null if no signal present
   */
  public getSnrForModem(modem: ReceiverModemState): number | null {
    if (!this.modemLive_(modem)) return null;

    const signalInfo = this.getSignalsInBandwidth(modem);
    if (!signalInfo.hasCarrier) return null;

    return signalInfo.cnRatio_dB;
  }

  /**
   * Get received signal power for a modem in dBm
   * Returns null if no signal present
   */
  public getPowerForModem(modem: ReceiverModemState): number | null {
    if (!this.modemLive_(modem)) return null;

    const info = this.getSignalsInBandwidth(modem);
    return info.hasCarrier ? (info.signalLevel_dBm ?? null) : null;
  }

  /**
   * Measure the carrier a modem is tuned to and run its lock tracker.
   *
   * Carrier detection is relaxed (any carrier that clears the receive noise in
   * the IF filter and overlaps the modem passband), so the IQ display can show
   * a carrier the modem cannot demodulate. Lock (phase 19.5) needs the labels
   * to match, the carrier to fit the passband, and the effective Es/N0 (noise
   * in the symbol-rate bandwidth, co-channel interference in the carrier's
   * band, the ADC's quantization and clipping noise) to clear the MODCOD's
   * threshold + 0.5 dB for the seeded acquisition time; it drops below
   * threshold - 0.5 dB.
   */
  public getSignalsInBandwidth(modem: ReceiverModemState = this.activeModem): IQSignalInfo {
    const reading = this.readModem_(modem);
    const carrier = reading?.carrier;
    if (!carrier) {
      return {
        hasCarrier: false,
        hasLock: false,
        actualModulation: null,
        configuredModulation: modem.modulation,
        cnRatio_dB: -Infinity,
        frequencyOffset_Hz: 0,
        modulationMismatch: false,
        fecMismatch: false,
        formatMismatch: false,
        lockState: 'unlocked',
      };
    }

    return {
      hasCarrier: true,
      hasLock: reading.lock === 'locked',
      actualModulation: carrier.modulation,
      configuredModulation: modem.modulation,
      cnRatio_dB: carrier.cnDb,
      frequencyOffset_Hz: carrier.offsetHz,
      modulationMismatch: carrier.isModulationWrong,
      fecMismatch: carrier.isFecWrong,
      formatMismatch: carrier.isModulationWrong || carrier.isFecWrong,
      adcDegradation: adcDegradationFrom(carrier.adc),
      effectiveCnRatio_dB: carrier.effectiveCnDb,
      noiseFloor_dBm: carrier.noiseDbm, // includes interference
      signalLevel_dBm: carrier.powerDbm,
      expectedBandwidth_Hz: modem.bandwidth * 1e6,
      usableBandwidth_Hz: carrier.bandwidthHz,
      isBandwidthClipped: carrier.isClipped,
      symbolRateMismatch: carrier.symbolRateError,
      filterDistortion_dB: carrier.filterDistortionDb,
      thermalNoiseFloor_dBm: carrier.thermalNoiseDbm,
      interferencePower_dBm: carrier.interferenceDbm,
      interferenceCount: carrier.interfererCount,
      targetSignalId: carrier.signalId,
      symbolRate_Hz: carrier.symbolRateHz,
      esN0_dB: carrier.esN0Db,
      effectiveEsN0_dB: carrier.effectiveEsN0Db,
      phaseNoisePenalty_dB: carrier.phaseNoisePenaltyDb,
      cn0_dBHz: carrier.cn0DbHz,
      modcod: reading.modcod,
      requiredEsN0_dB: reading.requiredEsN0Db,
      lockMargin_dB: reading.marginDb,
      lockState: reading.lock,
      isLowMargin: reading.isLowMargin,
    };
  }

  /** What reaches a modem now. No line without a front end. */
  private modemInput_(index: number): ReceiveModemInput {
    const line = this.hasCable_(index) ? this.rfFrontEnd_?.receiveLine() : openLine();

    return { hasSupply: this.hasSupply_(), line: line ?? null };
  }

  /** The klgs modem's reading, or null without a front end */
  private readModem_(modem: ReceiverModemState): DemodulatorReading | null {
    return this.receiveModem_(modem).read(this.modemInput_(this.state.modems.indexOf(modem)));
  }

  /** A carrier below this C/N in its own bandwidth is not a carrier to the modem (dB; the antenna's carriage floor too, 19.4) */
  static readonly CARRIER_DETECT_CN_DB = CARRIER_DETECT_CN_DB;

  /** Gain range of the demodulator tuner's IF AGC ahead of its ADC, dB */
  static readonly TUNER_IF_AGC_RANGE_DB = TUNER_AGC_RANGE_DB;

  /**
   * The modem's lock transition on its current tuning (Phase 31 D1), or null
   * when it has not had lock since it was last tuned or powered on. Reads the
   * history the lock tracker last wrote; call getSignalsInBandwidth(modem)
   * first to advance the tracker to now.
   */
  public getLockTransition(modem: ReceiverModemState): ModemLockTransition | null {
    const history = this.receiveModem_(modem).lockHistory(this.hasSupply_());

    return history ? { hadLock: true, lockLostAtMs: history.lostAtMs, lastSignalId: history.signalId } : null;
  }

  private handleInputChange(e: Event): void {
    const target = e.target as HTMLInputElement | HTMLSelectElement;
    const param = target.dataset.param;
    if (!param) return;

    const inputValue = target.value;

    // Parse based on parameter type
    switch (param) {
      case 'frequency':
        this.inputData.frequency = (Number.parseFloat(inputValue) as MHz) || (0 as MHz);
        break;
      case 'bandwidth':
        this.inputData.bandwidth = (Number.parseFloat(inputValue) as MHz) || (0 as MHz);
        break;
      case 'antenna_id':
        this.inputData.antenna_id = Number.parseInt(inputValue);
        break;
      case 'modulation':
        this.inputData.modulation = inputValue as ModulationType;
        break;
      case 'fec':
        this.inputData.fec = inputValue as FECType;
        break;
    }
  }

  public applyChanges(): void {
    const activeModem = this.activeModem;
    const modemIndex = this.state.modems.findIndex((m) => m.modemNumber === this.state.activeModem);

    if (!activeModem || modemIndex === -1) return;

    // Update the modem configuration, preserving the current power state
    // (isPowered is controlled by the power toggle, not the Apply button)
    this.state.modems[modemIndex] = {
      ...activeModem,
      ...this.inputData,
      isPowered: activeModem.isPowered,
    };

    this.emit(Events.RX_CONFIG_CHANGED, {
      uuid: this.uuid,
      modem: this.state.activeModem,
      config: this.state.modems[modemIndex],
    });

    this.syncDomWithState();
  }

  private getLedColor(): string {
    if (this.activeModem.isPowered === false) {
      return 'led-gray';
    }

    const visibleSignals = this.getVisibleSignals();
    if (visibleSignals.length === 0) {
      return 'led-green';
    }

    return visibleSignals[0].isDegraded ? 'led-amber' : 'led-green';
  }

  /**
   * The carrier the modem is decoding: the locked target of
   * `getSignalsInBandwidth` (one carrier, copied, so the shared signal object
   * is never mutated), or nothing. It reads degraded with less than 1 dB of
   * lock margin, or when the carrier sits more than 10 % of the modem
   * bandwidth off centre.
   */
  public getVisibleSignals(activeModemData = this.activeModem): IfSignal[] {
    if (!activeModemData || !this.rfFrontEnd_) return [];

    const info = this.getSignalsInBandwidth(activeModemData);
    if (!info.hasLock) return [];

    // The strongest copy, when more than one satellite relays the same uplink
    const copies = (this.rfFrontEnd_.agcModule.outputSignals ?? []).filter(
      (s) => s.signalId === info.targetSignalId && s.modulation === activeModemData.modulation && s.fec === activeModemData.fec
    );
    if (copies.length === 0) return [];
    const target = copies.reduce((a, b) => (b.power > a.power ? b : a));

    const isOffCentre = Math.abs(info.frequencyOffset_Hz) > activeModemData.bandwidth * 1e6 * 0.1;

    return [{ ...target, isDegraded: (info.isLowMargin ?? false) || isOffCentre }];
  }

  private getModemStatusClass(modem: ReceiverModemState): string {
    const signals = this.getVisibleSignals(modem);
    const denied = signals.find((signal) => signal.feed.includes('DENIED'));
    if (denied) return 'modem-denied';

    const degraded = signals.find((signal) => signal.feed.includes('DEGRADED'));
    if (degraded) return 'modem-degraded';

    if (signals.length > 0) return 'modem-found';

    return '';
  }

  syncDomWithState(): void {
    const visibleSignals = this.getVisibleSignals().map((s) => {
      // Return signal with degraded feed if applicable
      if (s.isDegraded && !s.isImage && s.feed) {
        return {
          ...s,
          feed: `degraded-${s.feed.replace(/^degraded-/, '')}`,
        };
      }
      return s;
    });
    const feedUrl = visibleSignals[0]?.feed || '';
    this.state.availableSignals = visibleSignals.map((s) => ({ id: s.signalId, feed: s.feed, isDegraded: s.isDegraded || false }));

    // Avoid unnecessary DOM updates by shallow comparing serialized state
    if (JSON.stringify(this.state) === JSON.stringify(this.lastRenderState)) {
      return; // No changes, skip update
    }
    // Save render snapshot
    this.lastRenderState = structuredClone(this.state);

    const parentDom = this.domCache['parent'];

    // Update status banner
    const ledColor = this.getLedColor();
    this.domCache['led'].className = `led ${ledColor}`;

    // Update modem buttons active & status classes
    const modemButtons = parentDom.querySelectorAll('.btn-modem');
    modemButtons.forEach((btn) => {
      const modemNum = Number((btn as HTMLElement).dataset.modem);
      const modem = this.state.modems.find((m) => m.modemNumber === modemNum);
      const isActive = modemNum === this.state.activeModem;
      const statusClass = modem ? this.getModemStatusClass(modem) : '';
      btn.className = `btn-modem ${isActive ? 'active' : ''} ${statusClass}`.trim();
    });

    // Sync active modem display and inputs
    const activeModem = this.activeModem;

    if (this.domCache['inputAntenna']) {
      const sel = this.domCache['inputAntenna'] as HTMLSelectElement;
      // Try to select the option matching antenna id
      for (const option of sel.options) {
        option.selected = Number(option.value) === (this.inputData.antenna_id ?? activeModem?.antenna_id);
      }
    }

    (this.domCache['inputFrequency'] as HTMLInputElement).value = String(this.inputData.frequency ?? activeModem?.frequency ?? '');
    (this.domCache['inputBandwidth'] as HTMLInputElement).value = String(this.inputData.bandwidth ?? activeModem?.bandwidth ?? '');
    (this.domCache['inputModulation'] as HTMLSelectElement).value = String(this.inputData.modulation ?? activeModem?.modulation ?? '');
    (this.domCache['inputFec'] as HTMLSelectElement).value = String(this.inputData.fec ?? activeModem?.fec ?? '');

    this.domCache['currentValueAntenna'].textContent = String(activeModem.antenna_id);
    this.domCache['currentValueFrequency'].textContent = `${activeModem.frequency} MHz`;
    this.domCache['currentValueBandwidth'].textContent = `${activeModem.bandwidth} MHz`;
    this.domCache['currentValueModulation'].textContent = String(activeModem.modulation);
    this.domCache['currentValueFec'].textContent = String(activeModem.fec);

    // Update power indicator light
    this.domCache['rxActivePowerLight'].className = `indicator-light ${activeModem.isPowered ? 'on' : 'off'}`;

    // Update monitor / video feed | KEEP AT BOTTOM
    const monitor = this.domCache['monitorScreen'];
    if (monitor) {
      if (!this.activeModem.isPowered) {
        // Remove no-signal-text
        monitor.innerHTML = `<span></span>`;
        monitor.className = 'monitor-screen no-power';
        return;
      }

      monitor.className = `monitor-screen ${feedUrl.length > 0 ? 'signal-found' : 'no-signal'}`;
      if (feedUrl.length > 0) {
        const media = this.mediaCache[feedUrl];
        if (media) {
          // Use cached media element
          monitor.innerHTML = '';
          monitor.appendChild(media);

          // If it is degraded, then add a css effect to make the image pixelated
          if (visibleSignals[0].isDegraded) {
            monitor.classList.add('glitch');
            monitor.innerHTML += `<div class="block-glitch"></div>`;
          }

          // Load previous play time if exists
          if (media instanceof HTMLVideoElement) {
            const savedTime = this.videoPlayTime[feedUrl] || 0;
            media.currentTime = savedTime;

            // play() returns undefined where media is not implemented (jsdom)
            media.play()?.catch(() => {
              // flickering signal will cause failures to play, ignore
            });
          }
        } else {
          // If not in cache, create new media element
          const signal = visibleSignals[0];
          if (signal.isImage && !signal.isExternal) {
            // internal image
            const img = document.createElement('img');
            img.className = 'image-feed';
            img.src = `/images/${feedUrl}`;
            img.alt = 'Image Feed';
            monitor.innerHTML = `<div class="signal-indicator"></div>`;
            monitor.querySelector('.signal-indicator')?.appendChild(img);
            this.mediaCache[feedUrl] = img;

            // If it is degraded, then add a css effect to make the image pixelated
            if (signal.isDegraded) {
              monitor.classList.add('glitch');
              monitor.innerHTML += `<div class="block-glitch"></div>`;
            }
          } else if (signal.isImage && signal.isExternal) {
            // external image
            const img = document.createElement('img');
            img.className = 'external-image-feed';
            img.src = feedUrl;
            img.alt = 'External Image Feed';
            monitor.innerHTML = `<div class="signal-indicator"></div>`;
            monitor.querySelector('.signal-indicator')?.appendChild(img);
            this.mediaCache[feedUrl] = img;

            // If it is degraded, then add a css effect to make the image pixelated
            if (signal.isDegraded) {
              monitor.classList.add('glitch');
              monitor.innerHTML += `<div class="block-glitch"></div>`;
            }
          } else if (signal.isExternal) {
            // external video
            const iframe = document.createElement('iframe');
            iframe.className = 'external-feed';
            iframe.src = feedUrl;
            iframe.title = 'External Feed';
            monitor.innerHTML = `<div class="signal-indicator"></div>`;
            monitor.querySelector('.signal-indicator')?.appendChild(iframe);
            this.mediaCache[feedUrl] = iframe;
          } else {
            // internal video
            const video = document.createElement('video');
            video.className = 'video-feed';
            video.src = `/videos/${feedUrl}`;
            video.autoplay = true;
            video.muted = true;
            video.loop = true;
            monitor.innerHTML = `<div class="signal-indicator"></div>`;
            monitor.querySelector('.signal-indicator')?.appendChild(video);
            this.mediaCache[feedUrl] = video;

            // Track video play time
            video.addEventListener('timeupdate', () => {
              this.videoPlayTime[feedUrl] = video.currentTime;
            });
          }
        }
      } else {
        monitor.innerHTML = `<span class="no-signal-text">NO SIGNAL</span>`;
      }
    }
  }
}
