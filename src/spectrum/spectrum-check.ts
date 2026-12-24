/**
 * @file spectrum-check - Finds frequency conflicts in a mission before it starts
 * @description Gives the satellites, dishes and carriers of a mission to the klgs spectrum planner. A conflict that the
 * mission does not list in `settings.spectrumNotes` stops the mission from loading.
 *
 * Not looked at: frequencies that change during the mission, `interferenceEvents`, members of a TLE-set constellation, and
 * the link quality through a satellite that moves in the sky.
 */
import type { GroundStationConfig } from '@app/assets/ground-station/ground-station-state';
import { ANTENNA_CONFIGS } from '@app/equipment/antenna/antenna-configs';
import { dishConfigView } from '@app/equipment/antenna/dish-config';
import { Receiver } from '@app/equipment/receiver/receiver';
import { groundObjectFor, OrbitalSatellite, observerFromLocation } from '@app/equipment/satellite/orbital-satellite';
import type { Satellite } from '@app/equipment/satellite/satellite';
import type { SimulationSettings } from '@app/scenario-manager';
import { feedLossDb, patternGainDbi, peakGainDbi } from '@klgs/equipment';
import { type Finding, type Limits, planSpectrum, readSpectrumPlan } from '@klgs/spectrum-plan';

/** A conflict that is meant to be there, or an overlap that the two operators have settled */
export interface SpectrumNote {
  kind: 'on-purpose' | 'coordinated';
  /** Every satellite the finding names */
  satellites: string[];
  /** The carriers it may name, as `<station or satellite> <signalId>`. Absent: any carrier of these satellites */
  carriers?: string[];
  why: string;
}

export interface SpectrumReport {
  /** What stops the mission */
  conflicts: Finding[];
  /** Overlaps that need an agreement and have no note. Found only when `limits` has coordination arcs */
  uncoordinated: Finding[];
  /** Notes that match nothing: the frequencies changed, or the note has a wrong name */
  unusedNotes: SpectrumNote[];
}

type MissionSpectrum = Pick<SimulationSettings, 'satellites' | 'groundStations' | 'spectrumNotes' | 'scenarioStartDate' | 'scenarioStartWallTime'>;

/** No coordination rules: those tables are not public, and an overlap that needs an agreement does not stop a mission */
const NO_COORDINATION: Limits = { coordinationArcs: [], noiseRisePercent: null, coLocatedDeg: 0.1 };

/** Closer than this, one dish can have two moving satellites in its beam */
const ONE_BEAM_DEG = 5;
/** Two low satellites that pass each other overhead do not close faster than this, degrees per second */
const FASTEST_CLOSING_DEG_S = 3;
const WINDOW_S = 3 * 3600;
/** Noise from the sky and the ground, K, for a dish that points at a geostationary satellite */
const SKY_K = 40;

const HZ_PER_MHZ = 1e6;
const RAD = Math.PI / 180;
const orthogonal = (p: string | null): string | null => (p === 'H' ? 'V' : p === 'V' ? 'H' : p);

export class SpectrumConflictError extends Error {
  override readonly name = 'SpectrumConflictError';

  constructor(
    missionId: string,
    readonly conflicts: Finding[]
  ) {
    super(
      `${missionId} has frequency conflicts: ${conflicts.map(describe).join('; ')}. Change a frequency, or add the conflict to settings.spectrumNotes if it is meant to be there.`
    );
  }
}

function describe({ code, satellites, carriers, values }: Finding): string {
  const at = typeof values.lowHz === 'number' && typeof values.highHz === 'number' ? ` at ${values.lowHz / HZ_PER_MHZ} to ${values.highHz / HZ_PER_MHZ} MHz` : '';
  return `${code} (${(carriers.length ? carriers : satellites).join(', ')})${at}`;
}

/** Throws when a mission has a frequency conflict that it does not list */
export function assertSpectrumIsClear(missionId: string, settings: MissionSpectrum): void {
  const { conflicts } = checkSpectrum(settings);
  if (conflicts.length) throw new SpectrumConflictError(missionId, conflicts);
}

export function checkSpectrum(settings: MissionSpectrum, limits: Limits = NO_COORDINATION): SpectrumReport {
  const notes = settings.spectrumNotes ?? [];
  const { findings } = planSpectrum(readSpectrumPlan({ format: 'klgs-spectrum-plan/1', ...spectrumOf(settings), limits }));
  const covers = (n: SpectrumNote, f: Finding): boolean =>
    n.kind === (f.severity === 'coordinate' ? 'coordinated' : 'on-purpose') &&
    f.satellites.every((s) => n.satellites.includes(s)) &&
    f.carriers.every((c) => n.carriers?.includes(c) ?? true);
  const open = (f: Finding): boolean => !notes.some((n) => covers(n, f));
  return {
    conflicts: findings.filter((f) => isConflict(f) && open(f)),
    uncoordinated: findings.filter((f) => f.severity === 'coordinate' && open(f)),
    unusedNotes: notes.filter((n) => !findings.some((f) => covers(n, f))),
  };
}

