/**
 * @file ham-station-manager - The Campaign 3 (ham-sdr) station simulation
 * @description One manager composes the pure ham models (devices, RF path, DC power, radios,
 * ops modules) into a station the UI and headless tests drive the same way: `act(action)` for
 * everything the player does, `tick(nowS)` for time, query methods for evidence. Opt-in through
 * `settings.hamStation`; nothing here touches the EventBus (see ham-station-service.ts).
 */

import type { MeterMode, MeterPlacement, RedSocket } from './dc/multimeter';
import type { EngineReading, EngineReadingSource } from './engine-reading';
import { HAM_STATION_SCHEMA, type HamStationConfig, type Worksheet, type WorksheetValues } from './ham-station-config';
import type { AntennaPlace, HamContactRecord, HamLocationId, HamMeasurement, PortDef, RadioSettings, TxIntent } from './ham-types';
import type { PacketAudioConfig, PacketRadioCtx, PacketState, PacketStationConfig } from './ops/packet';
import { applySetting, recallMemory, returnToVfo, selectDmrChannel, storeMemory } from './radio/radio-settings';
import type { AntennaState } from './rf/antenna-model';
import { PLACE_LOSS_DB } from './rf/antenna-model';
import type { CoaxTypeId } from './rf/feedline';
import { buildAdd, buildCable, buildRemove, buildRestore, cableAdapterLabels, cableShortfall, coaxSet, lockedIds, partsLeft, stowedIds } from './station/station-build';
import { type ActionResult, type BuiltDevice, done, type FaultRuntime, type HamStationState, refuse, type SatelliteGeometryProvider, StationCore } from './station/station-core';
import { type DeviceRuntime, profileOf } from './station/station-devices';
import { analyzerCalibrate, analyzerRun, batteryRead, coaxTest, meterMode, meterPlace, meterRead, meterSocket, swrRead } from './station/station-instruments';
import { type BestReception, measurementSeq, type ReceptionLogEntry, type StationEvent } from './station/station-log';
import { boardSwitch, connect, disconnect, faultClue, faultLocated, fuseAction, go, inspect, install, move, type PortRef, power, repair, seat } from './station/station-physical';
import { recordReceiver } from './station/station-record';
import { evaluateReceivers, onAirCycle, receiverInput } from './station/station-rx';
import { endTx, isPrepared, prepareTx, ptt, stepPower } from './station/station-tx';

export type { ActionResult, HamStationState } from './station/station-core';

export type HamAction =
  | { type: 'connect'; a: PortRef; b: PortRef }
  | { type: 'disconnect'; connectionId: string }
  | { type: 'seat'; connectionId: string }
  | { type: 'inspect'; targetId: string }
  | { type: 'repair'; faultId: string }
  | { type: 'fuse'; deviceId: string; op: 'pull' | 'inspect' | 'refit' }
  | { type: 'install'; spareId: string; replaces: string }
  | { type: 'move'; deviceId: string; location: HamLocationId }
  | { type: 'power'; deviceId: string; on: boolean }
  | { type: 'board.switch'; deviceId: string; on: boolean }
  | { type: 'go'; location: HamLocationId }
  | { type: 'antenna.place'; deviceId: string; place: AntennaPlace }
  | { type: 'radio.set'; deviceId: string; patch: Partial<RadioSettings> }
  | { type: 'radio.scan'; deviceId: string; on: boolean }
  | { type: 'radio.store'; deviceId: string; slot: number; name: string }
  | { type: 'radio.recall'; deviceId: string; slot: number }
  | { type: 'radio.vfo'; deviceId: string }
  | { type: 'radio.dmrChannel'; deviceId: string; index: number }
  | { type: 'ptt'; deviceId: string; intent: TxIntent; holdS?: number }
  | { type: 'pttRelease' }
  | { type: 'meter.mode'; mode: MeterMode }
  | { type: 'meter.socket'; socket: RedSocket }
  | ({ type: 'meter.place'; targetId: string } & MeterPlacement)
  | { type: 'meter.read' }
  | { type: 'swr.read'; deviceId: string }
  | { type: 'battery.read'; deviceId: string }
  | { type: 'rx.record'; deviceId: string; emitterId?: string }
  | { type: 'analyzer.calibrate'; referenceDeviceId: string | null; deviceId?: string }
  | { type: 'analyzer.sweep'; start: number; stop: number; points: number; deviceId?: string }
  | ({ type: 'antenna.adjust'; deviceId: string } & Partial<Pick<AntennaState, 'elementLengthsM' | 'orientation' | 'azDeg' | 'elDeg' | 'polAngleDeg'>>)
  | { type: 'coax.dcTest'; deviceId: string }
  | { type: 'build.add'; partId: string }
  | { type: 'build.remove'; deviceId: string }
  | { type: 'build.restore'; deviceId: string }
  | { type: 'build.cable'; a: PortRef; b: PortRef; coax?: { type?: CoaxTypeId; lengthM?: number }; withAdapters?: boolean }
  | { type: 'coax.set'; deviceId: string; coaxType?: CoaxTypeId; lengthM?: number }
  | { type: 'packet.config'; patch: { audio?: Partial<PacketAudioConfig>; station?: Partial<PacketStationConfig> } }
  | { type: 'packet.connect' }
  | { type: 'packet.send'; text: string; ui?: boolean }
  | { type: 'packet.disconnect' }
  | { type: 'packet.injectCorruption' }
  | { type: 'worksheet.answer'; id: string; values: WorksheetValues }
  | { type: 'decision'; id: string; choice: string }
  | { type: 'hint'; objectiveId: string }
  | { type: 'log.note'; text: string };

