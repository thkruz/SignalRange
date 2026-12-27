import { AntennaCore } from '@app/equipment/antenna';
import { AlarmStatus, BaseEquipment } from '@app/equipment/base-equipment';
import { AGCModuleCore, AGCState } from '@app/equipment/rf-front-end/agc-module/agc-module-core';
import { BUCModuleCore, BUCState } from '@app/equipment/rf-front-end/buc-module/buc-module-core';
import { CouplerModule, CouplerState } from '@app/equipment/rf-front-end/coupler-module/coupler-module';
import { TapPoint } from '@app/equipment/rf-front-end/coupler-module/tap-points';
import { IfFilterBankModuleCore, IfFilterBankState } from '@app/equipment/rf-front-end/filter-module/filter-module-core';
import { GPSDOModuleCore } from '@app/equipment/rf-front-end/gpsdo-module/gpsdo-module-core';
import { defaultGpsdoState, GPSDOState } from '@app/equipment/rf-front-end/gpsdo-module/gpsdo-state';
import { ReferenceDisturbances } from '@app/equipment/rf-front-end/gpsdo-module/reference-disturbance';
import { HPAModuleCore, HPAState } from '@app/equipment/rf-front-end/hpa-module/hpa-module-core';
import { type OldHpaProtection, type OldHpaWarmup, withOldHpaSave } from '@app/equipment/rf-front-end/hpa-module/hpa-old-save';
import { LNBModuleCore, LNBState } from '@app/equipment/rf-front-end/lnb-module/lnb-module-core';
import { NotchFilterModuleCore, NotchFilterState } from '@app/equipment/rf-front-end/notch-filter-module/notch-filter-module-core';
import { OMTModule, OMTState } from '@app/equipment/rf-front-end/omt-module/omt-module';
import { Transmitter } from '@app/equipment/transmitter/transmitter';
import { EventBus } from '@app/events/event-bus';
import { Events, HpaNoiseAmplificationData } from '@app/events/events';
import { plantPostLnaLossDb, plantPowers, plantPreLnaLossDb } from '@app/physical/plant-bridge';
import { clonePlainData } from '@app/simulation/clone-plain-data';
import { Rng } from '@app/simulation/rng';
import { SignalPathManager } from '@app/simulation/signal-path-manager';
import { SimClock } from '@app/simulation/sim-clock';
import { isCableLost, isWithoutPower } from '@app/site3d/faults/fault-state';
import { Hertz, IfFrequency, IfSignal, RfFrequency } from '@app/types';
import {
  type AgcMemory,
  type AnalyzerLine,
  type BucMemory,
  type EquipmentContext,
  Gpsdo,
  type GpsdoMemory,
  type HpaMemory,
  type HpaOptions,
  type LnbMemory,
  type OmtMemory,
  type ReceiveIfSegment,
  type ReceiveLine,
  type RfCableLosses,
  type RfCarrier,
  RfFrontEnd,
  type RfFrontEndEvent,
  type RfFrontEndInput,
  type RfFrontEndRestore,
  type RfFrontEndSnapshot,
} from '@klgs/equipment';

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
  /** The HPA takes commands at the rack only. Absent = Remote. Held here because klgs has no control place on its HPA. */
  isHpaLocal?: boolean;
  /** Most drive the HPA input takes without an alarm, dBm composite. Absent = no input alarm. */
  hpaInputLimitDbm?: number;
  /** Continuous output the HPA maker guarantees at the flange, dBm. For reference: neither saturation nor a limit. */
  hpaRatedOutputDbm?: number;
  /** Upper stop of HPA level control, dBm composite at the flange. Absent = no limit. */
  hpaOutputLimitDbm?: number;
  /** Forward power that switches the HPA output off and latches, dBm composite at the flange. Absent = no trip. */
  hpaTripDbm?: number;
  /** Only in old saves. The amplifier keeps its trip in its own memory now. */
  hpaProtection?: OldHpaProtection;
  /** HPA heater warm-up from cold, seconds. Absent = the HPA is ready as soon as it has power. */
  hpaWarmupS?: number;
  /** Device memory, present in saves only (see `saveState`) */
  deviceMemory?: RfFrontEndMemory;
}

export type { RfCableLosses } from '@klgs/equipment';

