/**
 * @file Payload checkout manager
 * @description Runs the spacecraft and its ground system on the scenario clock
 * and keeps the player's evidence. Started only when settings.payloadCheckout
 * is present.
 *
 * The session begins `leadInS` before the scenario does. In that time the crew
 * of the shift before does its work for real. Everything the player finds comes
 * from that run. For the checkout: cover closed, one capture, one download. For
 * a survey (`survey` is set) it left the spacecraft awake, its cover closed.
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { Logger } from '@app/logging/logger';
import { ScenarioManager } from '@app/scenario-manager';
import { SimClock } from '@app/simulation/sim-clock';
import type { FrameEntry, Judgement } from './black-frame';
import { CheckoutDesk, type DeskState, setCheckoutDesk } from './checkout-desk';
import { type GroundMap, loadGroundMaps } from './ground-map';
import {
  loadPayloadSession,
  type OpenPayloadSession,
  type PayloadCameraView,
  type PayloadCommand,
  type PayloadSession,
  type PayloadView,
  type SavedPayloadSession,
} from './payload-session-api';
import { brightestPixel } from './picture-brightness';
import { type GroundPoint, isInPicture, riverPicture } from './river-scene';
import type { SurveyWindow } from './survey';
import { SurveyDesk, type SurveyDeskState, setSurveyDesk } from './survey-desk';

/** settings.payloadCheckout */
export interface PayloadCheckoutConfig {
  /** Site that tracks the spacecraft. */
  groundStationId: string;
  /** Lowest elevation the site works the spacecraft at. */
  maskDeg: number;
  /** How long before the scenario the session begins. Must be inside a pass. */
  leadInS: number;
  /** Hours of passes to plan, from the start of the session. */
  hours: number;
  seed: number;
  /** Left out: the camera checkout with the test target. */
  survey?: SurveyPlan;
}

/** One river reach to photograph from above. */
export interface SurveyPlan {
  /** What the console calls it. */
  reach: string;
  at: GroundPoint;
  /** Water held back at the reach, 0 to 1. */
  flood: number;
  /** While the reach is in a picture taken straight down. */
  windows: SurveyWindow[];
}

export interface PayloadCheckoutState {
  session: SavedPayloadSession;
  desk: DeskState;
  survey?: SurveyDeskState;
}

export const PAYLOAD_COMMANDS = {
  nominal: { name: 'SET_MODE', mode: 1 },
  openCover: { name: 'SET_EQUIPMENT', item: 4, setting: 0 },
  closeCover: { name: 'SET_EQUIPMENT', item: 4, setting: 1 },
  nadir: { name: 'SET_POINTING', pointing: 2 },
  capture: { name: 'CAPTURE' },
  list: { name: 'LIST_IMAGES' },
} as const satisfies Record<string, PayloadCommand>;

export const downloadCommand = (imageId: number): PayloadCommand => ({ name: 'GET_IMAGE', imageId });

/** Evidence is noted this often, in mission time; seldom while the spacecraft is far below the horizon. */
const NOTE_INTERVAL_MS = 1000;
const NOTE_WAIT_INTERVAL_MS = 10_000;
/** Computer time for one frame. After a time skip the session may need seconds to follow. */
const MAX_FRAME_BUDGET_MS = 60;
/** Tries to decode a picture before the console says that it cannot be shown. */
const MAX_DECODES = 3;
/** The session is behind the clock by more than this: commands wait. */
const CATCHING_UP_MS = 2000;

/** Replaced in tests. */
export interface CheckoutTools {
  load(): Promise<OpenPayloadSession>;
  /** What the camera sees. Undefined: the spacecraft's own test target. */
  scene?: Uint8Array;
  brightest(jpeg: Uint8Array): Promise<number>;
  /** The ground under a survey, and what draws its pictures. */
  loadGround?: typeof loadGroundMaps;
  camera?: typeof riverPicture;
}

export class PayloadCheckoutManager {
  private static instance_: PayloadCheckoutManager | null = null;
  /** The ground system's files belong to the page, so only one session may start at a time. */
  private static opening_: Promise<void> = Promise.resolve();

  private readonly config_: PayloadCheckoutConfig;
  private desk_ = new CheckoutDesk();
  private survey_: SurveyDesk | null;
  private session_: PayloadSession | null = null;
  private view_: PayloadView | null = null;
  private saved_: PayloadCheckoutState | undefined;
  private readonly measuring_ = new Set<number>();
  private readonly failedDecodes_ = new Map<number, number>();
  private lastWorkEndedMs_ = 0;
  private isDestroyed_ = false;
  private hasFailed_ = false;
  private readonly boundUpdateHandler_ = this.update_.bind(this);

  private constructor(private readonly tools_: CheckoutTools) {
    const config = ScenarioManager.getInstance().settings.payloadCheckout;
    if (!config) {
      throw new Error('settings.payloadCheckout is missing');
    }
    this.config_ = config;
    this.survey_ = this.openSurvey_();
    setCheckoutDesk(this.desk_);
  }