export interface HamManagerOptions {
  nowS?: number;
  geometry?: SatelliteGeometryProvider | null;
  /** Called after every tick and every successful action */
  onUpdate?: (stateVersion: number, nowS: number) => void;
}

export interface ReceptionQuery {
  deviceId?: string;
  sinceRevision?: number;
  minIntelligibility?: number;
  /** Only receptions logged after the first occurrence of this event */
  afterEvent?: string;
}

export interface MeasurementFilter {
  instrument?: HamMeasurement['instrument'];
  quantity?: string;
  placement?: Record<string, string>;
  underLoad?: boolean;
  sinceRevision?: number;
  afterEvent?: string;
}

const NO_HINT_BRIEF = 'Open the Logbook at the bottom of the bench. Its front page is the Mission Brief; reading it ticks this off.';
const NO_HINT_GENERIC = 'Open the Logbook and read this task on the checklist: each line under it says what still has to happen.';

export class HamStationManager {
  private static instance_: HamStationManager | null = null;
  readonly config: HamStationConfig;
  protected core_: StationCore;
  private readonly onUpdate_?: (stateVersion: number, nowS: number) => void;
  private readonly lastLogged_: Map<string, number> = new Map();

  protected constructor(config: HamStationConfig, opts: HamManagerOptions = {}) {
    this.config = config;
    this.onUpdate_ = opts.onUpdate;
    this.core_ = new StationCore(config, opts.nowS ?? 0, opts.geometry ?? null);
    this.refreshGeometry_();
    evaluateReceivers(this.core_, 0, this.lastLogged_);
  }

  // ---- singleton ----

  static initialize(config: HamStationConfig, opts: HamManagerOptions = {}): HamStationManager {
    HamStationManager.instance_ = new HamStationManager(config, opts);

    return HamStationManager.instance_;
  }

  static getInstance(): HamStationManager {
    if (!HamStationManager.instance_) throw new Error('HamStationManager is not initialized');

    return HamStationManager.instance_;
  }

  static isInitialized(): boolean {
    return HamStationManager.instance_ !== null;
  }

  static destroy(): void {
    HamStationManager.instance_ = null;
  }

  /** A standalone manager (not the singleton) for headless tests */
  static createForTest(config: HamStationConfig, opts: HamManagerOptions = {}): HamStationManager {
    return new HamStationManager(config, opts);
  }

  // ---- time ----

  tick(nowS: number): void {
    const s = this.core_.state;
    const dt = nowS - s.nowS;
    if (!(dt > 0)) return;
    s.nowS = nowS;
    this.refreshGeometry_();
    stepPower(this.core_, dt);
    this.armNetOutage_();
    const scan = this.config.channelScan;
    if (scan) {
      const r = this.radio(scan.receiver);
      if (r?.scanSinceS !== undefined && nowS - r.scanSinceS >= 1.8) {
        const reading = this.receiveEngineReading(scan.receiver);
        if (reading && !reading.squelchOpen) this.stepChannel_(scan.receiver, true);
      }
    }
    s.air.push(...this.core_.ops.tick(nowS));
    this.core_.reconcileFaults();
    evaluateReceivers(this.core_, dt, this.lastLogged_);
    this.changed_();
  }

  /** Progress-gated net outage (config `net.outage.afterEvent`): arm it once its event is logged */
  private armNetOutage_(): void {
    const net = this.core_.ops.net;
    const gate = this.config.net?.outage.afterEvent;
    if (!net || !gate || !net.outageAwaitingArm) return;
    const sinceS = gate.since ? this.firstEvent(gate.since)?.tS : -Infinity;
    if (sinceS === undefined) return;
    const hit = this.events(gate.event).find((e) => e.tS >= sinceS);
    if (hit) net.armOutage(hit.tS + (gate.delayS ?? 0));
  }

