import { SimClock } from '@app/simulation/sim-clock';
/**
 * @file ElectronicAttackManager - Player-driven SATCOM denial (Campaign 4)
 * @description The offensive counterpart of InterferenceManager. Where that
 * class injects a *scripted* uplink interferer on a duty cycle, this one only
 * watches the operator's *live* jam chain. The jam reaches the target satellite
 * the way every ground uplink does (the antenna's transmit path into
 * `rxSignal`), so the transponder relays it to the co-frequency victim downlink
 * and the victim's C/I degrades through the existing signal model. Nothing is
 * injected here: denial emerges from the physics rather than a script.
 *
 * It also computes a deterministic J/S assessment used by the EA Assessment tab
 * and the jamming-uplink-active / jamming-effective objective conditions, and
 * enforces own-force deconfliction: radiating over a protected friendly band is
 * an instant mission fail (fratricide), mirroring the HPA / dual-transmission
 * RF-safety invariants.
 *
 * Started only when settings.electronicAttack is present, so Campaigns 1-3/5
 * never instantiate it.
 */

import { angularSeparationDeg } from '@app/components/sky-plot/sky-geometry';
import type { AntennaCore } from '@app/equipment/antenna/antenna-core';
import type { Satellite } from '@app/equipment/satellite/satellite';
import { EventBus } from '@app/events/event-bus';
import { Events, ProtectedFreqViolationData } from '@app/events/events';
import { ScenarioManager } from '@app/scenario-manager';
import { SimulationManager } from '@app/simulation/simulation-manager';

/** Electronic-attack configuration (settings.electronicAttack) */
export interface ElectronicAttackConfig {
  groundStationId: string;
  targetNoradId: number;
  jamAntennaIndex?: number;
  victimCarrierPowerDbm: number;
  targetUplinkLowHz: number;
  targetUplinkHighHz: number;
  targetPolarization: 'H' | 'V';
  pointingToleranceDeg?: number;
  effectiveJtoSDb?: number;
}

/** A single radiating RF output of the jam chain (subset of RfSignal we read) */
export interface JamOutput {
  frequency: number;
  bandwidth: number;
  power: number;
}

/** Antenna pointing state the assessment reads */
export interface JamAntennaState {
  isPowered: boolean;
  azimuthDeg: number;
  elevationDeg: number;
}

/** Result of assessing the current jam picture against the target */
export interface EaAssessment {
  /** A jam waveform above the radiating floor is present in the target uplink band */
  isRadiatingInBand: boolean;
  /** The jam antenna is powered and trained on the target within tolerance */
  isOnTarget: boolean;
  /**
   * Jam reaching the target transponder, stated as the uplink EIRP it equals on
   * the victim uplink's path, dBm (null when not radiating or nothing reaches the target)
   */
  jamPowerDbm: number | null;
  /** Victim service carrier's uplink EIRP, dBm */
  victimPowerDbm: number;
  /** Jam-to-signal ratio at the target transponder, dB (null when jamPowerDbm is null) */
  jToSDb: number | null;
  /** Pointing error of the jam antenna vs the target, deg (null when target/antenna unknown) */
  pointingErrorDeg: number | null;
  /** Denial achieved: radiating in band + on target + J/S >= threshold */
  isEffective: boolean;
}

/** Whether a signal's spectrum overlaps a [low, high] band, Hz */
function overlapsBand(freq: number, bandwidth: number, low: number, high: number): boolean {
  const sigLow = freq - bandwidth / 2;
  const sigHigh = freq + bandwidth / 2;

  return sigHigh >= low && sigLow <= high;
}

export class ElectronicAttackManager {
  private static instance_: ElectronicAttackManager | null = null;

  /**
   * Output floor (dBm) above which a jam-chain signal counts as "radiating".
   * A keyed-up chain outputs tens of dBm; an idle/disabled HPA sits far below
   * this, so enabling the HPA and transmitting are what cross the threshold.
   */
  private static readonly RADIATING_FLOOR_DBM = -50;

  private readonly config_: ElectronicAttackConfig | null;
  private readonly boundUpdateHandler_: () => void;
  private assessment_: EaAssessment | null = null;
  private deconflictionViolationEmitted_ = false;

  private constructor() {
    this.config_ = (ScenarioManager.getInstance().settings.electronicAttack as ElectronicAttackConfig | undefined) ?? null;
    this.boundUpdateHandler_ = this.update_.bind(this);
    EventBus.getInstance().on(Events.UPDATE, this.boundUpdateHandler_);
  }

  static getInstance(): ElectronicAttackManager {
    this.instance_ ??= new ElectronicAttackManager();

    return this.instance_;
  }

  static isInitialized(): boolean {
    return this.instance_ !== null;
  }

  static destroy(): void {
    if (this.instance_) {
      EventBus.getInstance().off(Events.UPDATE, this.instance_.boundUpdateHandler_);
      this.instance_ = null;
    }
  }

  /** Latest assessment (null before the first tick or without config) */
  getAssessment(): EaAssessment | null {
    return this.assessment_;
  }

  getConfig(): ElectronicAttackConfig | null {
    return this.config_;
  }