/** A link that is too weak even without interference, or a satellite under the horizon, is not a matter of frequencies */
function isConflict({ code, severity, values }: Finding): boolean {
  if (code === 'quality-below-required') return typeof values.cnDb === 'number' && typeof values.requiredCniDb === 'number' && values.cnDb >= values.requiredCniDb;
  return severity === 'error' && code !== 'below-horizon';
}

/** The part of the planner's input that describes the mission */
export function spectrumOf(settings: MissionSpectrum) {
  const { satellites, groundStations } = settings;
  const fixed = satellites.filter((s) => s.slotLongitudeDeg !== null);
  const ground = fixed.length ? groundStations.map((g) => stationOf(g, fixed)) : [];
  return {
    satellites: satellites.map(satelliteOf),
    dishes: ground.flatMap((g) => g.dishes),
    carriers: [...ground.flatMap((g) => g.carriers), ...fixed.flatMap(outsideCarriersOf)],
    simultaneous: pairsInOneBeam(settings),
  };
}

function satelliteOf(s: Satellite) {
  const beacons = s.transponders.flatMap(({ id, beacon: b }) =>
    b ? [{ id: `${id}-beacon`, direction: 'down', frequencyHz: b.frequency, bandwidthHz: b.bandwidth, polarization: b.polarization, eirpDbw: b.power - 30 }] : []
  );
  if (s.slotLongitudeDeg === null) return { id: s.name, moving: true, ownCarriers: [...beacons, ...relayedOf(s)] };
  const channels = s.transponders
    .filter((t) => t.isActive)
    .map((t) => {
      const { amplifier, gainMode, gOverTDbK, satEirpDbw, sfdDbwM2, ...rest } = t.physics;
      return {
        id: t.id,
        from: 'up',
        to: 'down',
        receiveHz: t.uplinkFrequency,
        sendHz: t.downlinkFrequency,
        bandwidthHz: t.bandwidth,
        receivePolarization: t.polarization,
        sendPolarization: orthogonal(t.polarization),
        gOverTDbK,
        eirpDbw: satEirpDbw,
        sfdDbwM2,
        amplifier,
        gainMode,
        ...(gainMode === 'alc' ? { alcOboDb: rest.alcOboDb, alcRangeDb: rest.alcRangeDb } : {}),
      };
    });
  return { id: s.name, lonDeg: s.slotLongitudeDeg, ownCarriers: beacons, repeater: { version: 1, sides: { up: { toward: 'ground' }, down: { toward: 'ground' } }, channels } };
}

/** What a moving satellite sends down from the uplinks the mission gives it */
function relayedOf(s: Satellite) {
  return s.authoredUplinks.flatMap((e) => {
    const t = s.transponderFor(e.frequency, e.polarization);
    return t
      ? [
          {
            id: e.signalId,
            direction: 'down',
            frequencyHz: e.frequency - t.frequencyOffset,
            bandwidthHz: e.bandwidth,
            polarization: orthogonal(e.polarization),
            eirpDbw: t.physics.satEirpDbw,
          },
        ]
      : [];
  });
}

/** Uplinks of other operators. Their dishes are not known, so their quality is not calculated */
function outsideCarriersOf(s: Satellite) {
  return s.authoredUplinks.flatMap((e) => {
    const t = s.transponders.find((x) => x.polarization === e.polarization && Math.abs(e.frequency - x.uplinkFrequency) < x.bandwidth / 2);
    return t ? [{ id: `${s.name} ${e.signalId}`, satellite: s.name, channel: t.id, bandwidthHz: e.bandwidth, uplinkEirpDbw: e.power - 30, uplinkHz: e.frequency }] : [];
  });
}

