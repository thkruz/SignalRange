import type { GroundStation } from '@app/assets/ground-station/ground-station';
import { antennaLockLabel, trackingModeLabel } from '@app/equipment/antenna/tracking-mode-label';
import { observerFromLocation } from '@app/equipment/satellite/orbital-satellite';
import { OpsLogManager } from '@app/ops-log/ops-log-manager';
import type { OpsLogEntry } from '@app/ops-log/ops-log-types';
import { wrapAzimuthDeg } from '@app/pages/mission-control/az-display';
import { formatHpaOutputPower } from '@app/pages/mission-control/tabs/hpa-adapter';
import { ScenarioManager } from '@app/scenario-manager';
import { AlarmService, type AlarmWithDetail } from '@app/services/alarm-service';
import { PassPlannerService, type SatellitePass, scenarioMinElevation } from '@app/services/pass-planner-service';
import { predictSatellitePasses } from '@app/services/pass-prediction';
import { laneOrbitalSatellites } from '@app/simulation/sim-queries';
import { SimulationManager } from '@app/simulation/simulation-manager';
import type { UnitState } from './unit-behavior';

type Tone = 'ok' | 'warn' | 'bad' | 'dim';
/** One reading on the wall: what it is, its value, and a second line */
export interface BoardCard {
  title: string;
  value: string;
  detail: string;
  tone: Tone;
}
export interface BoardSpectrum {
  centerFrequency: number;
  span: number;
  rbw: number;
  referenceLevel: number;
  scaleDbPerDiv: number;
  isPaused: boolean;
  /** The selected marker: `at` from 0 at the left edge to 1 at the right one, `level` in dBm */
  marker: { at: number; level: number } | null;
  /** dBm, from the left to the right of the screen. Empty before the first sweep. */
  trace: readonly number[];
}
/** What the screens of the shelter show. Every value is one that the pages of the same station print already. */
export interface StationBoard {
  station: string;
  name: string;
  cards: BoardCard[];
  alarms: { time: string; text: string; tone: Tone }[];
  /** Newest first */
  log: { time: string; source: string; text: string; tone: Tone }[];
  passes: { satellite: string; aosMs: number; losMs: number; peak: string }[];
  spectrum: BoardSpectrum | null;
  /** The last traces of the analyzer, newest first */
  waterfall: readonly (readonly number[])[];
}

const TRACE_POINTS = 206;
const WATERFALL_ROWS = 44;
const LOG_LINES = 16;
/** As the Pass Schedule page does */
const NEW_PASSES_MS = 60_000;
const PASS_BEGAN_MS = 20 * 60_000;
const SEVERITY: Readonly<Record<AlarmWithDetail['severity'], Tone>> = { error: 'bad', warning: 'warn', info: 'dim', success: 'ok' };

/** The strongest value of each group, so that a narrow carrier stays on a coarse screen. Whole tenths of a dB. */
export function thinTrace(data: ArrayLike<number> | null | undefined, points = TRACE_POINTS): number[] {
  if (!data || data.length === 0) return [];
  const count = Math.min(points, data.length);

  return Array.from({ length: count }, (_, i) => {
    let most = Number.NEGATIVE_INFINITY;
    for (let k = Math.floor((i * data.length) / count); k < Math.floor(((i + 1) * data.length) / count); k++) most = Math.max(most, data[k]);

    return Number.isFinite(most) ? Math.round(most * 10) / 10 : -200;
  });
}

function antennaCards(station: GroundStation): BoardCard[] {
  const state = station.antennas[0]?.state;
  if (!state) return [];
  if (!state.isPowered) return [{ title: 'Antenna', value: 'Off', detail: 'No ACU data', tone: 'dim' }];
  const lock = antennaLockLabel(state);

  return [
    {
      title: 'Antenna',
      value: `${wrapAzimuthDeg(state.azimuth).toFixed(1)}°  ${state.elevation.toFixed(1)}°`,
      detail: `Az, El   ${trackingModeLabel(state)}`,
      tone: state.isAcuAutomationFaulted ? 'bad' : 'ok',
    },
    {
      title: 'Beacon C/N',
      value: state.beaconCN === null ? '-- dB' : `${state.beaconCN.toFixed(1)} dB`,
      detail: lock,
      tone: lock === 'LOCKED' ? 'ok' : lock === 'UNKNOWN' ? 'warn' : 'dim',
    },
  ];
}

function transmitCard(station: GroundStation): BoardCard {
  const hpa = station.rfFrontEnds[0]?.hpaModule;
  const modems = station.transmitters.flatMap((t) => t.state.modems);
  const sending = modems.filter((m) => m.isTransmitting).length;
  const value = hpa ? formatHpaOutputPower(hpa) : '-- dBm';

  return { title: 'Transmit', value, detail: `HPA A   ${sending} of ${modems.length} modems on`, tone: value.startsWith('--') ? 'dim' : 'ok' };
}