  /**
   * Pure assessment of the jam picture. Extracted from the tick so it can be
   * unit-tested without singletons or the simulation. `target` is null when the
   * target satellite is not in the scenario (assessment is then "not on target").
   * `jamEirpDbm` is the strongest in-band jam as it reaches the target (see
   * EaAssessment.jamPowerDbm), null when none reaches it.
   */
  static assess(
    jamOutputs: JamOutput[],
    antenna: JamAntennaState | null,
    target: { azimuthDeg: number; elevationDeg: number } | null,
    config: ElectronicAttackConfig,
    jamEirpDbm: number | null
  ): EaAssessment {
    const floor = ElectronicAttackManager.RADIATING_FLOOR_DBM;
    const inBand = jamOutputs.filter((s) => s.power > floor && overlapsBand(s.frequency, s.bandwidth, config.targetUplinkLowHz, config.targetUplinkHighHz));

    const isRadiatingInBand = inBand.length > 0;
    const jamPowerDbm = isRadiatingInBand ? jamEirpDbm : null;

    let pointingErrorDeg: number | null = null;
    let isOnTarget = false;
    if (antenna && target) {
      // Great-circle angle between boresight and target (phase 51 INTF-EA-01): an azimuth error shrinks by cos(el)
      pointingErrorDeg = angularSeparationDeg(antenna.azimuthDeg, antenna.elevationDeg, target.azimuthDeg, target.elevationDeg);
      isOnTarget = antenna.isPowered && pointingErrorDeg <= (config.pointingToleranceDeg ?? 5);
    }

    const jToSDb = jamPowerDbm !== null ? jamPowerDbm - config.victimCarrierPowerDbm : null;
    const isEffective = isRadiatingInBand && isOnTarget && jToSDb !== null && jToSDb >= (config.effectiveJtoSDb ?? 6);

    return {
      isRadiatingInBand,
      isOnTarget,
      jamPowerDbm,
      victimPowerDbm: config.victimCarrierPowerDbm,
      jToSDb,
      pointingErrorDeg,
      isEffective,
    };
  }

  private update_(): void {
    const config = this.config_;
    if (!config) {
      return;
    }

    const sim = SimulationManager.getInstance();
    const gs = sim.groundStations.find((g) => g.state.id === config.groundStationId);
    const target = sim.registry.get(config.targetNoradId);

    const jamIdx = config.jamAntennaIndex ?? 0;
    const rf = gs?.rfFrontEnds[jamIdx] ?? null;
    const antenna = gs?.antennas[jamIdx] ?? null;

    const jamOutputs: JamOutput[] = (rf?.hpaModule.outputSignals ?? []).map((s) => ({
      frequency: s.frequency,
      bandwidth: s.bandwidth,
      power: s.power,
    }));

    // Own-force deconfliction: any radiating waveform overlapping a protected
    // friendly band is fratricide - instant mission fail (once).
    this.checkDeconfliction_(config.groundStationId, jamOutputs);

    const antennaState: JamAntennaState | null = antenna
      ? {
          isPowered: antenna.state.isPowered,
          azimuthDeg: antenna.state.azimuth as unknown as number,
          elevationDeg: antenna.state.elevation as unknown as number,
        }
      : null;
    const targetPointing = target ? { azimuthDeg: target.az as unknown as number, elevationDeg: target.el as unknown as number } : null;

    const jamEirpDbm = target && antenna ? ElectronicAttackManager.jamEirpAt_(antenna, target, config) : null;

    this.assessment_ = ElectronicAttackManager.assess(jamOutputs, antennaState, targetPointing, config, jamEirpDbm);
  }

  /**
   * Strongest in-band carrier the jam antenna has on the target right now, in
   * the target transponder's polarization port, as EIRP on the victim's path
   */
  private static jamEirpAt_(antenna: AntennaCore, target: Satellite, config: ElectronicAttackConfig): number | null {
    let best: number | null = null;
    for (const signal of antenna.uplinkArrivalsAt(target.noradId)) {
      if (!overlapsBand(signal.frequency, signal.bandwidth, config.targetUplinkLowHz, config.targetUplinkHighHz)) {
        continue;
      }
      const eirp = target.uplinkEquivalentEirpDbm(signal, config.targetPolarization);
      if (eirp !== null && (best === null || eirp > best)) {
        best = eirp;
      }
    }

    return best;
  }

  private checkDeconfliction_(groundStationId: string, jamOutputs: JamOutput[]): void {
    if (this.deconflictionViolationEmitted_) {
      return;
    }
    const protectedBands = ScenarioManager.getInstance().settings.protectedFrequencies ?? [];
    if (protectedBands.length === 0) {
      return;
    }

    for (const jam of jamOutputs) {
      if (jam.power <= ElectronicAttackManager.RADIATING_FLOOR_DBM) {
        continue;
      }
      const hit = protectedBands.find((band) => overlapsBand(jam.frequency, jam.bandwidth, band.minHz, band.maxHz));
      if (hit) {
        this.deconflictionViolationEmitted_ = true;
        const data: ProtectedFreqViolationData = {
          groundStationId,
          protectedBandLabel: hit.label,
          jamFrequencyHz: jam.frequency,
          detectedAt: SimClock.nowMs(),
        };
        EventBus.getInstance().emit(Events.PROTECTED_FREQ_VIOLATION, data);

        return;
      }
    }
  }
}
