import { AntennaCore } from '@app/equipment/antenna';
import { AlarmStatus, BaseEquipment } from '@app/equipment/base-equipment';
import { AGCModuleCore, AGCState } from '@app/equipment/rf-front-end/agc-module/agc-module-core';
import { BUCModuleCore, BUCState } from '@app/equipment/rf-front-end/buc-module/buc-module-core';
import { CouplerModule, CouplerState } from '@app/equipment/rf-front-end/coupler-module/coupler-module';
import { TapPoint } from '@app/equipment/rf-front-end/coupler-module/tap-points';
import { IfFilterBankModuleCore, IfFilterBankState } from '@app/equipment/rf-front-end/filter-module/filter-module-core';
import { GPSDOModuleCore } from '@app/equipment/rf-front-end/gpsdo-module/gpsdo-module-core';
import { defaultGpsdoState, GPSDOState } from '@app/equipment/rf-front-end/gpsdo-module/gpsdo-state';
import { HPAModuleCore, HPAState } from '@app/equipment/rf-front-end/hpa-module/hpa-module-core';
import { LNBModuleCore, LNBState } from '@app/equipment/rf-front-end/lnb-module/lnb-module-core';
import { NotchFilterModuleCore, NotchFilterState } from '@app/equipment/rf-front-end/notch-filter-module/notch-filter-module-core';
import { OMTModule, OMTState } from '@app/equipment/rf-front-end/omt-module/omt-module';
import { Transmitter } from '@app/equipment/transmitter/transmitter';
import { EventBus } from '@app/events/event-bus';
import { Events, HpaNoiseAmplificationData } from '@app/events/events';
import { plantPostLnaLossDb } from '@app/physical/plant-bridge';
import { clonePlainData } from '@app/simulation/clone-plain-data';
import { SignalPathManager } from '@app/simulation/signal-path-manager';
import { SimClock } from '@app/simulation/sim-clock';
import { Hertz, IfFrequency, RfFrequency } from '@app/types';

/**
 * Complete RF Front-End state
 */
export interface RFFrontEndState {
  uuid: string;
  teamId: number;
  serverId: number;

  omt: OMTState;
  buc: BUCState;
  hpa: HPAState;
  agc: AGCState;
  notchFilter: NotchFilterState;
  filter: IfFilterBankState;
  lnb: LNBState;
  coupler: CouplerState;
  gpsdo: GPSDOState;
  /** Cable/waveguide losses per segment, dB (Phase 19.6; every segment defaults to 0) */
  cables?: RfCableLosses;
}

/**
 * Interconnect losses between the front end's boxes, dB. Each is charged to
 * the carriers crossing that segment (receive noise is referred to the LNA
 * input, so a loss after the LNA does not change C/N).
 */
export interface RfCableLosses {
  /** TX modem → BUC (IF cable) */
  txIf?: number;
  /** BUC → HPA (RF cable) */
  bucToHpa?: number;
  /** HPA → OMT / feed (waveguide) */
  hpaToFeed?: number;
  /** LNB → IF filter (IF cable) */
  rxIf?: number;
}

/**
 * RFFrontEndCore - Abstract core business logic class
 * Contains signal routing, state management, alarm aggregation
 * No UI components, no HTML generation
 * Subclasses decide what type of modules to instantiate
 */
export abstract class RFFrontEndCore extends BaseEquipment {
  // State
  private readonly state_: RFFrontEndState;
  private lastRenderState: string = '';

  /** Flag to prevent repeated HPA noise amplification violation events */
  private hpaNoiseViolationEmitted_: boolean = false;

  // Module references (typed as Core for polymorphism)
  omtModule!: OMTModule;
  bucModule!: BUCModuleCore;
  hpaModule!: HPAModuleCore;
  agcModule!: AGCModuleCore;
  notchFilterModule!: NotchFilterModuleCore;
  filterModule!: IfFilterBankModuleCore;
  lnbModule!: LNBModuleCore;
  couplerModule!: CouplerModule;
  gpsdoModule!: GPSDOModuleCore;

  // Signal path manager for aggregated calculations
  signalPathManager!: SignalPathManager;