  private refreshGeometry_(): void {
    const sat = this.config.satellite;
    if (!sat || !this.core_.geometry) return;
    this.core_.ops.setGeometry(this.core_.geometry(sat.satelliteNoradId, this.core_.state.nowS));
  }

  private changed_(): void {
    this.core_.state.stateVersion += 1;
    this.onUpdate_?.(this.core_.state.stateVersion, this.core_.state.nowS);
  }

  // ---- actions ----

  act(action: HamAction): ActionResult {
    const res = this.dispatch_(action);
    if (res.ok) {
      this.core_.reconcileFaults();
      evaluateReceivers(this.core_, 0, this.lastLogged_);
      this.changed_();
    }

    return res;
  }

  private dispatch_(a: HamAction): ActionResult {
    const c = this.core_;
    switch (a.type) {
      case 'connect':
        return connect(c, a.a, a.b);
      case 'disconnect':
        return disconnect(c, a.connectionId);
      case 'seat':
        return seat(c, a.connectionId);
      case 'inspect':
        return inspect(c, a.targetId);
      case 'repair':
        return repair(c, a.faultId);
      case 'fuse':
        return fuseAction(c, a.deviceId, a.op);
      case 'install':
        return install(c, a.spareId, a.replaces);
      case 'move':
        return move(c, a.deviceId, a.location);
      case 'power':
        return power(c, a.deviceId, a.on);
      case 'board.switch':
        return boardSwitch(c, a.deviceId, a.on);
      case 'go':
        return go(c, a.location);
      case 'radio.scan':
        return this.stepChannel_(a.deviceId, a.on);
      case 'radio.set':
      case 'radio.store':
      case 'radio.recall':
      case 'radio.vfo':
      case 'radio.dmrChannel':
        return this.radio_(a);
      case 'ptt':
        return ptt(c, a.deviceId, a.intent, a.holdS);
      case 'pttRelease':
        if (!c.state.keyed) return refuse('Nothing is keyed.', 'not-keyed');
        endTx(c, false);
        return done('PTT released.');
      case 'meter.mode':
        return meterMode(c, a.mode);
      case 'meter.socket':
        return meterSocket(c, a.socket);
      case 'meter.place':
        return meterPlace(c, a.targetId, { red: a.red, black: a.black, series: a.series, seriesReversed: a.seriesReversed });
      case 'meter.read':
        return meterRead(c);
      case 'swr.read':
        return swrRead(c, a.deviceId);
      case 'battery.read':
        return batteryRead(c, a.deviceId);
      case 'rx.record':
        return recordReceiver(c, a.deviceId, a.emitterId);
      case 'analyzer.calibrate':
        return analyzerCalibrate(c, a.referenceDeviceId, a.deviceId);
      case 'analyzer.sweep':
        return analyzerRun(c, a.start, a.stop, a.points, a.deviceId);
      case 'antenna.place':
        return this.placeAntenna_(a.deviceId, a.place);
      case 'antenna.adjust':
        return this.adjustAntenna_(a);
      case 'coax.dcTest':
        return coaxTest(c, a.deviceId);
      case 'build.add':
        return buildAdd(c, a.partId);
      case 'build.remove':
        return buildRemove(c, a.deviceId);
      case 'build.restore':
        return buildRestore(c, a.deviceId);
      case 'build.cable':
        return buildCable(c, a.a, a.b, a.coax, a.withAdapters);
      case 'coax.set':
        return coaxSet(c, a.deviceId, a.coaxType, a.lengthM);
      case 'packet.config':
      case 'packet.connect':
      case 'packet.send':
      case 'packet.disconnect':
      case 'packet.injectCorruption':
        return this.packet_(a);
      case 'worksheet.answer':
        return this.answer_(a.id, a.values);
      case 'decision':
        if (a.id === 'usb-driver' && a.choice === this.config.driverRequired?.receiver) c.state.driverInstalled = true;
        c.event(`decision:${a.id}`, { choice: a.choice });
        return done('Noted.');
      case 'hint':
        return this.hint_(a.objectiveId);
      case 'log.note':
        c.log.state.notes.push({ tS: c.state.nowS, text: a.text });
        return done('Logged.');
      default:
        return refuse('Unknown action.', 'unknown-action');
    }
  }

  /** Reveal the next hint stage for an objective (the last stage repeats) and log hint:<id>:<n> */
  private hint_(objectiveId: string): ActionResult {
    const c = this.core_;
    const cfg = this.config.hints?.[objectiveId];
    const stages = cfg === undefined ? [] : Array.isArray(cfg) ? cfg : [cfg];
    const asked = this.events(`hint:${objectiveId}`).length;
    const n = stages.length > 0 ? Math.min(asked + 1, stages.length) : asked + 1;
    c.event(`hint:${objectiveId}`);
    c.event(`hint:${objectiveId}:${n}`);
    if (stages.length === 0) {
      // Never an empty answer: the brief objective is the same in every Technician scenario, others get a pointer to the checklist
      const text = objectiveId === 'review-mission-brief' ? NO_HINT_BRIEF : NO_HINT_GENERIC;

      return done(text, { stage: 1, of: 1, texts: [text] });
    }
    const texts = stages.slice(0, n);

    return done(texts[n - 1], { stage: n, of: stages.length, texts });
  }