  private openSurvey_(saved?: SurveyDeskState): SurveyDesk | null {
    const survey = this.config_.survey ? new SurveyDesk(this.config_.survey.windows, this.desk_, saved) : null;
    setSurveyDesk(survey);
    return survey;
  }

  static getInstance(tools: CheckoutTools = { load: loadPayloadSession, brightest: brightestPixel }): PayloadCheckoutManager {
    this.instance_ ??= new PayloadCheckoutManager(tools);
    return this.instance_;
  }

  static isInitialized(): boolean {
    return this.instance_ !== null;
  }

  static destroy(): void {
    if (this.instance_) {
      this.instance_.isDestroyed_ = true;
      EventBus.getInstance().off(Events.UPDATE, this.instance_.boundUpdateHandler_);
      setCheckoutDesk(null);
      setSurveyDesk(null);
      this.instance_ = null;
    }
  }

  /** Loads and starts the session, from the checkpoint when restoreState() gave one. Await it before the clock runs. */
  open(): Promise<void> {
    PayloadCheckoutManager.opening_ = PayloadCheckoutManager.opening_.then(() => this.start_());
    return PayloadCheckoutManager.opening_;
  }

  private async start_(): Promise<void> {
    if (this.isDestroyed_) {
      return;
    }
    try {
      const [openSession, maps] = await Promise.all([this.tools_.load(), this.survey_ ? (this.tools_.loadGround ?? loadGroundMaps)() : []]);
      if (this.isDestroyed_) {
        return;
      }
      const { groundStations } = ScenarioManager.getInstance().settings;
      const site = groundStations.find((station) => station.id === this.config_.groundStationId);
      if (!site) {
        throw new Error(`No ground station ${this.config_.groundStationId}`);
      }
      const session = await openSession({
        startUtcMs: SimClock.nowMs() - SimClock.scenarioElapsedMs() - this.config_.leadInS * 1000,
        hours: this.config_.hours,
        station: {
          name: site.name,
          latDeg: site.location.latitude,
          lonDeg: site.location.longitude,
          altM: site.location.elevation,
          maskDeg: this.config_.maskDeg,
        },
        scene: this.tools_.scene,
        camera: this.camera_(maps),
        isAwake: this.survey_ !== null,
        seed: this.config_.seed,
        saved: this.saved_?.session,
      });
      if (this.isDestroyed_) {
        return;
      }
      if (!this.saved_) {
        if (!this.survey_) {
          this.takeBlackPicture_(session);
        }
        this.follow_(session, this.config_.leadInS * 1000);
      }
      this.session_ = session;
      this.saved_ = undefined;
      this.view_ = session.view();
      this.measurePictures_(this.view_);
      EventBus.getInstance().on(Events.UPDATE, this.boundUpdateHandler_);
    } catch (error) {
      this.hasFailed_ = true;
      this.view_ = null;
      Logger.error('Payload checkout: the spacecraft session did not start:', error);
    }
  }

  /** Takes the survey pictures, and notes whether the reach was in front of the lens. Undefined: the test target. */
  private camera_(maps: readonly GroundMap[]): ((view: PayloadCameraView) => Uint8Array) | undefined {
    const plan = this.config_.survey;
    return (
      plan &&
      ((view) => {
        this.survey_?.expose({ atMs: view.utcMs, hasReach: isInPicture(view, plan.at) });
        return (this.tools_.camera ?? riverPicture)(view, { narrows: plan.at, flood: plan.flood, maps });
      })
    );
  }

  /** The checkout's shift before: one capture with the cover closed. */
  private takeBlackPicture_(session: PayloadSession): void {
    const must = (isDone: boolean, step: string): void => {
      if (!isDone) {
        throw new Error(`The shift before could not finish: ${step}`);
      }
    };
    const isDown = (): boolean => session.view().images.some((image) => image.status === 'ok');
    const wait = (ms: number): void => this.follow_(session, session.elapsedMs + ms);

    must(
      session.runUntil(() => session.view().isInContact, 60_000),
      'contact'
    );
    must(session.sendAndWait(PAYLOAD_COMMANDS.nominal), 'mode');
    wait(NOTE_INTERVAL_MS);
    must(session.sendAndWait(PAYLOAD_COMMANDS.closeCover), 'cover');
    must(
      session.runUntil(() => session.view().cover === 'CLOSED', 10_000),
      'cover telemetry'
    );
    wait(6 * NOTE_INTERVAL_MS);
    must(session.sendAndWait(PAYLOAD_COMMANDS.capture), 'capture');
    must(session.sendAndWait(PAYLOAD_COMMANDS.list), 'image list');
    must(session.sendAndWait(downloadCommand(session.view().listed[0]?.imageId ?? 0)), 'download');
    must(session.runUntil(isDown, 30_000), 'picture');
  }