  // References to connected equipment
  antenna: AntennaCore | null = null;
  transmitters: Transmitter[] = [];
  /** Ground station this front end belongs to (set by GroundStation; GNSS threat scoping) */
  groundStationId: string | null = null;

  constructor(state?: Partial<RFFrontEndState>, teamId: number = 1, serverId: number = 1) {
    // Note: parentId is required for BaseEquipment but may not be used in core
    super(teamId);

    // Initialize state with default values from modules
    this.state_ = {
      uuid: this.uuid,
      teamId: this.teamId,
      serverId: serverId,

      // Module states managed by their respective classes
      omt: OMTModule.getDefaultState(),
      buc: BUCModuleCore.getDefaultState(),
      hpa: HPAModuleCore.getDefaultState(),
      agc: AGCModuleCore.getDefaultState(),
      notchFilter: NotchFilterModuleCore.getDefaultState(),
      filter: IfFilterBankModuleCore.getDefaultState(),
      lnb: LNBModuleCore.getDefaultState(),
      coupler: CouplerModule.getDefaultState(),
      gpsdo: defaultGpsdoState,
      // Each module gets its own deep copy of its authored state: modules write their state (the OMT stores its
      // drawn unit isolation), and writing into the scenario's config compounded on every rebuild (phase 51, #256)
      ...copyModuleStates_(state),
    };

    // Subclass creates appropriate module types
    this.createModules();

    // Instantiate signal path manager for aggregated calculations
    this.signalPathManager = new SignalPathManager(this);

    // Expose debug function on window for console access
    (window as any).debugSignalPath = this.debugSignalPath.bind(this);

    // Register event handlers
    EventBus.getInstance().on(Events.UPDATE, this.update.bind(this));
    EventBus.getInstance().on(Events.SYNC, this.syncDomWithState.bind(this));
  }

  /** Loss of one interconnect segment, dB (0 when not configured) */
  cableLossDb(segment: keyof RfCableLosses): number {
    const plantLossDb = segment === 'rxIf' ? plantPostLnaLossDb(this.groundStationId) : 0;

    return Math.max(0, this.state_.cables?.[segment] ?? 0) + plantLossDb;
  }

  get state(): RFFrontEndState {
    return {
      uuid: this.uuid,
      teamId: this.teamId,
      serverId: this.state_.serverId,

      // Module states managed by their respective classes
      omt: this.omtModule?.state ?? this.state_.omt,
      buc: this.bucModule?.state ?? this.state_.buc,
      hpa: this.hpaModule?.state ?? this.state_.hpa,
      agc: this.agcModule?.state ?? this.state_.agc,
      notchFilter: this.notchFilterModule?.state ?? this.state_.notchFilter,
      filter: this.filterModule?.state ?? this.state_.filter,
      lnb: this.lnbModule?.state ?? this.state_.lnb,
      coupler: this.couplerModule?.state ?? this.state_.coupler,
      gpsdo: this.gpsdoModule?.state ?? this.state_.gpsdo,
      cables: this.state_.cables,
    };
  }

  /**
   * Abstract method - subclasses decide module type
   * UI subclass will create standard modules, headless subclass will create headless modules
   */
  protected abstract createModules(): void;

  update(): void {
    // Update component states based on conditions
    this.updateComponentStates();

    // Update module states
    this.omtModule.update();
    this.bucModule.update();
    this.hpaModule.update();
    this.lnbModule.update();
    this.filterModule.update(); // After LNB
    this.notchFilterModule.update(); // After IF Filter
    this.agcModule.update(); // After Notch Filter (last in RX chain)
    this.couplerModule.update();
    this.gpsdoModule.update();

    this.updateSystemNoiseFigure_();

    // Check for safety violations (causes scenario failure)
    this.checkHpaNoiseAmplification_();

    // Check for alarms and faults
    this.checkForAlarms_();
  }