  private stepChannel_(deviceId: string, on: boolean): ActionResult {
    const r = this.radio(deviceId);
    if (this.config.channelScan?.receiver !== deviceId || !r || r.memories.length < 2 || r.squelch === 0) return refuse('Store two channels and set squelch above zero.', 'scan');
    if (!on) return this.radio_({ type: 'radio.set', deviceId, patch: { scanSinceS: undefined } });
    const index = r.memories.findIndex((ch) => ch.slot === r.activeMemory);
    const next = r.memories[(index + 1) % r.memories.length];
    const result = this.radio_({ type: 'radio.recall', deviceId, slot: next.slot }, true);
    if (!result.ok) return result;
    if (r.scanSinceS === undefined) this.core_.event(`scan:${deviceId}`);
    return this.radio_({ type: 'radio.set', deviceId, patch: { scanSinceS: this.nowS } });
  }

  private radio_(a: Extract<HamAction, { type: 'radio.set' | 'radio.store' | 'radio.recall' | 'radio.vfo' | 'radio.dmrChannel' }>, scanHop = false): ActionResult {
    const c = this.core_;
    const away = c.reachable(a.deviceId);
    if (away) return away;
    const d = c.inService(a.deviceId);
    const profile = profileOf(d);
    if (!d?.radio || !profile) return refuse(`${d?.label ?? a.deviceId} has no radio controls.`, 'not-a-radio');
    if (c.state.keyed?.deviceId === a.deviceId) return refuse('Release the PTT before changing settings.', 'keyed');
    const cur = d.radio;
    let next: RadioSettings;
    if (a.type === 'radio.vfo') {
      next = returnToVfo(cur);
    } else {
      const r =
        a.type === 'radio.set'
          ? applySetting(profile, cur, a.patch)
          : a.type === 'radio.store'
            ? storeMemory(cur, a.slot, a.name, profile)
            : a.type === 'radio.recall'
              ? recallMemory(cur, a.slot)
              : selectDmrChannel(profile, cur, a.index);
      if (!r.ok) return refuse(r.refusal ?? 'The radio refused that setting.', 'radio');
      next = r.settings;
    }
    // At full span the center spike can hold squelch open even during a quiet interval.
    // A narrow view lets the engine offset the tuner away from the selected channel.
    if (a.type === 'radio.recall' && this.config.channelScan?.receiver === a.deviceId) {
      next.spanHz = Math.min(next.spanHz, 500_000);
      next.displayCenterHz = undefined;
    }
    if (next.scanSinceS !== undefined && (a.type !== 'radio.set' || a.patch.vfoMHz !== undefined || next.squelch === 0)) delete next.scanSinceS;
    d.radio = next;
    c.bump();
    if (a.type === 'radio.store') {
      if (a.deviceId === this.config.channelScan?.receiver) c.state.channelStartS ??= this.nowS;
      c.event(`radio:store:${a.deviceId}`, { slot: a.slot });
    } else if (a.type === 'radio.recall' && !scanHop) {
      c.event(`radio:recall:${a.deviceId}`, { slot: a.slot });
    }

    return done('Radio updated.', { settings: next });
  }

  private placeAntenna_(deviceId: string, place: AntennaPlace): ActionResult {
    const c = this.core_;
    const away = c.reachable(deviceId);
    if (away) return away;
    const d = c.inService(deviceId);
    if (!d?.antenna) return refuse(`${deviceId} is not an antenna.`, 'not-antenna');
    if (c.state.keyed) return refuse('Never touch an antenna while a transmitter is keyed.', 'keyed');
    if (!(place in PLACE_LOSS_DB)) return refuse('There is no such place for an antenna.', 'unknown-place');
    d.antenna.place = place;
    c.bump();
    c.event(`place:${deviceId}:${place}`);
    const where = { bench: 'on the bench', sill: 'on the window sill', mast: 'up the mast' }[place];

    return done(`Put the ${d.label} ${where}.`, { place });
  }