  /** Runs the session to a mission time and notes the evidence on the way. */
  private follow_(session: PayloadSession, toMs: number, budgetMs = Number.POSITIVE_INFINITY): void {
    const started = performance.now();
    let left = budgetMs;
    while (left > 0 && session.elapsedMs < toMs) {
      const before = session.elapsedMs;
      const view = this.view_;
      const isFar = view?.nextPass?.kind === 'rise' && view.nextPass.inS * 1000 > 3 * NOTE_WAIT_INTERVAL_MS;
      const interval = isFar ? NOTE_WAIT_INTERVAL_MS : NOTE_INTERVAL_MS;
      session.advanceTo(Math.min(toMs, before + interval), left);
      if (session.elapsedMs === before) {
        break;
      }
      this.view_ = session.view();
      this.note_(this.view_);
      left = budgetMs - (performance.now() - started);
    }
  }

  private note_(view: PayloadView): void {
    this.desk_.note(view);
    this.survey_?.note(view);
  }

  private update_(): void {
    const session = this.session_;
    if (!session) {
      return;
    }
    const targetMs = this.targetMs_;
    // Whole craft steps are shorter than this; most frames have nothing to do yet
    if (targetMs - session.elapsedMs < 100) {
      return;
    }
    // At most two thirds of the time, so the page stays usable while the session follows a skip
    const idleMs = performance.now() - this.lastWorkEndedMs_;
    this.follow_(session, targetMs, Math.min(MAX_FRAME_BUDGET_MS, Math.max(1, 2 * idleMs)));
    this.lastWorkEndedMs_ = performance.now();
    if (this.view_) {
      this.measurePictures_(this.view_);
    }
  }

  private get targetMs_(): number {
    return this.config_.leadInS * 1000 + SimClock.scenarioElapsedMs();
  }

  /** Decodes each new verified picture once, to know whether it is black. */
  private measurePictures_(view: PayloadView): void {
    for (const { imageId, status, capturedUtcMs } of view.images) {
      const jpeg = status === 'ok' && capturedUtcMs !== null && !this.desk_.hasPicture(imageId) && !this.measuring_.has(imageId) && this.picture(imageId);
      if (jpeg) {
        this.measuring_.add(imageId);
        const desk = this.desk_;
        this.tools_.brightest(jpeg).then(
          (brightest) => desk.addPicture({ imageId, capturedAtMs: capturedUtcMs, brightest }),
          (error) => {
            const failures = (this.failedDecodes_.get(imageId) ?? 0) + 1;
            this.failedDecodes_.set(imageId, failures);
            if (failures < MAX_DECODES) {
              this.measuring_.delete(imageId);
            }
            Logger.error(`Payload checkout: picture ${imageId} could not be decoded:`, error);
          }
        );
      }
    }
  }

  get desk(): CheckoutDesk {
    return this.desk_;
  }

  /** Null in a mission without a survey. */
  get survey(): SurveyDesk | null {
    return this.survey_;
  }

  get surveyPlan(): SurveyPlan | undefined {
    return this.config_.survey;
  }

  /** Null until the session runs. */
  get view(): PayloadView | null {
    return this.view_;
  }

  get isDestroyed(): boolean {
    return this.isDestroyed_;
  }

  /** True when the browser could not show a picture that arrived whole, also after another try. */
  isUnreadable(imageId: number): boolean {
    return (this.failedDecodes_.get(imageId) ?? 0) >= MAX_DECODES;
  }

  get hasFailed(): boolean {
    return this.hasFailed_;
  }

  /** True while the session works through a time skip. */
  get isCatchingUp(): boolean {
    return this.session_ !== null && this.targetMs_ - this.session_.elapsedMs > CATCHING_UP_MS;
  }

  /** False when the ground system did not take the command. The view says why. */
  send(command: PayloadCommand): boolean {
    const isSecondShot = command.name === 'CAPTURE' && this.survey_?.isShotSpent;
    if (!this.session_ || this.isCatchingUp || isSecondShot) {
      return false;
    }
    const isTaken = this.session_.send(command);
    this.view_ = this.session_.view();
    this.note_(this.view_);
    return isTaken;
  }

  picture(imageId: number): Uint8Array | null {
    return this.session_?.picture(imageId) ?? null;
  }

  label(entry: FrameEntry): Judgement {
    return this.desk_.label(entry);
  }

  approve(imageId: number): Judgement {
    return this.desk_.approve(imageId);
  }

  getState(): PayloadCheckoutState | undefined {
    // Before the session runs, a checkpoint keeps what the last one held
    return this.session_ ? { session: this.session_.save(), desk: this.desk_.state, survey: this.survey_?.state } : this.saved_;
  }

  /** Call before open(). */
  restoreState(state: PayloadCheckoutState | undefined): void {
    if (state?.session?.version === 1 && state.desk && !this.session_) {
      this.saved_ = state;
      this.desk_ = new CheckoutDesk(state.desk);
      this.survey_ = this.openSurvey_(state.survey);
      setCheckoutDesk(this.desk_);
    }
  }
}