  /**
   * Check for HPA noise amplification violation.
   * If HPA is enabled but BUC is muted or off, the HPA amplifies noise,
   * causing potential equipment damage. This triggers scenario failure.
   */
  private checkHpaNoiseAmplification_(): void {
    // Skip if we've already emitted a violation
    if (this.hpaNoiseViolationEmitted_) return;

    const hpaEnabled = this.hpaModule.state.isHpaEnabled;
    const bucMuted = this.bucModule.state.isMuted;
    const bucOff = !this.bucModule.state.isPowered;

    // HPA enabled + BUC muted/off = noise amplification violation
    if (hpaEnabled && (bucMuted || bucOff)) {
      this.hpaNoiseViolationEmitted_ = true;

      const eventData: HpaNoiseAmplificationData = {
        groundStationId: this.state_.uuid,
        bucMuted,
        bucOff,
        detectedAt: SimClock.nowMs(),
      };

      EventBus.getInstance().emit(Events.HPA_NOISE_AMPLIFICATION, eventData);
    }
  }

  /**
   * RF Frontend Modules need a reference to connected Antennas to simulate
   * signal paths. Use this to wire the antenna after it is created.
   */
  connectAntenna(antenna: AntennaCore): void {
    this.antenna = antenna;
  }

  /**
   * RF Frontend Modules need a reference to connected Transmitters to simulate
   * loopback mode. Use this to wire the transmitters after they are created.
   */
  connectTransmitter(transmitter: Transmitter): void {
    this.transmitters.push(transmitter);
  }

  sync(data: Partial<RFFrontEndState>): void {
    // Deep merge state
    if (data.omt) {
      this.state.omt = { ...this.state.omt, ...data.omt };
      this.omtModule.sync(data.omt);
    }
    if (data.buc) {
      this.state.buc = { ...this.state.buc, ...data.buc };
      this.bucModule.sync(data.buc);
    }
    if (data.hpa) {
      this.state.hpa = { ...this.state.hpa, ...data.hpa };
      this.hpaModule.sync(data.hpa);
    }
    if (data.agc) {
      this.state.agc = { ...this.state.agc, ...data.agc };
      this.agcModule.sync(data.agc);
    }
    if (data.notchFilter) {
      this.state.notchFilter = { ...this.state.notchFilter, ...data.notchFilter };
      this.notchFilterModule.sync(data.notchFilter);
    }
    if (data.filter) {
      this.state.filter = { ...this.state.filter, ...data.filter };
      this.filterModule.sync(data.filter);
    }
    if (data.lnb) {
      this.state.lnb = { ...this.state.lnb, ...data.lnb };
      this.lnbModule.sync(data.lnb);
    }
    if (data.coupler) {
      this.state.coupler = { ...this.state.coupler, ...data.coupler };
      this.couplerModule.sync(data.coupler);
    }
    if (data.gpsdo) {
      this.state.gpsdo = { ...this.state.gpsdo, ...data.gpsdo };
      this.gpsdoModule.sync(data.gpsdo);
    }

    this.syncDomWithState();
  }

  /**
   * Get external noise floor at the spectrum analyzer input.
   * This method delegates to SignalPathManager for centralized calculation.
   */
  get externalNoise() {
    return this.signalPathManager.getExternalNoise();
  }

  getCouplerOutputA(): { frequency: RfFrequency | IfFrequency; power: number } {
    return this.couplerModule.getCouplerOutputA();
  }

  getCouplerOutputB(): { frequency: RfFrequency | IfFrequency; power: number } {
    return this.couplerModule.getCouplerOutputB();
  }

  /**
   * @deprecated Use getCouplerOutputA() or getCouplerOutputB() instead
   */
  getCouplerOutput(): { frequency: RfFrequency | IfFrequency; power: number } {
    // Backwards compatibility - returns tap point A output
    return this.getCouplerOutputA();
  }

  getNoiseFloor(_tapPoint: TapPoint): { isInternalNoiseGreater: boolean; noiseFloor: number } {
    switch (_tapPoint) {
      case TapPoint.TX_IF:
      case TapPoint.RX_IF:
      default:
        return this.getNoiseFloorIfRx_();
    }
  }

  /**
   * Protected/Private Methods
   */

  private updateComponentStates(): void {
    // HPA can only be enabled if BUC is powered
    if (this.state.hpa.isPowered && !this.state.buc.isPowered) {
      this.state.hpa.isPowered = false;
    }

    // HPA output, gain, IMD and temperature are owned by HPAModuleCore
    // (Phase 19.6: a dBm/10 "output" and a mW thermal model used to be
    // computed here and overwritten every frame)

    // LNB noise temperature is calculated in LNBModuleCore.updateNoiseTemperature_()
    // with proper Friis formula, gain dependency, and smoothing - don't override here

    // BUC output power is owned by BUCModuleCore.update(), which derives it
    // from the actual RF output signals - don't override here
  }