/**
 * What the devices remember between steps besides their state: pending locks,
 * timers, drift. Only in saves; a save without it restarts them.
 */
export interface RfFrontEndMemory {
  /** Run time of the save, ms. The pending times inside count from the same clock. */
  runMs: number;
  omt: OmtMemory;
  buc: BucMemory;
  hpa: HpaMemory;
  lnb: LnbMemory;
  agc: AgcMemory;
  gpsdo: GpsdoMemory;
  /** Only in old saves. It is in `hpa` now. */
  hpaWarmup?: OldHpaWarmup;
}

/** The modules that keep a memory */
const MEMORY_KEYS = ['omt', 'buc', 'hpa', 'lnb', 'agc', 'gpsdo'] as const;
const MODULE_KEYS = [...MEMORY_KEYS, 'filter', 'notchFilter', 'coupler'] as const;

/** The receive IF cables that a room fault can take away */
const IF_SEGMENTS: readonly ReceiveIfSegment[] = ['lnbToFilter', 'filterToAgc', 'analyzerA', 'analyzerB'];

/** Developer mode shortens the GPSDO warm-up. Outside it the unit's own duration applies, whatever a save holds. */
const DEVELOPER_WARMUP_S = 20;

function applyWarmupDuration({ gpsdo }: RfFrontEnd): void {
  // Read without building a SimulationManager: no manager yet means no developer mode
  if (window.signalRange?.simulationManager?.isDeveloperMode) gpsdo.state.warmupDurationS = DEVELOPER_WARMUP_S;
  else delete gpsdo.state.warmupDurationS;
}

/** Device memory with the amplifier part of an old save where the amplifier looks for it */
function withHpaMemory(memory: Partial<RfFrontEndMemory> | undefined, protection: OldHpaProtection | undefined): Partial<RfFrontEndMemory> | undefined {
  const hpa = withOldHpaSave(memory?.hpa, { protection, warmup: memory?.hpaWarmup }, memory?.runMs ?? null);

  return hpa ? { ...memory, hpa } : memory;
}

/**
 * RFFrontEndCore - Abstract core business logic class
 * Owns one klgs RF front end, which does the physics, and connects it to the
 * antenna, transmitters, satellites and plant. Contains alarm aggregation.
 * No UI components, no HTML generation
 * Subclasses decide what type of modules to instantiate
 */
export abstract class RFFrontEndCore extends BaseEquipment {
  // State
  private readonly state_: RFFrontEndState;
  private lastRenderState: string = '';

  /** Flag to prevent repeated HPA noise amplification violation events */
  private hpaNoiseViolationEmitted_: boolean = false;

  /** The simulated equipment. A restore replaces it, so read it each time. */
  device: RfFrontEnd;
  /** Added to the simulation's run time so times in a restored save stay in step, ms */
  private clockOffsetMs_ = 0;
  private readonly context_: EquipmentContext = {
    clock: { runMs: () => SimClock.runMs() + this.clockOffsetMs_, nowMs: () => SimClock.nowMs() },
    // Streams are looked up at each draw: a new session replaces them
    random: (name) => ({
      next: () => Rng.stream(name).next(),
      uniform: (min, max) => Rng.stream(name).uniform(min, max),
      gaussian: () => Rng.stream(name).gaussian(),
    }),
  };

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
  /** The A or B of its units in the station's rooms */
  roomTag?: string;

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

    const { deviceMemory } = this.state_;
    this.continueClock_(deviceMemory);
    this.device = this.buildDevice_(this.state_, withHpaMemory(deviceMemory, this.state_.hpaProtection));

    // Subclass creates appropriate module types
    this.createModules();

    // Instantiate signal path manager for aggregated calculations
    this.signalPathManager = new SignalPathManager(this);

    // Expose debug function on window for console access
    if (__DEV_HOOKS__) (window as any).debugSignalPath = this.printSignalPath_.bind(this);

    // Register event handlers
    this.followClock_();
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