/** The best carrier and the count of locked modems, as on the Dashboard */
function receiveCard(station: GroundStation): BoardCard {
  const all = station.receivers.flatMap((rx) => rx.state.modems.map((modem) => ({ modem, info: modem.isPowered ? rx.getSignalsInBandwidth(modem) : null })));
  const levels = all.flatMap(({ info }) => (info?.hasCarrier ? [info.effectiveCnRatio_dB ?? info.cnRatio_dB] : [])).filter((v) => Number.isFinite(v));
  const locked = all.filter(({ info }) => info?.hasLock).length;

  return {
    title: 'Receive C/N',
    value: levels.length > 0 ? `${Math.max(...levels).toFixed(1)} dB` : '-- dB',
    detail: `${locked} of ${all.length} modems locked`,
    tone: locked > 0 ? 'ok' : 'dim',
  };
}

export function readSpectrum(station: GroundStation): BoardSpectrum | null {
  const analyzer = station.spectrumAnalyzers[0];
  if (!analyzer) return null;
  const { centerFrequency, span, maxAmplitude, minAmplitude, isPaused, isMarkerOn, topMarkers, markerIndex } = analyzer.state;
  // The trace on the analyzer's own screen, the one its markers count along
  const plot = analyzer.visibleSpectralPlot;
  const data = plot ? plot.selectedTraceData : analyzer.spectrumDataProcessor?.combinedData;
  const isSwept = data?.some((v) => Number.isFinite(v)) ?? false;
  const held = isMarkerOn && isSwept ? (topMarkers[markerIndex] ?? topMarkers[0]) : undefined;

  return {
    centerFrequency,
    span,
    referenceLevel: maxAmplitude,
    scaleDbPerDiv: (maxAmplitude - minAmplitude) / 10,
    isPaused,
    // As the analyzer's screen: none at the very first point
    marker: data && held && held.x > 0 ? { at: (held.x + 0.5) / data.length, level: held.signal } : null,
    rbw: analyzer.effectiveRbwHz,
    trace: isSwept ? thinTrace(data) : [],
  };
}

const timeOf = (ms: number | undefined): string => (ms === undefined ? '--:--' : new Date(ms).toISOString().slice(11, 16));

const logLine = ({ timestamp, timeMs, source, message, category }: OpsLogEntry): StationBoard['log'][number] => ({
  time: timeMs === undefined ? timestamp.slice(0, 8) : timeOf(timeMs),
  source: source ?? '',
  text: message,
  tone: category === 'alert' ? 'warn' : 'dim',
});

/** Reads one station for the screens in its shelter. Keeps the last traces and passes between readings. */
export class StationBoardReader {
  private readonly planner_ = new PassPlannerService();
  private passes_: SatellitePass[] = [];
  private passesAtMs_ = Number.NEGATIVE_INFINITY;
  private waterfall_: (readonly number[])[] = [];

  constructor(private readonly station_: GroundStation) {}

  read(nowMs: number): StationBoard {
    const { id, name } = this.station_.state;
    const spectrum = readSpectrum(this.station_);
    if (spectrum && !spectrum.isPaused && spectrum.trace.length > 0) this.waterfall_ = [spectrum.trace, ...this.waterfall_.slice(0, WATERFALL_ROWS - 1)];
    if (Math.abs(nowMs - this.passesAtMs_) >= NEW_PASSES_MS) this.findPasses_(nowMs);

    return {
      station: id,
      name,
      cards: [...antennaCards(this.station_), transmitCard(this.station_), receiveCard(this.station_)],
      alarms: AlarmService.getAlarms(this.station_).map((a) => ({ time: timeOf(a.raisedAtMs), text: a.message, tone: SEVERITY[a.severity] })),
      log: OpsLogManager.isInitialized() ? OpsLogManager.getInstance().getEntries().slice(-LOG_LINES).reverse().map(logLine) : [],
      passes: this.passes_.filter((p) => p.losMs > nowMs).map((p) => ({ satellite: p.satelliteName, aosMs: p.aosMs, losMs: p.losMs, peak: `${p.maxEl.toFixed(0)}°` })),
      spectrum,
      waterfall: this.waterfall_,
    };
  }

  /** The same search as the Pass Schedule page */
  private findPasses_(nowMs: number): void {
    this.passesAtMs_ = nowMs;
    const satellites = laneOrbitalSatellites(SimulationManager.getInstance());
    if (satellites.length === 0) {
      this.passes_ = [];
      return;
    }
    const { location, id } = this.station_.state;
    const { sync, pending } = predictSatellitePasses(this.planner_, satellites, nowMs - PASS_BEGAN_MS, {
      aosElevation: 'receivable',
      minPeakElevation: scenarioMinElevation(ScenarioManager.getInstance().settings),
      observer: observerFromLocation(location, id),
    });
    this.passes_ = sync;
    // Members of a constellation are searched in the worker
    void pending?.then((found) => {
      if (this.passesAtMs_ === nowMs) this.passes_ = [...sync, ...found].sort((a, b) => a.aosMs - b.aosMs);
    });
  }
}

/** The screens on the wall and the desks, and the analyzer on the bench */
export function boardStates(board: StationBoard): Record<string, UnitState> {
  const states: Record<string, UnitState> = {};
  for (const key of ['wall-display', 'monitor.1A', 'monitor.1B', 'monitor.2A', 'monitor.2B']) states[key] = { board };
  if (board.spectrum) states['spectrum-analyzer'] = { ...board.spectrum };

  return states;
}
