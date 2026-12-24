import { generateUuid } from '@app/engine/utils/uuid';
import { AntennaCore } from '@app/equipment/antenna';
import { createAntenna } from '@app/equipment/antenna/antenna-factory';
import { RealTimeSpectrumAnalyzer } from '@app/equipment/real-time-spectrum-analyzer/real-time-spectrum-analyzer';
import { Receiver } from '@app/equipment/receiver/receiver';
import { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '@app/equipment/rf-front-end/rf-front-end-factory';
import { Transmitter } from '@app/equipment/transmitter/transmitter';
import { EventBus } from '@app/events/event-bus';
import { EventMap, Events } from '@app/events/events';
import { Logger } from '@app/logging/logger';
import { plantPowers } from '@app/physical/plant-bridge';
import { SimulationManager } from '@app/simulation/simulation-manager';
import { createSiteEnvironment, restoreFades, saveFades } from '@app/simulation/site-environment';
import { stepFaults } from '@app/site3d/faults/fault-state';
import { type ModulatorEvent, type ReceiveModemEvent, RfChain } from '@klgs/equipment';
import type { PathEnvironment, PathFadingSaved } from '@klgs/rf-environment';
import type { GroundStationConfig, GroundStationEquipmentState, GroundStationState } from './ground-station-state';

/**
 * GroundStation - Manages a complete ground station with all equipment
 *
 * Encapsulates antennas, RF front-ends, spectrum analyzers, transmitters, and receivers
 * Handles equipment lifecycle, wiring, and state aggregation
 */
export class GroundStation {
  readonly uuid: string;
  state: GroundStationState;

  // Equipment collections (same pattern as Equipment class)
  readonly antennas: AntennaCore[] = [];
  readonly rfFrontEnds: RFFrontEndCore[] = [];
  readonly spectrumAnalyzers: RealTimeSpectrumAnalyzer[] = [];
  readonly transmitters: Transmitter[] = [];
  readonly receivers: Receiver[] = [];

  private readonly config_: GroundStationConfig;
  lastStateString: string = '{}';
  /** Kept so destroy() removes the listener the constructor added */
  private readonly boundUpdate_ = this.update.bind(this);
  /** The site's signal paths, shared by its antennas. Unset until the equipment exists. */
  private environment_?: PathEnvironment;
  private readonly boundStep_ = this.stepEquipment_.bind(this);

  constructor(config: GroundStationConfig) {
    this.uuid = generateUuid();
    this.config_ = config;

    // Initialize state
    this.state = {
      uuid: this.uuid,
      id: config.id,
      name: config.name,
      location: config.location,
      isOperational: config.isOperational ?? true,
      stationClass: config.stationClass,
      equipment: {
        antennas: [],
        rfFrontEnds: [],
        spectrumAnalyzers: [],
        transmitters: [],
        receivers: [],
      },
    };

    // NOTE: Equipment creation deferred until UI containers are ready
    // Will be called by initializeEquipment() when tabs are created in Phase 4+

    // Register with EventBus for UPDATE cycle
    EventBus.getInstance().on(Events.UPDATE, this.boundUpdate_);

    SimulationManager.getInstance().groundStations.push(this);

    Logger.info(`GroundStation created: ${config.name} (${config.id}) - equipment deferred`);
  }

  /**
   * The ACU tag for a station's antenna (phase 27): the configured tag, else
   * ACU-<station number> from the id ('ME-02' -> 'ACU-02'); a second antenna
   * gets a -2 suffix. Undefined when the id has no number (the antenna
   * config's own default applies).
   */
  static acuSerialFor(config: Pick<GroundStationConfig, 'id' | 'acuSerialNumber'>, antennaIndex = 0): string | undefined {
    const suffix = antennaIndex > 0 ? `-${antennaIndex + 1}` : '';
    if (config.acuSerialNumber) {
      return `${config.acuSerialNumber}${suffix}`;
    }
    const stationNumber = /(\d+)$/u.exec(config.id)?.[1];
    return stationNumber ? `ACU-${stationNumber.padStart(2, '0')}${suffix}` : undefined;
  }

  /**
   * Initialize equipment - creates instances and wires connections
   * Called by UI layer (tabs) once DOM containers are ready
   * @public for Phase 4+ tab integration
   */
  public initializeEquipment(): void {
    if (this.antennas.length > 0) {
      Logger.warn('Equipment already initialized, skipping');
      return;
    }

    this.createEquipment_();
    this.wireEquipment_();
    // The station steps its equipment itself, so the order does not depend on who was created first
    for (const equipment of [...this.antennas, ...this.rfFrontEnds, ...this.transmitters, ...this.receivers, ...this.spectrumAnalyzers]) equipment.leaveClock();
    EventBus.getInstance().on(Events.UPDATE, this.boundStep_);
    Logger.info('Equipment initialized and wired');
  }

  /** The front end that a transmitter, receiver or analyzer belongs to: the first two use the first, the next two the second */
  private static frontEndIndex_(index: number): number {
    return index < 2 ? 0 : 1;
  }

  /** One simulation step in signal order: antennas, each antenna's RF chain, then the analyzers that look at it */
  private stepEquipment_(dtMs?: number): void {
    stepFaults(this);
    for (const antenna of this.antennas) antenna.update(dtMs);
    this.rfFrontEnds.forEach((frontEnd, index) => {
      this.stepChain_(frontEnd, index);
    });
    // A modem rack without a front end still runs
    for (const rack of [this.transmitters, this.receivers]) {
      rack.forEach((equipment, index) => {
        if (!this.rfFrontEnds[GroundStation.frontEndIndex_(index)]) equipment.update();
      });
    }
    for (const analyzer of this.spectrumAnalyzers) analyzer.update();
  }

  private stepChain_(frontEnd: RFFrontEndCore, chainIndex: number): void {
    const isOnChain = (_: unknown, index: number) => GroundStation.frontEndIndex_(index) === chainIndex;
    const transmitters = this.transmitters.filter(isOnChain);
    const receivers = this.receivers.filter(isOnChain);
    const modulators = transmitters.flatMap((tx) => tx.modulators.map((device, index) => ({ device, report: (e: ModulatorEvent) => tx.onModulatorEvent(index, e) })));
    const receiveModems = receivers.flatMap((rx) => rx.receiveModems.map((device, index) => ({ device, report: (e: ReceiveModemEvent) => rx.onReceiveModemEvent(index, e) })));
    const modulatorConnections = transmitters.flatMap((tx) => tx.connections());
    const receiveModemConnections = receivers.flatMap((rx) => rx.connections());

    // Made for each step: a sync can change the modem lists. The devices hold everything that lasts.
    const chain = new RfChain(
      frontEnd.device,
      modulators.map((m) => m.device),
      receiveModems.map((m) => m.device)
    );
    frontEnd.beforeStep();
    for (const tx of transmitters) tx.followSupply();
    const events = chain.update({
      ...frontEnd.deviceInput(),
      hasModemSupply: plantPowers('modem'),
      // Left out in a whole station
      ...(modulatorConnections.some(Boolean) && { modulatorConnections }),
      ...(receiveModemConnections.some(Boolean) && { receiveModemConnections }),
    });
    frontEnd.afterStep();
    for (const event of events) {
      if (event.device === 'frontEnd') frontEnd.onDeviceEvent(event.event);
      else if (event.device === 'modulator') modulators[event.index].report(event.event);
      else receiveModems[event.index].report(event.event);
    }
    for (const equipment of [...transmitters, ...receivers]) equipment.afterStep();
  }

  /**
   * Create all equipment instances using existing factories
   * @private - called by initializeEquipment()
   */
  private createEquipment_(): void {
    const config = this.config_;

    const { latitude, longitude, elevation, surfaceWaterVapourGm3 } = config.location;
    // One path environment for the site, shared by its antennas
    const environment = (this.environment_ = createSiteEnvironment({ elevationM: elevation, surfaceWaterVapourGm3, stationId: config.id }));

    // Create antennas (headless mode for mission control)
    config.antennas.forEach((antennaConfigId, index) => {
      const acuSerialNumber = GroundStation.acuSerialFor(config, index);
      const initialState = { ...(acuSerialNumber ? { acuSerialNumber } : {}), ...(config.antennasState?.[index] ?? {}) };
      // Through the factory so a plugin antenna with its own core class is
      // honoured; built-ins still get AntennaUIHeadless.
      const antenna = createAntenna(`gs-${this.uuid}-antenna${index + 1}-headless`, 'headless', antennaConfigId, initialState, config.teamId || 1);

      // Terrestrial-emitter reception (E1) needs the station's geodetic
      // position; without it the antenna hears ground emitters never
      antenna.attachStationLocation(latitude, longitude, elevation, surfaceWaterVapourGm3, environment);

      // The rooms have one control unit, for the first antenna
      if (index === 0) antenna.roomTag = 'acu';

      this.antennas.push(antenna);
    });

    // Create RF front-ends
    config.rfFrontEnds.forEach((rfConfig, index) => {
      const rfFrontEnd = createRFFrontEnd(`gs-${this.uuid}-rf-front-end${index + 1}-container`, rfConfig, 'standard');
      rfFrontEnd.groundStationId = config.id;
      rfFrontEnd.roomTag = 'AB'[index];
      this.rfFrontEnds.push(rfFrontEnd);
    });

    // Create spectrum analyzers (if configured)
    const spectrumAnalyzers = config.spectrumAnalyzers || [null, null, null, null];
    spectrumAnalyzers.forEach((specConfig, index) => {
      const rfFrontEnd = this.rfFrontEnds[GroundStation.frontEndIndex_(index)];

      if (rfFrontEnd) {
        const specA = new RealTimeSpectrumAnalyzer(`gs-${this.uuid}-specA${index + 1}-container`, rfFrontEnd, specConfig || {}, config.teamId || 1);
        this.spectrumAnalyzers.push(specA);
      }
    });

    // Create transmitters
    // `transmitters: []` means none; only an omitted list gets the four-chassis default
    const transmitterCount = config.transmitters?.length ?? 4;
    for (let i = 1; i <= transmitterCount; i++) {
      const tx = new Transmitter(`gs-${this.uuid}-tx${i}-container`, config.transmitters?.[i - 1], config.teamId || 1);
      // The rooms have the four modems of the first transmitter
      if (i === 1) tx.roomStation = config.id;
      this.transmitters.push(tx);
    }

    // Create receivers
    const receiverCount = config.receivers?.length ?? 4;
    for (let i = 1; i <= receiverCount; i++) {
      // Backyard (hobbyist SDR) receivers have no adaptive equalizer unless the config says so (phase 51)
      const rxConfig = config.stationClass === 'backyard' ? { equalizer: 'none' as const, ...config.receivers?.[i - 1] } : config.receivers?.[i - 1];
      const rx = new Receiver(`gs-${this.uuid}-rx${i}-container`, this.antennas, rxConfig, config.teamId || 1);
      this.receivers.push(rx);
    }

    Logger.info(
      `Equipment created: ${this.antennas.length} antennas, ${this.rfFrontEnds.length} RF front-ends, ${this.spectrumAnalyzers.length} spectrum analyzers, ${this.transmitters.length} transmitters, ${this.receivers.length} receivers`
    );
  }

  /**
   * Wire equipment connections (antenna ↔ RF front-end, transmitter → RF front-end, etc.)
   */
  private wireEquipment_(): void {
    // Wire antenna ↔ RF front-end
    this.antennas.forEach((antenna, index) => {
      const rfFrontEnd = this.rfFrontEnds[index];
      if (rfFrontEnd) {
        rfFrontEnd.connectAntenna(antenna);
        antenna.attachRfFrontEnd(rfFrontEnd);
      }
    });

    // Wire transmitters to RF front-ends
    this.transmitters.forEach((tx, index) => {
      this.rfFrontEnds[GroundStation.frontEndIndex_(index)]?.connectTransmitter(tx);
    });

    // Add all transmitters to all antennas
    this.antennas.forEach((antenna) => {
      this.transmitters.forEach((tx) => {
        antenna.transmitters.push(tx);
      });
    });

    // Wire receivers to RF front-ends
    this.receivers.forEach((rx, index) => {
      rx.roomTag = 'AB'[index];
      rx.connectRfFrontEnd(this.rfFrontEnds[GroundStation.frontEndIndex_(index)]);
    });

    Logger.info('Equipment wiring complete');
  }

  /**
   * Update ground station state (called on Events.UPDATE). `stepEquipment_` runs the equipment.
   * Aggregates equipment states and emits GROUND_STATION_STATE_CHANGED
   */
  update(): void {
    Object.assign(this.state.equipment, this.equipmentStates_());

    // Emit ground station state changed
    if (JSON.stringify(this.state) !== this.lastStateString) {
      // Changes every update due to random noise and current

      // this.emit(Events.GROUND_STATION_STATE_CHANGED, this.state);
      this.lastStateString = JSON.stringify(this.state);
    }
  }

  private equipmentStates_(): GroundStationEquipmentState {
    return {
      antennas: this.antennas.map((a) => a.state),
      rfFrontEnds: this.rfFrontEnds.map((rf) => rf.state),
      spectrumAnalyzers: this.spectrumAnalyzers.map((s) => s.state),
      transmitters: this.transmitters.map((t) => t.state),
      receivers: this.receivers.map((r) => r.state),
    };
  }

  /**
   * The state for a save. Read from the equipment now, since `state` is filled on the first tick. It has the
   * device memory of the front ends and receivers, so a restored chain keeps its locks and timers.
   */
  get saveState(): GroundStationState {
    return {
      ...this.state,
      equipment: { ...this.equipmentStates_(), rfFrontEnds: this.rfFrontEnds.map((rf) => rf.saveState), receivers: this.receivers.map((rx) => rx.saveState) },
      ...(this.environment_ && { fades: saveFades(this.environment_) }),
    };
  }

  restoreFades(saved: PathFadingSaved): void {
    if (this.environment_) restoreFades(this.environment_, saved);
  }

  /**
   * Sync ground station state from external source (called on Events.SYNC)
   * Distributes state to individual equipment modules
   */
  sync(data: Partial<GroundStationState>): void {
    if (data.uuid !== this.uuid) {
      return;
    }

    this.state = { ...this.state, ...data };

    // Sync individual equipment
    if (data.equipment?.antennas) {
      data.equipment.antennas.forEach((antennaState, i) => {
        this.antennas[i]?.sync(antennaState);
      });
    }

    if (data.equipment?.rfFrontEnds) {
      data.equipment.rfFrontEnds.forEach((rfState, i) => {
        this.rfFrontEnds[i]?.sync(rfState);
      });
    }

    if (data.equipment?.spectrumAnalyzers) {
      data.equipment.spectrumAnalyzers.forEach((specState, i) => {
        this.spectrumAnalyzers[i]?.sync(specState);
      });
    }

    if (data.equipment?.transmitters) {
      data.equipment.transmitters.forEach((txState, i) => {
        this.transmitters[i]?.sync(txState);
      });
    }

    if (data.equipment?.receivers) {
      data.equipment.receivers.forEach((rxState, i) => {
        this.receivers[i]?.sync(rxState);
      });
    }
  }

  /**
   * Helper to emit equipment events
   */
  emit<T extends Events>(event: T, ...args: EventMap[T]): void {
    EventBus.getInstance().emit(event, ...args);
  }

  /**
   * Clean up resources
   */
  destroy(): void {
    // Clean up EventBus listeners
    EventBus.getInstance().off(Events.UPDATE, this.boundUpdate_);
    EventBus.getInstance().off(Events.UPDATE, this.boundStep_);

    for (const equipment of [...this.antennas, ...this.rfFrontEnds, ...this.transmitters, ...this.receivers, ...this.spectrumAnalyzers]) equipment.removeHiddenDom();
    for (const analyzer of this.spectrumAnalyzers) {
      analyzer.dispose();
      analyzer.configPanel?.destroy();
    }
    Logger.info(`GroundStation destroyed: ${this.config_.name} (${this.config_.id})`);
  }
}