  private adjustAntenna_(a: Extract<HamAction, { type: 'antenna.adjust' }>): ActionResult {
    const c = this.core_;
    const away = c.reachable(a.deviceId);
    if (away) return away;
    const ant = c.inService(a.deviceId)?.antenna;
    if (!ant) return refuse(`${a.deviceId} is not an antenna.`, 'not-antenna');
    if (c.state.keyed) return refuse('Never touch an antenna while a transmitter is keyed.', 'keyed');
    if (a.elementLengthsM) {
      if (ant.kind !== 'adjustable-dipole') return refuse('This antenna has no adjustable elements.', 'fixed');
      if (a.elementLengthsM.some((l) => !(l > 0.05 && l < 6))) return refuse('Element lengths must be between 0.05 m and 6 m.', 'bad-length');
      ant.elementLengthsM = [a.elementLengthsM[0], a.elementLengthsM[1]];
    }
    if (a.orientation) ant.orientation = a.orientation;
    if (a.azDeg !== undefined) ant.azDeg = ((a.azDeg % 360) + 360) % 360;
    if (a.elDeg !== undefined) ant.elDeg = Math.max(0, Math.min(90, a.elDeg));
    if (a.polAngleDeg !== undefined) ant.polAngleDeg = a.polAngleDeg;
    c.bump();
    c.event(`adjust:${a.deviceId}`);

    return done('Antenna adjusted.', { antenna: { ...ant } });
  }

  private packet_(a: Extract<HamAction, { type: `packet.${string}` }>): ActionResult {
    const c = this.core_;
    const pk = c.ops.packet;
    const radioId = this.config.packet?.radioId;
    if (!pk || !radioId) return refuse('There is no packet station here.', 'no-packet');
    if (a.type === 'packet.config') {
      if (a.patch.audio) pk.setAudio(a.patch.audio);
      if (a.patch.station) pk.setStation(a.patch.station);
      c.bump();
      return done('Packet settings saved.');
    }
    if (a.type === 'packet.injectCorruption') {
      pk.corruptNextFrame();
      c.event('packet:injectCorruption');
      return done('The next frame will be corrupted.');
    }
    const prep = prepareTx(c, radioId, { kind: 'test' });
    if (!isPrepared(prep)) return prep;
    const ctx: PacketRadioCtx = { freqHz: prep.emission.freqHz, erpDbm: prep.emission.erpDbm, position: prep.emission.position };
    const nowS = c.state.nowS;
    const res =
      a.type === 'packet.connect'
        ? pk.connect(nowS, ctx)
        : a.type === 'packet.disconnect'
          ? pk.disconnect(nowS, ctx)
          : a.type === 'packet.send' && a.ui
            ? pk.sendUi(a.text, nowS, ctx)
            : pk.sendText(a.type === 'packet.send' ? a.text : '', nowS, ctx);
    if (!res.rf) {
      c.event('packet:no-rf', { reason: res.reason ?? null });
      return refuse(res.reason ?? 'Nothing went out over the air.', 'packet');
    }
    c.state.air.push(...res.emissions);
    const frameEndS = Math.max(...res.emissions.map((e) => e.endS ?? nowS));
    c.state.pktKey = { radioId, untilS: Math.max(frameEndS, nowS + 0.5) };
    c.event(`packet:${a.type.slice(7)}`);
    if (pk.getAudio().systemSoundsToInterface) {
      // A notification sound routed to the interface goes out over the air
      const chime = pk.playSystemSound(nowS);
      if (chime.rf) {
        c.state.air.push(...chime.emissions);
        c.event('packet:chime');
      }
    }

    return done(res.reason ?? 'Frame sent.', { emissions: res.emissions.length });
  }

  private answer_(id: string, values: WorksheetValues): ActionResult {
    const c = this.core_;
    const ws: Worksheet | undefined = this.config.worksheets.find((w) => w.id === id);
    if (!ws) return refuse('There is no such worksheet.', 'unknown-worksheet');
    const rec = (c.state.worksheets[id] ??= { attempts: 0, correct: false });
    rec.attempts += 1;
    const wrong: string[] = [];
    const parts: string[] = [];
    for (const f of ws.fields) {
      const v = values[f.id];
      let ok = false;
      if (f.kind === 'number') ok = typeof Number(v) === 'number' && Math.abs(Number(v) - Number(f.answer)) <= (f.tolerance ?? 0);
      else if (f.kind === 'choice') ok = String(v) === String(f.answer);
      else if (typeof f.answer === 'object') {
        const given = typeof v === 'object' ? v : {};
        const off = Object.entries(f.answer).flatMap(([k, want]) => (given[k] === want ? [] : [k]));
        ok = off.length === 0;
        parts.push(...off);
      }
      if (!ok) wrong.push(f.id);
    }
    if (wrong.length > 0) {
      c.event(`worksheet:${id}:wrong`, { fields: wrong.join(',') });
      const feedback = wrong.map((f) => ws.wrongFeedback?.[f]).filter(Boolean);

      const message = [feedback.length > 0 ? feedback.join(' ') : 'Not quite. Check your working.', ...(parts.length > 0 ? [`Look again at: ${parts.join(', ')}.`] : [])].join(' ');

      return { ok: true, message, data: { correct: false, wrongFields: wrong } };
    }
    rec.values = structuredClone(values);
    if (!rec.correct) {
      rec.correct = true;
      rec.correctAtS = c.state.nowS;
      c.event(`worksheet:${id}:correct`);
    }

    return done(ws.explanation, { correct: true });
  }