  /**
   * Get status alarms for status bar display
   * Collects alarms from all modules and returns as AlarmStatus array
   */
  public getStatusAlarms(rfcase: number): AlarmStatus[] {
    const alarms: AlarmStatus[] = [];

    // Collect alarm messages from all modules
    let moduleAlarms: string[] = [];

    if (rfcase === 1) {
      moduleAlarms = [...this.omtModule.getAlarms(), ...this.bucModule.getAlarms(), ...this.hpaModule.getAlarms()];
    } else if (rfcase === 2) {
      // A powered-off LNB is a station alarm (no receive path), so the ticker
      // never reads SYSTEM STABLE with it off (nats-r4-s16-F1). Raised here,
      // not by the LNB module, whose own card LED goes grey when off (phase 29 D4)
      if (!this.lnbModule.state.isPowered) {
        moduleAlarms.push('LNB powered off - no receive path');
      }
      moduleAlarms.push(
        ...this.agcModule.getAlarms(),
        ...this.notchFilterModule.getAlarms(),
        ...this.filterModule.getAlarms(),
        ...this.lnbModule.getAlarms(),
        ...this.gpsdoModule.getAlarms()
      );
    }

    // Convert module alarm strings to AlarmStatus objects, one classifier for
    // the ticker, the Dashboard and the module cards (Phase 32 D14)
    for (const alarm of moduleAlarms) {
      alarms.push({ severity: classifyRfAlarmSeverity(alarm), message: alarm });
    }

    // If no alarms, system is normal (success state will be handled by base class default)
    return alarms;
  }

  protected abstract checkForAlarms_(): void;

  syncDomWithState(): void {
    // Prevent unnecessary re-renders
    if (JSON.stringify(this.state) === this.lastRenderState) {
      return;
    }

    this.lastRenderState = JSON.stringify(this.state);
  }

  private updateSystemNoiseFigure_(): number {
    // Friis formula for cascaded noise figure
    // F_total = F1 + (F2-1)/G1 + (F3-1)/(G1*G2) + ...\n    // For RX: Filter → LNB
    const filterNfLinear = 10 ** (this.state.filter.insertionLoss / 10);
    const lnbNfLinear = 10 ** (this.state.lnb.lnaNoiseFigure / 10);
    // const lnbGainLinear = Math.pow(10, (this.state.lnb.gain / 10));

    const totalNfLinear = filterNfLinear + (lnbNfLinear - 1) / filterNfLinear;
    return 10 * Math.log10(totalNfLinear);
  }

  /**
   * Get noise floor for RX IF tap point.
   * This method delegates to SignalPathManager for centralized calculation.
   */
  private getNoiseFloorIfRx_() {
    return this.signalPathManager.getNoiseFloorIfRx();
  }

