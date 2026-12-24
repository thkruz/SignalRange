/**
 * @file Payload session
 * @description A simulated spacecraft (KLSAT) and its ground system (KLGS), running
 * in this page and joined by the ground station's modeled radio link. No server.
 *
 * The game loads it through payload-session-api.ts, which also says what it can do. The ground system keeps its
 * files in one store for the whole page, so only one session can be open at a time.
 */

import { loadFiles, mkdirSync, readFileSync, rmSync, saveFiles, writeFileSync } from '@klgs/host/fs';
import type { CommandRecord, View } from '@klgs/mission/api';
import { buildEnduranceSchedule, type ScheduleEvent } from '@klgs/passes';
import { acceptFlight, GROUND_TICK_MS, tickGround } from '@klgs/server/flightLink';
import { type FlightLink, Ground } from '@klgs/server/ground';
import testTargetUrl from '@klsat/assets/test-pattern.jpg';
import { Equipment, FlightCore, MemoryImageStore, MemoryStore, Mode, scidOf, trainingKeys } from '@klsat/core';
import { bundledProfile, Craft, restoreSession, type Session, saveSession } from '@klsat/craft';
import type { OpenPayloadSession, PayloadCommand, PayloadSession, PayloadSessionOptions, PayloadView, SavedPayloadSession } from '../payload-session-api';
import { fromBase64, isLeftOut, type PackedFiles, packFiles, toBase64, unpackFiles } from './pack-files';

const CRAFT = 'klsat-2';
const TARGET = 'sim';
/** The craft's own step. A ground tick is a whole number of these. */
const CRAFT_STEP_MS = 50;
const SCHEDULE_FILE = '/schedules/plan.json';
/** Slower between passes, up to this long before a rise. */
const GROUND_WAIT_TICK_MS = 1000;
const RISE_MARGIN_MS = 30_000;
/** Small, because every checkpoint holds copies of the plan. The ground track in it gets coarser, passes and eclipses do not. */
const PLAN_BYTES = 12_000;
const COMMAND_LIMIT_MS = 120_000;

type SceneOptions = PayloadSessionOptions & { scene: Uint8Array };

interface SavedState {
  random: number;
  craft: Session;
  /** What the flight computer keeps through a restart. */
  values: [string, string][];
  /** Null for a picture of the scene. */
  pictures: { jpeg: string | null; capturedUtcMs: number }[];
  ground: PackedFiles;
}

/** Random numbers that go on from where a saved session stopped. */
class Draws {
  constructor(public state: number) {}

  readonly next = (): number => {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let z = this.state;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };

  readonly bytes = (size: number): Uint8Array => Uint8Array.from({ length: size }, () => Math.floor(this.next() * 256));
}

const isSame = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, i) => byte === b[i]);

class PageSession implements PayloadSession {
  /** Messages under way in this step, in order. */
  private readonly queue_: (() => void)[] = [];
  private readonly console_ = {};
  private readonly draws_: Draws;
  private readonly startUtcMs_: number;
  private readonly scene_: Uint8Array;
  private elapsedMs_: number;
  /** The next rise or set, and when. Looked up again once it has passed. */
  private nextPassAtMs_ = 0;
  private isRiseNext_ = false;
  private readonly ground_: Ground;
  private readonly craft_: Craft;
  private readonly core_: FlightCore;
  private readonly store_: MemoryStore;
  private readonly pictures_ = new MemoryImageStore();

  static async open(options: SceneOptions): Promise<PageSession> {
    const session = new PageSession(options);
    await session.connect_(!options.saved);
    return session;
  }