  // ---- queries ----

  get nowS(): number {
    return this.core_.state.nowS;
  }

  get revision(): number {
    return this.core_.state.revision;
  }

  get stateVersion(): number {
    return this.core_.state.stateVersion;
  }

  get location(): HamLocationId {
    return this.core_.state.location;
  }

  /** Audible receptions of an emitter (authored id or ops station id), newest last */
  getReception(emitterId: string, q: ReceptionQuery = {}): ReceptionLogEntry[] {
    const after = this.core_.log.afterSeq(q.afterEvent);
    if (after === null) return [];

    return this.core_.log.state.receptions.filter(
      (r) =>
        r.emitterId === emitterId &&
        r.seq > after &&
        (!q.deviceId || r.deviceId === q.deviceId) &&
        (q.sinceRevision === undefined || r.revision >= q.sinceRevision) &&
        r.intelligibility >= (q.minIntelligibility ?? 0)
    );
  }

  bestIntelligibility(emitterId: string, q: ReceptionQuery = {}): number {
    const after = this.core_.log.afterSeq(q.afterEvent);
    if (after === null) return 0;
    const best: BestReception[] = this.core_.log.state.best[emitterId] ?? [];
    let v = 0;
    for (const b of best) {
      if (b.seq <= after || (q.deviceId && b.deviceId !== q.deviceId) || (q.sinceRevision !== undefined && b.revision < q.sinceRevision)) continue;
      v = Math.max(v, b.intelligibility);
    }
    for (const r of this.getReception(emitterId, q)) v = Math.max(v, r.intelligibility);

    return v;
  }

  /** Latest per-tick reception results for a receiver (what it hears right now) */
  /** Make the receive engine the SDR's receiver: SNR, squelch and overload come from its readings, and a stopped engine hears nothing */
  setReceiveEngine(source: EngineReadingSource | null): void {
    this.core_.receiveEngine = source;
  }

  get driverInstalled(): boolean {
    return this.core_.state.driverInstalled === true;
  }

  get pendingDriver(): string | undefined {
    const id = this.config.driverRequired?.receiver;
    return id && !this.driverInstalled && this.energized(id) ? id : undefined;
  }

  /** Scanning starts on the first store. Scripted turns share the station clock with their captions. */
  channelOnAir(hz: number): boolean {
    const scan = this.config.channelScan;
    const cycle = scan?.intermittent[hz];
    if (scan && cycle) {
      const start = this.core_.state.channelStartS;
      if (start === undefined) return cycle.initiallyLive;
      return onAirCycle(this.nowS - start, scan.periodS, cycle.startS, cycle.endS - cycle.startS) !== null;
    }
    let scheduled = false;
    for (const e of this.config.emitters) {
      if (Math.round(e.freqMHz * 1e6) !== hz) continue;
      if (!e.schedule) return true;
      scheduled = true;
      const { periodS, offsetS, onS } = e.schedule;
      if (onAirCycle(this.nowS - (e.startS ?? 0), periodS, offsetS, onS) !== null) return true;
    }
    return !scheduled;
  }

  /** The receivers of this station are measured by the receive engine, not by the station's own list */
  get hasReceiveEngine(): boolean {
    return this.core_.receiveEngine !== null;
  }

  /** What the receive engine measures on this SDR now; null when it is stopped, unplugged or not this station's receiver */
  receiveEngineReading(deviceId: string): EngineReading | null {
    return this.core_.energized(deviceId) ? (this.core_.receiveEngine?.(deviceId) ?? null) : null;
  }

  liveReception(deviceId: string) {
    return this.core_.state.latest[deviceId] ?? [];
  }

  measurements(f: MeasurementFilter = {}): HamMeasurement[] {
    const after = this.core_.log.afterSeq(f.afterEvent);
    if (after === null) return [];

    return this.core_.log.state.measurements.filter(
      (m) =>
        measurementSeq(m) > after &&
        (!f.instrument || m.instrument === f.instrument) &&
        (!f.quantity || m.quantity === f.quantity) &&
        (f.underLoad === undefined || m.underLoad === f.underLoad) &&
        (f.sinceRevision === undefined || m.revision >= f.sinceRevision) &&
        Object.entries(f.placement ?? {}).every(([k, v]) => m.placement[k] === v)
    );
  }