  /**
   * Debug signal path - prints frequency, power, and noise at each stage
   * Call from browser console: window.debugSignalPath()
   */
  public debugSignalPath(): void {
    console.log('%c=== Signal Path Debug ===', 'font-weight: bold; font-size: 14px;');

    const antennaSignals = this.antenna?.state.rxSignalsIn ?? [];
    const omtSignals = this.omtModule.rxSignalsOut;
    const postLnaSignals = this.lnbModule.postLNASignals;
    const ifSignals = this.lnbModule.ifSignals;
    const postFilterSignals = this.filterModule.outputSignals;
    const postNotchSignals = this.notchFilterModule.outputSignals;
    const postAgcSignals = this.agcModule.outputSignals;

    if (antennaSignals.length === 0) {
      console.warn('No signals at antenna input');
      return;
    }

    // Noise floor values
    const bandwidth = (this.filterModule.state.bandwidth * 1e6) as Hertz;
    const lnbNoiseFloor = this.lnbModule.getNoiseFloor(bandwidth);
    const filterNoiseFloor = this.filterModule.state.noiseFloor;
    const totalGain = this.signalPathManager.getTotalRxGain();

    // Helper functions
    const formatFreq = (f: number) => (f / 1e6).toFixed(2) + ' MHz';
    const formatPower = (p: number | undefined) => (p !== undefined ? p.toFixed(2) + ' dBm' : 'N/A');

    // Process each signal
    antennaSignals.forEach((sig, i) => {
      console.group(`Signal ${i + 1}: ${formatFreq(sig.frequency)} @ ${formatPower(sig.power)}`);

      console.table([
        {
          Stage: 'Antenna In',
          Frequency: formatFreq(sig.frequency),
          Power: formatPower(sig.power),
          NoiseFloor: 'N/A (external)',
        },
        {
          Stage: 'OMT Out',
          Frequency: formatFreq(omtSignals[i]?.frequency),
          Power: formatPower(omtSignals[i]?.power),
          NoiseFloor: 'N/A',
        },
        {
          Stage: 'Post-LNA (RF)',
          Frequency: formatFreq(postLnaSignals[i]?.frequency),
          Power: formatPower(postLnaSignals[i]?.power),
          NoiseFloor: lnbNoiseFloor.toFixed(2) + ' dBm',
        },
        {
          Stage: 'LNB Out (IF)',
          Frequency: formatFreq(ifSignals[i]?.frequency),
          Power: formatPower(ifSignals[i]?.power),
          NoiseFloor: lnbNoiseFloor.toFixed(2) + ' dBm',
        },
        {
          Stage: 'IF Filter Out',
          Frequency: formatFreq(postFilterSignals[i]?.frequency),
          Power: formatPower(postFilterSignals[i]?.power),
          NoiseFloor: filterNoiseFloor.toFixed(2) + ' dBm',
        },
        {
          Stage: 'Notch Filter Out',
          Frequency: formatFreq(postNotchSignals[i]?.frequency),
          Power: formatPower(postNotchSignals[i]?.power),
          NoiseFloor: filterNoiseFloor.toFixed(2) + ' dBm',
        },
        {
          Stage: 'AGC Out',
          Frequency: formatFreq(postAgcSignals[i]?.frequency),
          Power: formatPower(postAgcSignals[i]?.power),
          NoiseFloor: (filterNoiseFloor + this.agcModule.state.currentGain).toFixed(2) + ' dBm',
        },
      ]);

      console.groupEnd();
    });

    // Module states summary
    console.group('Module States');
    console.log('LNB Gain:', this.lnbModule.state.gain, 'dB');
    console.log('LNB LO Freq:', this.lnbModule.state.loFrequency, 'MHz');
    console.log('IF Filter BW:', this.filterModule.state.bandwidth, 'MHz');
    console.log('IF Filter Loss:', this.filterModule.state.insertionLoss, 'dB');
    console.log('AGC Gain:', this.agcModule.state.currentGain.toFixed(2), 'dB');
    console.log('AGC Bypassed:', this.agcModule.state.isBypassed);
    console.log('Total RX Gain:', totalGain.toFixed(2), 'dB');
    console.groupEnd();
  }
}

/**
 * Severity of an RF front-end module alarm string, the one rule the ticker,
 * the Dashboard and the BUC / HPA / LNB card LEDs share (Phase 32 D14,
 * nats-r7-s13-F1): a reference acquisition is info (a transient, phase 27),
 * over-temperature, high current and not-operational are errors, everything
 * else ("BUC cooling fault", "HPA overdrive") is a warning.
 */
export function classifyRfAlarmSeverity(message: string): AlarmStatus['severity'] {
  const lower = message.toLowerCase();
  if (lower.includes('over-temperature') || lower.includes('high current') || lower.includes('not operational')) {
    return 'error';
  }
  if (lower.includes('acquiring')) {
    return 'info';
  }
  return 'warning';
}

/**
 * Deep-copy each module's authored state (arrays and plain objects at any depth) so neither the scenario config
 * nor another station built from it shares a mutable container with this front end. Class instances and
 * functions are kept by reference; authored configs are plain data.
 */
function copyModuleStates_<T extends object>(state: T | undefined): Partial<T> {
  return state ? clonePlainData(state as Partial<T>) : {};
}