/** The dishes of a station, and what its modems already send when the mission starts */
function stationOf(g: GroundStationConfig, fixed: Satellite[]) {
  const dishes: object[] = [];
  const carriers: object[] = [];
  g.antennas.forEach((key, i) => {
    const raw = ANTENNA_CONFIGS[(g.antennaConfigKey ?? key) as keyof typeof ANTENNA_CONFIGS];
    const front = g.rfFrontEnds[i];
    if (!raw || raw.gainModel === 'fixed' || !front) return;
    const id = `${g.id}/${i + 1}`;
    const view = dishConfigView(() => raw);
    const rxHz = (raw.minRxFrequency + raw.maxRxFrequency) / 2;
    const txHz = (raw.minTxFrequency + raw.maxTxFrequency) / 2;
    const rxLossDb = feedLossDb(view, rxHz);
    const rxLoss = 10 ** (rxLossDb / 10);
    const transmitGainDbi = peakGainDbi(view, txHz) - feedLossDb(view, txHz);
    dishes.push({
      id,
      latDeg: g.location.latitude,
      lonDeg: g.location.longitude,
      altM: g.location.elevation ?? 0,
      diameterM: raw.diameter,
      transmitGainDbi,
      receiveGainDbi: peakGainDbi(view, rxHz) - rxLossDb,
      systemTemperatureK: SKY_K / rxLoss + 290 * (1 - 1 / rxLoss) + 290 * (10 ** ((raw.lnaNF_dB ?? 0.7) / 10) - 1),
      pattern: (deg: number, hz: number) => patternGainDbi(view, deg, hz) - feedLossDb(view, hz),
      crossPolarIsolationDb: raw.xpd_dB ?? 30,
    });
    const { buc, hpa } = front;
    if (!buc?.loFrequency || buc.isMuted || !hpa?.isHpaEnabled || !hpa.isPowered || hpa.outputPower === undefined) return;
    const target = fixed.find((s) => s.noradId === g.antennasState?.[i]?.targetSatelliteId);
    for (const m of (g.transmitters ?? []).flatMap((t) => t.modems ?? [])) {
      if (!m.isTransmitting || !m.isPowered || (m.antenna_id ?? 1) !== i + 1) continue;
      const uplinkHz = buc.loFrequency * HZ_PER_MHZ - m.ifSignal.frequency;
      // Outside every channel, the satellite does not repeat it: some missions start mistuned on purpose
      const channel = target?.transponders.find((t) => Math.abs(uplinkHz - t.uplinkFrequency) < t.bandwidth / 2);
      if (!target || !channel) continue;
      carriers.push({
        id: `${g.id} ${m.ifSignal.signalId}`,
        satellite: target.name,
        channel: channel.id,
        bandwidthHz: m.ifSignal.bandwidth,
        sendingDish: id,
        receivingDish: id,
        uplinkEirpDbw: hpa.outputPower - 30 + transmitGainDbi,
        requiredCniDb: Receiver.requiredCnDb(m.ifSignal.modulation, m.ifSignal.fec),
        uplinkHz,
      });
    }
  });
  return { dishes, carriers };
}

/** Satellites, one or both moving, that come closer than one beam as seen from a station */
function pairsInOneBeam(settings: MissionSpectrum): [string, string][] {
  const moving = settings.satellites.filter((s) => s instanceof OrbitalSatellite);
  const sites = settings.groundStations.map((g) => groundObjectFor(observerFromLocation(g.location)));
  return moving.flatMap((a, i) =>
    moving.slice(i + 1).flatMap((b): [string, string][] => (sites.some((site) => meetInOneBeam(a, b, site, startMsOf(settings, a))) ? [[a.name, b.name]] : []))
  );
}

function startMsOf({ scenarioStartDate, scenarioStartWallTime }: MissionSpectrum, s: OrbitalSatellite): number {
  const authored = scenarioStartDate ? Date.parse(`${scenarioStartDate}T${scenarioStartWallTime ?? '00:00:00'}Z`) : Number.NaN;
  return Number.isNaN(authored) ? s.ootkSatellite.toTle().epoch.toDateTime().getTime() : authored;
}

function meetInOneBeam(a: OrbitalSatellite, b: OrbitalSatellite, site: ReturnType<typeof groundObjectFor>, startMs: number): boolean {
  for (let t = 0; t < WINDOW_S; ) {
    const at = new Date(startMs + t * 1000);
    const p = a.ootkSatellite.rae(site, at);
    const q = b.ootkSatellite.rae(site, at);
    const cos = Math.sin(p.el * RAD) * Math.sin(q.el * RAD) + Math.cos(p.el * RAD) * Math.cos(q.el * RAD) * Math.cos((p.az - q.az) * RAD);
    const apart = Math.acos(Math.max(-1, Math.min(1, cos))) / RAD;
    if (apart < ONE_BEAM_DEG && p.el > 0 && q.el > 0) return true;
    // No pair can close the rest of the angle sooner than this
    t += Math.max(1, (apart - ONE_BEAM_DEG) / FASTEST_CLOSING_DEG_S);
  }
  return false;
}