  lastMeasurement(f: MeasurementFilter = {}): HamMeasurement | undefined {
    return this.measurements(f).at(-1);
  }

  /** Is this measurement still valid for the current station configuration? */
  isCurrent(m: HamMeasurement): boolean {
    return m.revision === this.core_.state.revision;
  }

  events(name: string): StationEvent[] {
    return this.core_.log.events(name);
  }

  eventsWithPrefix(prefix: string): StationEvent[] {
    return this.core_.log.eventsWithPrefix(prefix);
  }

  firstEvent(name: string): StationEvent | undefined {
    return this.core_.log.firstEvent(name);
  }

  /** Sequence number of the first `afterEvent` (0 when none given, null when it never happened) */
  afterSeq(afterEvent?: string): number | null {
    return this.core_.log.afterSeq(afterEvent);
  }

  contacts(): HamContactRecord[] {
    const o = this.core_.ops;

    return [...(o.qso?.getContacts() ?? []), ...(o.repeater?.getContacts() ?? []), ...(o.hf?.getContacts() ?? []), ...(o.sat?.getContacts() ?? [])];
  }

  /** Best contact with a remote id (most complete first) */
  contact(remoteId: string): HamContactRecord | undefined {
    const list = this.contacts().filter((x) => x.remoteId === remoteId || x.remoteCallsign === remoteId);
    list.sort((a, b) => Number(b.closed) - Number(a.closed) || b.exchanged.length - a.exchanged.length);

    return list[0];
  }

  isValidContact(c: HamContactRecord): boolean {
    const o = this.core_.ops;
    const mod = c.path === 'repeater' ? o.repeater : c.path === 'hf' ? o.hf : c.path === 'satellite' ? o.sat : o.qso;

    return mod?.isValidContact(c.id) ?? false;
  }

  repeaterLog() {
    return this.core_.ops.repeater?.getAccessLog() ?? [];
  }

  dmrLog() {
    return this.core_.ops.dmr?.getAccessLog() ?? [];
  }

  dmrState() {
    return this.core_.ops.dmr?.getState();
  }

  packetState(): PacketState | undefined {
    return this.core_.ops.packet?.getState();
  }

  satelliteState() {
    return this.core_.ops.sat?.getState();
  }

  netState() {
    return this.core_.ops.net?.getState();
  }

  netAttempts() {
    return this.core_.ops.net?.getAttempts() ?? [];
  }

  qsoNotes() {
    return this.core_.ops.qso?.getNotes() ?? [];
  }

  listenedBeforeFirstCall(minS = 10): boolean {
    return this.core_.ops.qso?.listenedBeforeFirstCall(minS) ?? false;
  }

  /** Simulated seconds a powered radio monitored this frequency while no authored traffic was on it */
  clearMonitoredFor(freqMHz: number): number {
    return this.core_.ops.qso?.clearMonitoredFor(freqMHz) ?? 0;
  }

  /** What the remote station reported about each voice test transmission */
  audioReports() {
    return this.core_.ops.qso?.getAudioReports() ?? [];
  }

  /** Simulated seconds a powered radio has monitored this frequency */
  monitoredFor(freqMHz: number): number {
    return this.core_.ops.qso?.monitoredFor(freqMHz) ?? 0;
  }

  device(id: string): Readonly<DeviceRuntime> | undefined {
    return this.core_.device(id);
  }

  /** Devices the player added on a build bench (parts, cables and the adapters made for them) */
  built(): readonly Readonly<BuiltDevice>[] {
    return this.core_.state.built ?? [];
  }

  /** True when build mode may not remove or re-cut this device */
  isLocked(deviceId: string): boolean {
    return lockedIds(this.core_).has(deviceId);
  }

  /** Authored devices the player has put on the shelf (build benches) */
  stowed(): string[] {
    return stowedIds(this.core_);
  }

  /** Shelf stock left of a build part */
  /** Why a new cable between two ports cannot come from the shelf's adapters, or null */
  cableShortfall(a: PortDef, b: PortDef): string | null {
    return cableShortfall(this.core_, a, b);
  }

  /** Shelf adapters (by name) a new cable between these ports would be fitted with */
  cableAdapters(a: PortDef, b: PortDef): string[] {
    return cableAdapterLabels(this.core_, a, b);
  }

  partsLeft(partId: string): number {
    return partsLeft(this.core_, partId);
  }

  devices(): Readonly<DeviceRuntime>[] {
    return Object.values(this.core_.state.devices);
  }

  radio(deviceId: string): Readonly<RadioSettings> | undefined {
    return this.core_.inService(deviceId)?.radio;
  }

  energized(deviceId: string): boolean {
    return this.core_.energized(deviceId);
  }

  connection(id: string) {
    return this.core_.state.connections.find((c) => c.id === id);
  }

  connections() {
    return this.core_.state.connections;
  }