  private constructor(options: SceneOptions) {
    const { startUtcMs } = options;
    this.startUtcMs_ = startUtcMs;
    this.scene_ = options.scene;
    const saved = options.saved?.state as SavedState | undefined;
    this.elapsedMs_ = options.saved?.elapsedMs ?? 0;
    this.draws_ = new Draws(saved?.random ?? options.seed);
    const clock = { monoMs: () => this.elapsedMs_, utcMs: () => startUtcMs + this.elapsedMs_ };

    const savedPictures = (saved?.pictures ?? []).map(({ jpeg, capturedUtcMs }) => ({ jpeg: jpeg === null ? options.scene : fromBase64(jpeg), capturedUtcMs }));
    loadFiles(saved ? unpackFiles(saved.ground, [options.scene, ...savedPictures.map((picture) => picture.jpeg)]) : { files: [], folders: [] });
    if (!saved) {
      const plan = buildEnduranceSchedule({ missionId: 'plan', startMs: startUtcMs, hours: options.hours, station: options.station, maxBytes: PLAN_BYTES });
      mkdirSync('/schedules', { recursive: true });
      writeFileSync(SCHEDULE_FILE, JSON.stringify(plan.schedule));
      writeFileSync(SCHEDULE_FILE.replace('.json', '.meta.json'), JSON.stringify(plan.meta));
    }
    this.ground_ = new Ground({
      sessionsDir: '/sessions',
      schedulesDir: '/schedules',
      scheduleFile: SCHEDULE_FILE,
      port: 0,
      hosts: [],
      ootkVersion: 'page',
      now: clock.utcMs,
      clock: clock.monoMs,
      random: this.draws_.next,
      randomBytes: this.draws_.bytes,
      newSession: !saved,
      listenS: 0,
    });

    const profile = bundledProfile(CRAFT);
    if (!profile) {
      throw new Error(`No spacecraft profile ${CRAFT}`);
    }
    this.craft_ = new Craft(profile, clock, () => this.core_.missionUtcMs(), {
      pictures: (view, done) => done({ jpeg: options.camera && view ? options.camera(view) : options.scene.slice() }),
    });
    this.store_ = new MemoryStore(saved?.values ?? []);
    // In order: the store numbers them again from 1
    for (const picture of savedPictures) {
      this.pictures_.save(picture.jpeg, picture.capturedUtcMs);
    }

    const groundEnd: FlightLink = {
      send: (data: string | Uint8Array) => {
        const sent = typeof data === 'string' ? data : data.slice();
        this.queue_.push(() => (typeof sent === 'string' ? this.core_.onText(sent) : this.core_.onBinary(sent)));
      },
      close: (_code: number, reason: string) => {
        throw new Error(`The ground system refused the spacecraft: ${reason}`);
      },
    } as FlightLink;
    const receiver = acceptFlight(this.ground_, groundEnd);
    const sink = {
      sendText: (text: string) => {
        this.queue_.push(() => receiver.text(text));
      },
      sendBinary: (data: Uint8Array) => {
        const sent = data.slice();
        this.queue_.push(() => receiver.binary(sent));
      },
      backlog: () => 0,
    };
    const scid = scidOf(CRAFT);
    this.core_ = new FlightCore(
      this.craft_.config({ target: TARGET, device: { manufacturer: 'KLSAT', model: 'Simulator' }, link: { scid, keys: trainingKeys(scid), allowReset: true } }),
      { clock, sink, store: this.store_, images: this.pictures_, log: () => undefined, ...this.craft_.providers }
    );
    if (saved) {
      restoreSession(this.core_, this.craft_, saved.craft);
    } else if (options.isAwake) {
      const state = this.core_.save();
      this.core_.restore({ ...state, plain: { ...state.plain, mode: Mode.NOMINAL } });
      this.craft_.vehicle.setEquipment(Equipment.CAMERA_COVER, Equipment.COVER_CLOSED);
    }
  }

  private async connect_(isNew: boolean): Promise<void> {
    await this.ground_.restoreHistory();
    this.ground_.startLinks();
    this.ground_.consoleOpen(this.console_, 'FLIGHT');
    this.core_.sendHello();
    this.core_.linkOpened({});
    this.deliver_();
    if (isNew) {
      this.ground_.sendSchedule(TARGET);
      this.deliver_();
    }
  }

  get elapsedMs(): number {
    return this.elapsedMs_;
  }

  advanceTo(elapsedMs: number, budgetMs = Number.POSITIVE_INFINITY): boolean {
    const started = performance.now();
    while (this.elapsedMs_ + CRAFT_STEP_MS <= elapsedMs) {
      this.step_();
      if (performance.now() - started > budgetMs) {
        return this.elapsedMs_ + CRAFT_STEP_MS > elapsedMs;
      }
    }
    return true;
  }

  runUntil(done: () => boolean, limitMs: number): boolean {
    const end = this.elapsedMs_ + limitMs;
    while (this.elapsedMs_ < end) {
      this.step_();
      if (this.elapsedMs_ % GROUND_TICK_MS === 0 && done()) {
        return true;
      }
    }
    return false;
  }

  private step_(): void {
    this.elapsedMs_ += CRAFT_STEP_MS;
    this.core_.tick(this.elapsedMs_);
    this.deliver_();
    if (this.elapsedMs_ % (this.isWaiting_() ? GROUND_WAIT_TICK_MS : GROUND_TICK_MS) === 0) {
      tickGround(this.ground_);
      this.deliver_();
    }
  }