      ...this.device.states,
      cables: this.state_.cables,
      isHpaLocal: this.isHpaLocal,
    };
  }

  get hpaInputLimitDbm(): number | null {
    return this.state_.hpaInputLimitDbm ?? null;
  }

  get hpaRatedOutputDbm(): number | null {
    return this.state_.hpaRatedOutputDbm ?? null;
  }

  get hpaOutputLimitDbm(): number | null {
    return this.state_.hpaOutputLimitDbm ?? null;
  }

  get hpaTripDbm(): number | null {
    return this.state_.hpaTripDbm ?? null;
  }

  /** Warm-up of the HPA from cold, seconds. Null = it has none. */
  get hpaWarmupS(): number | null {
    return this.state_.hpaWarmupS || null;
  }

  /** True while the HPA is in Local: the rack has control and console commands are refused */
  get isHpaLocal(): boolean {
    return this.state_.isHpaLocal === true;
  }

  set isHpaLocal(isLocal: boolean) {
    this.state_.isHpaLocal = isLocal;
  }

  /** The state plus device memory, for saves and checkpoints */
  get saveState(): RFFrontEndState {
    const { omt, buc, hpa, lnb, agc, gpsdo } = this.device;
    return {
      ...this.state,
      deviceMemory: {
        runMs: this.context_.clock.runMs(),
        omt: omt.snapshot().memory,
        buc: buc.snapshot().memory,
        hpa: hpa.snapshot().memory,
        lnb: lnb.snapshot().memory,
        agc: agc.snapshot().memory,
        gpsdo: gpsdo.snapshot().memory,
      },
    };
  }

  /**
   * Abstract method - subclasses decide module type
   * UI subclass will create standard modules, headless subclass will create headless modules
   */
  protected abstract createModules(): void;

  /** Steps the front end on its own. In a ground station the chain steps the device between `beforeStep` and `afterStep`. */
  update(): void {
    this.beforeStep();
    for (const event of this.device.update(this.deviceInput())) this.onDeviceEvent(event);
    this.afterStep();
  }

  /** Brings the device up to date with what this simulation sets on it */
  beforeStep(): void {
    this.device.cables = this.state_.cables ?? {};
    applyWarmupDuration(this.device);
  }

  /** Lets the modules, the violation check and the alarms react to the step */
  afterStep(): void {
    for (const module of [
      this.omtModule,
      this.bucModule,
      this.hpaModule,
      this.lnbModule,
      this.filterModule,
      this.notchFilterModule,
      this.agcModule,
      this.couplerModule,
      this.gpsdoModule,
    ]) {
      module.afterStep();
    }

    // Check for safety violations (causes scenario failure)
    this.checkHpaNoiseAmplification_();

    // Check for alarms and faults
    this.checkForAlarms_();
  }

  /** What the rest of the station gives the front end this step */
  deviceInput(): RfFrontEndInput {
    const { antenna, groundStationId, roomTag } = this;
    return {
      antenna: antenna && {
        isPowered: antenna.state.isPowered,
        rxCarriers: antenna.state.rxSignalsIn as RfCarrier[],
        noiseAtLnaK: antenna.systemNoise().antennaAtLnaK,
        fallbackReceiverNoiseFigureDb: antenna.config?.lnaNF_dB ?? 1.0,
        polarizationDeg: antenna.state.polarization ?? null,
        isLoopback: antenna.state.isLoopback,
        isRepositioning: antenna.isRepositioning,
        isLinearFeed: (antenna.config?.polType ?? 'linear') === 'linear',
        xpdDb: antenna.config?.xpd_dB,
      },
      transmit: { carriers: this.modemCarriers(false), loopbackCarriers: this.modemCarriers(true) },
      gnss: {
        isSignalAvailable: !this.device.gpsdo.isGnssOutage && !isCableLost(groundStationId, `gpsdo.${this.roomTag}:Antenna input`),
        disturbance: ReferenceDisturbances.forStation(groundStationId),
      },
      plant: {
        isLnbSupplyPowered: plantPowers('lnb') && !isWithoutPower(groundStationId, 'lnb'),
        preLnaLossDb: plantPreLnaLossDb(groundStationId),
        postLnaLossDb: plantPostLnaLossDb(groundStationId),
        ...(isWithoutPower(groundStationId, 'agc') && { isAgcSupplyPowered: false }),
        ...(isWithoutPower(groundStationId, `rack-buc.${roomTag}`) && { isBucSupplyPowered: false }),
        ...(isWithoutPower(groundStationId, `hpa.${roomTag}`) && { isHpaSupplyPowered: false }),
        ...(isWithoutPower(groundStationId, `gpsdo.${roomTag}`) && { isGpsdoSupplyPowered: false }),
      },
      ...this.lostCables_(),
    };
  }

  /** The cables of the front end that a fault took away. Nothing in a whole station. */
  private lostCables_(): Pick<RfFrontEndInput, 'references' | 'openIfSegments'> {
    const { groundStationId } = this;
    const references = {
      ...(isCableLost(groundStationId, 'buc:10 MHz') && { buc: false }),
      ...(isCableLost(groundStationId, 'lnb:10 MHz') && { lnb: false }),
    };
    const openIfSegments = IF_SEGMENTS.filter((segment) => isCableLost(groundStationId, segment));

    return {
      ...(Object.keys(references).length > 0 && { references }),
      ...(openIfSegments.length > 0 && { openIfSegments }),
    };
  }

  /** What a spectrum analyzer on the two coupled ports sees */
  tapLines(): { a: AnalyzerLine; b: AnalyzerLine } {
    return this.device.tapLines();
  }

  /** What the receive modems on the IF output get */
  receiveLine(): ReceiveLine {
    return this.device.receiveLine();
  }

  /** IF of the modems on air: those feeding the BUC, or those looped back to the receive IF */
  modemCarriers(isLoopback: boolean): IfSignal[] {
    if (!plantPowers('modem')) return [];

    return this.transmitters.flatMap((tx) =>
      tx.state.modems
        .filter((modem) => modem.isTransmitting && !modem.isFaulted && !!modem.isLoopback === isLoopback && !tx.isModemInIntermittentDropout(modem))
        // A modem that starts again after a power loss is keyed already, and sends nothing yet
        .filter((modem) => !modem.isBooting && (isLoopback || !isCableLost(tx.roomStation, `tx-modem.${modem.modem_number}:Transmit IF out (J7)`)))
        .map((modem) => modem.ifSignal)
    );
  }

  /**
   * Builds the klgs equipment from module states. Devices without a memory start from what their state implies.
   */
  private buildDevice_(states: Pick<RFFrontEndState, (typeof MODULE_KEYS)[number]>, memory?: Partial<RfFrontEndMemory>): RfFrontEnd {
    // Missing memory is what the devices' own constructors accept; the snapshot type only covers complete saves
    const device = new RfFrontEnd(this.context_, { ...this.deviceSave_(states, memory), links: null } as unknown as RfFrontEndSnapshot, {
      hpa: this.hpaOptions_(),
    });
    this.afterDeviceLoad_(device);

    return device;
  }

  /** Something the front end reported in the last step */
  onDeviceEvent(event: RfFrontEndEvent): void {
    this.hpaModule?.handleDeviceEvent(event);
  }

  /** What the station fits to its amplifier. A setting it does not have leaves that part out. */
  private hpaOptions_(): HpaOptions {
    const { hpaInputLimitDbm, hpaOutputLimitDbm, hpaTripDbm, hpaWarmupS } = this;

    return {
      limitDbm: hpaOutputLimitDbm ?? undefined,
      tripDbm: hpaTripDbm ?? undefined,
      inputLimitDbm: hpaInputLimitDbm ?? undefined,
      warmup: hpaWarmupS === null ? undefined : { coldMs: hpaWarmupS * 1000 },
    };
  }

  /** Module states and memories in the form the klgs front end takes */
  private deviceSave_(states: Pick<RFFrontEndState, (typeof MODULE_KEYS)[number]>, memory?: Partial<RfFrontEndMemory>): RfFrontEndRestore {
    const saved = Object.fromEntries(MODULE_KEYS.map((key) => [key, { state: states[key], memory: (memory as Record<string, unknown> | undefined)?.[key] }]));

    return { ...saved, cables: this.state_.cables ?? {} } as unknown as RfFrontEndRestore;
  }

  private afterDeviceLoad_(device: RfFrontEnd): void {
    // Loss and noise floor follow the selected bandwidth
    device.filter.setBandwidthIndex(device.filter.state.bandwidthIndex);
    applyWarmupDuration(device);
  }

  /**
   * An HPA amplifying noise (enabled with the BUC muted or off) can damage the
   * equipment, which fails the scenario. Reported once per session.
   */
  private checkHpaNoiseAmplification_(): void {
    if (this.hpaNoiseViolationEmitted_) return;

    const noise = this.device.hpa.conditions().find((condition) => condition.code === 'hpa.amplifying-noise');
    if (!noise) return;

    this.hpaNoiseViolationEmitted_ = true;
    const eventData: HpaNoiseAmplificationData = {
      groundStationId: this.state_.uuid,
      bucMuted: noise.isBucMuted,
      bucOff: noise.isBucOff,
      detectedAt: SimClock.nowMs(),
    };
    EventBus.getInstance().emit(Events.HPA_NOISE_AMPLIFICATION, eventData);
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

  /** Restores a save, or applies the module states given. */
  sync(data: Partial<RFFrontEndState>): void {
    const given = MODULE_KEYS.filter((key) => data[key]);
    if (given.length > 0) this.restoreDevice_(clonePlainData(data));
    // Only a whole save has a uuid. One from before this field was taken with the HPA in Remote.
    if (data.isHpaLocal !== undefined || data.uuid !== undefined) this.isHpaLocal = data.isHpaLocal === true;

    const modules = {
      omt: this.omtModule,
      buc: this.bucModule,
      hpa: this.hpaModule,
      agc: this.agcModule,
      notchFilter: this.notchFilterModule,
      filter: this.filterModule,
      lnb: this.lnbModule,
      coupler: this.couplerModule,
      gpsdo: this.gpsdoModule,
    };
    // The device already holds the values; this brings each module's controls into step
    for (const key of given) (modules[key].sync as (state: object) => void).call(modules[key], data[key] as object);

    // The GPSDO module has just written the saved warm-up duration back: this session's mode decides it
    applyWarmupDuration(this.device);
    this.syncDomWithState();
  }

  private restoreDevice_(data: Partial<RFFrontEndState>): void {
    const current = this.device.states;
    const states = Object.fromEntries(MODULE_KEYS.map((key) => [key, { ...current[key], ...data[key] }])) as unknown as RFFrontEndState;

    let memory: Partial<RfFrontEndMemory> | undefined = data.deviceMemory;
    if (memory?.runMs !== undefined) {
      this.continueClock_(memory);
    } else {
      const { deviceMemory } = this.saveState;
      memory = { ...deviceMemory };
      if (data.uuid !== undefined) {
        // A whole save from before device memory: the amplifier's trip and warm-up start from its settings
        const { trip: _trip, limiter: _limiter, warmup: _warmup, ...hpa } = this.device.hpa.snapshot().memory as HpaMemory;
        memory.hpa = hpa;
      }
      if (data.gpsdo) {
        // The GPSDO's timers belong to its old state: start those the new state calls for
        const { isGnssOutage } = this.device.gpsdo;
        memory.gpsdo = { ...new Gpsdo(this.context_, states.gpsdo).snapshot().memory, isGnssOutage };
      }
    }

    // Every load goes back into the running devices, which keep what is on their lines until the next step
    this.device.restore(this.deviceSave_(states, withHpaMemory(memory, data.hpaProtection)));
    this.afterDeviceLoad_(this.device);
  }

  /** Times in a save count from its own run clock, so that clock goes on */
  private continueClock_(memory: Partial<RfFrontEndMemory> | undefined): void {
    if (memory?.runMs !== undefined) this.clockOffsetMs_ = memory.runMs - SimClock.runMs();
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

  /**
   * Get noise floor for RX IF tap point.
   * This method delegates to SignalPathManager for centralized calculation.
   */
  private getNoiseFloorIfRx_() {
    return this.signalPathManager.getNoiseFloorIfRx();
  }

  /**
   * Debug signal path - prints frequency, power, and noise at each stage
   * Call from the browser console of a development build: window.debugSignalPath()
   */
  private printSignalPath_(): void {
    if (!__DEV_HOOKS__) return;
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
 * over-temperature, a high power trip, high current and not-operational are errors, everything
 * else ("BUC cooling fault", "HPA overdrive") is a warning.
 */
export function classifyRfAlarmSeverity(message: string): AlarmStatus['severity'] {
  const lower = message.toLowerCase();
  if (lower.includes('over-temperature') || lower.includes('high power trip') || lower.includes('high current') || lower.includes('not operational')) {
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