  connectionAt(deviceId: string, portId: string) {
    return this.core_.state.connections.find((c) => (c.a.deviceId === deviceId && c.a.portId === portId) || (c.b.deviceId === deviceId && c.b.portId === portId));
  }

  ports(deviceId: string) {
    return this.core_.ports[deviceId] ?? [];
  }

  faults() {
    return this.core_.state.faults;
  }

  /** Has the meter located this fault (so Repair is on offer)? */
  faultLocated(f: FaultRuntime): boolean {
    return faultLocated(this.core_, f);
  }

  /** The clue inspect shows for this fault right now */
  faultClue(f: FaultRuntime): string {
    return faultClue(this.core_, f);
  }

  faultCleared(id: string): boolean {
    return this.core_.state.faults.find((f) => f.id === id)?.cleared ?? false;
  }

  dcSystem(id: string) {
    return this.core_.dcSystems.get(id);
  }

  board(id: string) {
    return this.core_.boards.get(id);
  }

  /** The most recent analyzer sweep, if any (survives panel remounts) */
  lastSweep() {
    return this.core_.lastSweep;
  }

  /** Live meter mode, red-lead socket, placement and target (not the construction-time snapshot) */
  meterState() {
    return { ...this.core_.meter.state, targetId: this.core_.state.meter.targetId };
  }

  keyed() {
    return this.core_.state.keyed;
  }

  rfPath(deviceId: string, freqMHz: number, portId = 'ant') {
    return this.core_.path(deviceId, freqMHz, portId);
  }

  /** Antenna connected or not, and the receiver's own in-filter noise (dBm), for the meter when no signal result exists */
  receiverInput(deviceId: string) {
    return receiverInput(this.core_, deviceId);
  }

  energy(): { totalWh: number; remainingWh: number; reserveWh: number; satisfied: boolean } | null {
    const plan = this.config.energyPlan;
    const dc = plan ? this.core_.dcSystems.get(plan.dcDeviceId) : undefined;
    if (!plan || !dc) return null;
    const b = dc.state.battery;

    return { totalWh: b.capacityWh, remainingWh: b.energyWh, reserveWh: plan.reserveWh, satisfied: b.energyWh >= plan.reserveWh };
  }

  worksheet(id: string) {
    return this.core_.state.worksheets[id];
  }

  /** The job tags on the parts, saved with the station; the tag store writes in this record */
  jobTagRecord(): Record<string, string> {
    return (this.core_.state.jobTags ??= {});
  }

  /** What this radio's speaker said, oldest first */
  heardOn(deviceId: string) {
    return (this.core_.state.heard ?? []).filter((x) => x.deviceId === deviceId);
  }

  transcripts() {
    return this.core_.state.transcripts;
  }

  notes() {
    return this.core_.log.state.notes;
  }

  spectrum(deviceId: string): Float32Array | undefined {
    return this.core_.spectrum.get(deviceId);
  }

  resetCount(dcId: string): number {
    return this.core_.state.resetCounts[dcId] ?? 0;
  }

  // ---- persistence ----

  getState(): HamStationState {
    return this.core_.snapshot();
  }

  restoreState(s: HamStationState): boolean {
    if (!s || s.schema !== HAM_STATION_SCHEMA) return false;
    this.core_.restore(s);
    // A legacy noise-bench checkpoint may have been saved while the operator was keyed.
    if (this.config.receiveOnly) {
      const restored = this.core_.state;
      const activeId = restored.keyed?.emission.id;
      restored.air = restored.air.filter((emission) => emission.id !== activeId);
      restored.keyed = null;
      restored.pktKey = null;
    }
    // Migrate once. Saves predating USB setup may already be through the trace worksheet.
    const state = this.core_.state;
    const driver = this.config.driverRequired;
    if (driver && state.driverInstalled === undefined) {
      state.driverInstalled =
        state.worksheets[driver.legacyWorksheet]?.correct === true || this.events('decision:usb-driver').some((event) => event.data?.choice === driver.receiver);
    }
    // A save from before the values were kept: the accepted sheet can only have had the right ones
    for (const ws of this.config.worksheets) {
      const rec = state.worksheets[ws.id];
      if (rec?.correct) rec.values ??= Object.fromEntries(ws.fields.map((f) => [f.id, structuredClone(f.answer)]));
    }
    const scan = this.config.channelScan;
    if (scan && state.channelStartS === undefined) {
      const first = this.firstEvent(`radio:store:${scan.receiver}`);
      if (first || this.radio(scan.receiver)?.memories.length) state.channelStartS = first?.tS ?? state.nowS;
    }
    this.lastLogged_.clear();
    evaluateReceivers(this.core_, 0, this.lastLogged_);
    this.changed_();

    return true;
  }
}