  /** Well before the next rise: nothing to receive, and working out the link costs the most time. */
  private isWaiting_(): boolean {
    if (this.elapsedMs_ >= this.nextPassAtMs_) {
      const next = this.nextPass_((this.ground_.snapshot('operator', 0, 'FLIGHT').view as View).schedule?.events ?? []);
      this.isRiseNext_ = next?.kind === 'rise';
      this.nextPassAtMs_ = next ? this.elapsedMs_ + next.inS * 1000 : this.elapsedMs_ + RISE_MARGIN_MS;
    }
    return this.isRiseNext_ && this.nextPassAtMs_ - this.elapsedMs_ > RISE_MARGIN_MS;
  }

  private deliver_(): void {
    for (let message = this.queue_.shift(); message; message = this.queue_.shift()) {
      message();
    }
  }

  send(command: PayloadCommand): boolean {
    const record = this.issue_(command);
    return record !== null && record.stage !== 'refused';
  }

  private issue_(command: PayloadCommand): CommandRecord | null {
    const record = this.ground_.command('operator', { type: 'command', ...command, confirmed: true } as never, { position: 'FLIGHT' });
    this.deliver_();
    return record;
  }

  sendAndWait(command: PayloadCommand): boolean {
    const record = this.issue_(command);
    if (!record) {
      return false;
    }
    this.runUntil(() => !['sent', 'accepted'].includes(record.stage), COMMAND_LIMIT_MS);
    return record.stage === 'completed';
  }

  view(): PayloadView {
    const view = this.ground_.snapshot('operator', 0, 'FLIGHT').view as View;
    return {
      utcMs: this.startUtcMs_ + this.elapsedMs_,
      mode: view.mode,
      radio: view.radio?.state ?? null,
      elevationDeg: view.radio?.dish?.elDeg ?? null,
      azimuthDeg: view.radio?.dish?.azDeg ?? null,
      isInContact: view.contact === 'YES' && view.contactFresh,
      isStale: view.stale,
      cover: view.equipment?.cameraCover ?? null,
      pointing: this.pointing_(view),
      nextPass: this.nextPass_(view.schedule?.events ?? []),
      refuseReason: view.refuseReason,
      commands: view.commands.map((record) => ({ ...record, answer: record.payloadText ?? null })),
      images: view.images,
      listed: view.imageCatalog.filter((image) => image.onBoard).map((image) => ({ imageId: image.imageId, lengthBytes: image.length, capturedUtcMs: image.capturedUtcMs })),
    };
  }

  private pointing_({ autonomy, readingAges }: View): PayloadView['pointing'] {
    const age = readingAges?.autonomy;
    return autonomy?.pointing && age ? { target: autonomy.pointing, angleDeg: autonomy.nadirAngleDeg, atMs: this.startUtcMs_ + this.elapsedMs_ - age.ageMs } : null;
  }

  private nextPass_(events: { tS: number; kind: string }[]): PayloadView['nextPass'] {
    const kinds: Partial<Record<string, 'rise' | 'set'>> = { AOS: 'rise', LOS: 'set' } satisfies Partial<Record<ScheduleEvent['kind'], 'rise' | 'set'>>;
    const next = events.find((event) => kinds[event.kind] && event.tS * 1000 > this.elapsedMs_);
    const kind = next && kinds[next.kind];
    return kind ? { kind, inS: next.tS - this.elapsedMs_ / 1000 } : null;
  }

  picture(imageId: number): Uint8Array | null {
    const file = this.ground_.imageFile(TARGET, imageId);
    return file ? readFileSync(file) : null;
  }

  save(): SavedPayloadSession {
    this.ground_.close();
    const files = saveFiles();
    // Nothing reads these logs again, and a long mission would make each save slower
    for (const { path } of files.files.filter((file) => isLeftOut(file.path))) {
      rmSync(path);
    }
    const pictures = [...this.pictures_.images.values()];
    const state: SavedState = {
      random: this.draws_.state,
      craft: saveSession(this.core_, this.craft_),
      values: [...this.store_.values],
      pictures: pictures.map((image) => ({
        jpeg: isSame(image.jpeg, this.scene_) ? null : toBase64(image.jpeg),
        capturedUtcMs: image.info.capturedUtcMs,
      })),
      ground: packFiles(files, [this.scene_, ...pictures.map((image) => image.jpeg)]),
    };
    return { version: 1, elapsedMs: this.elapsedMs_, state };
  }
}

export const openPayloadSession: OpenPayloadSession = async (options) => PageSession.open({ ...options, scene: options.scene ?? (await loadTestTarget()) });

async function loadTestTarget(): Promise<Uint8Array> {
  const response = await fetch(testTargetUrl);
  if (!response.ok) {
    throw new Error(`The test target did not load: ${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}
