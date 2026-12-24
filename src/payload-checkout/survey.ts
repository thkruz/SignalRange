/**
 * Still turning (issue #485, mission 2): judges a river survey shot from what the
 * ground session holds: the measured pointing angle, the cover, and when the
 * picture was taken. No browser or session state, so it can be tested alone.
 * Reasons are codes; the console turns them into text.
 */

import { type CompletedCapture, type CoverReading, isDark, type VerifiedPicture } from './black-frame';

/** While the reach is under the spacecraft. UTC ms. */
export interface SurveyWindow {
  opensAtMs: number;
  closesAtMs: number;
}

/** One pointing reading from telemetry. Null: the spacecraft does not know its angle. */
export interface AngleReading {
  atMs: number;
  angleDeg: number | null;
}

/** The camera at work: when, and whether the reach was in front of it. */
export interface Exposure {
  atMs: number;
  hasReach: boolean;
}

export interface SurveyEvidence {
  windows: readonly SurveyWindow[];
  /** Oldest first. */
  angles: readonly AngleReading[];
  coverReadings: readonly CoverReading[];
  captures: readonly CompletedCapture[];
  exposures: readonly Exposure[];
  pictures: readonly VerifiedPicture[];
}

/** What the player filed. Plain data, so a checkpoint can hold it. */
export interface SurveyRecord {
  /** The window that the camera was cleared for. */
  clearedWindow: number | null;
  /** The picture in the "before crest" slot. */
  beforeCrestId: number | null;
}

export type PointingRefusal = 'angle-unknown' | 'angle-stale' | 'still-turning' | 'one-reading';
export type SurveyRefusal =
  | PointingRefusal
  | 'no-contact'
  | 'cover-not-open'
  | 'no-window-soon'
  | 'picture-not-verified'
  | 'no-completed-capture'
  | 'outside-window'
  | 'reach-not-in-picture';
export type SurveyJudgement = { ok: true } | { ok: false; reason: SurveyRefusal };

/** The camera counts as pointed at or below this angle. */
export const STEADY_DEG = 5;
/** Telemetry sends the angle once a second. Older than this, a reading no longer says where the camera looks. */
export const FRESH_MS = 3000;
/** The cover log takes a reading every 5 s while nothing changes. */
const COVER_FRESH_MS = 7000;
/** A clearance is for a window of the same pass, and no pass is longer than this. */
export const PASS_MS = 11 * 60_000;
/** The answer to a capture follows the exposure within this time. */
const ANSWER_MS = 5000;

const OK: SurveyJudgement = { ok: true };
const refuse = (reason: SurveyRefusal): SurveyJudgement => ({ ok: false, reason });

/** Null when two readings in a row, both fresh, show the camera on its target. */
export function pointingRefusal(angles: readonly AngleReading[], atMs: number): PointingRefusal | null {
  const [before, last] = [undefined, undefined, ...angles.filter((reading) => reading.atMs <= atMs)].slice(-2);
  if (!last) {
    return 'angle-unknown';
  }
  if (atMs - last.atMs > FRESH_MS) {
    return 'angle-stale';
  }
  if (last.angleDeg === null) {
    return 'angle-unknown';
  }
  if (last.angleDeg > STEADY_DEG) {
    return 'still-turning';
  }
  const isBeforeGood = before && before.angleDeg !== null && before.angleDeg <= STEADY_DEG && last.atMs - before.atMs <= FRESH_MS;
  return isBeforeGood ? null : 'one-reading';
}

function isCoverOpen(readings: readonly CoverReading[], atMs: number): boolean {
  const last = readings.filter((reading) => reading.atMs <= atMs).at(-1);
  return last?.cover === 'OPEN' && atMs - last.atMs <= COVER_FRESH_MS;
}

/** The window that opens, or is open, in this pass. -1 when there is none. */
export const windowSoon = (windows: readonly SurveyWindow[], nowMs: number): number =>
  windows.findIndex((window) => nowMs <= window.closesAtMs && window.opensAtMs - nowMs <= PASS_MS);

export function judgeClearance(evidence: SurveyEvidence, nowMs: number, isInContact: boolean): SurveyJudgement {
  if (!isInContact) {
    return refuse('no-contact');
  }
  if (windowSoon(evidence.windows, nowMs) < 0) {
    return refuse('no-window-soon');
  }
  if (!isCoverOpen(evidence.coverReadings, nowMs)) {
    return refuse('cover-not-open');
  }
  const pointing = pointingRefusal(evidence.angles, nowMs);
  return pointing ? refuse(pointing) : OK;
}

/** A pass has one exposure, so a late answer still belongs to it. */
function exposureOf(evidence: SurveyEvidence, capture: CompletedCapture): Exposure | undefined {
  return evidence.exposures.filter((e) => e.atMs <= capture.completedAtMs && capture.completedAtMs - e.atMs <= PASS_MS).at(-1);
}

/** What the readings say about a finished exposure, before its picture is on the ground. */
export function judgeExposure(evidence: SurveyEvidence, capture: CompletedCapture): SurveyJudgement {
  const exposure = exposureOf(evidence, capture);
  // The camera saw nothing: the cover was closed
  if (!exposure || !isCoverOpen(evidence.coverReadings, exposure.atMs)) {
    return refuse('cover-not-open');
  }
  const pointing = pointingRefusal(evidence.angles, exposure.atMs);
  if (pointing) {
    return refuse(pointing);
  }
  if (!evidence.windows.some((window) => exposure.atMs >= window.opensAtMs && exposure.atMs <= window.closesAtMs)) {
    return refuse('outside-window');
  }
  return exposure.hasReach ? OK : refuse('reach-not-in-picture');
}

/** May this picture go in the "before crest" slot? */
export function judgeSlot(evidence: SurveyEvidence, imageId: number): SurveyJudgement {
  const picture = evidence.pictures.find((p) => p.imageId === imageId);
  if (!picture) {
    return refuse('picture-not-verified');
  }
  const capture = evidence.captures.find((c) => c.imageId === imageId);
  if (!capture) {
    return refuse('no-completed-capture');
  }
  return isDark(picture) ? refuse('cover-not-open') : judgeExposure(evidence, capture);
}

export interface SurveyProgress {
  nadirSet: boolean;
  firstWindowOver: boolean;
  cleared: boolean;
  shotTaken: boolean;
  retrieved: boolean;
  filed: boolean;
}

export function surveyProgress(evidence: SurveyEvidence, record: SurveyRecord, nowMs: number, isNadirSet: boolean): SurveyProgress {
  const good = evidence.captures.filter((capture) => judgeExposure(evidence, capture).ok);
  const [first] = evidence.windows;
  return {
    nadirSet: isNadirSet,
    firstWindowOver: nowMs > first.closesAtMs,
    // A shot that met every rule proves what a clearance would have
    cleared: record.clearedWindow !== null || good.length > 0,
    shotTaken: good.length > 0,
    retrieved: good.some((capture) => evidence.pictures.some((p) => p.imageId === capture.imageId)),
    filed: record.beforeCrestId !== null,
  };
}

export interface SurveyChances {
  nowMs: number;
  /** The spacecraft took the command to turn to the ground, by telemetry or by its answer. */
  isTurning: boolean;
  isShotSpent: boolean;
  isLastPassOver: boolean;
}

/**
 * True when the picture can no longer reach the ground: a good shot is stuck on the
 * spacecraft, or no window is left in which one can still be taken. The turn to
 * the ground takes longer than a pass has before its window, so a first pass that
 * ended without the ground as target loses the second one too.
 */
export function isSurveyLost(evidence: SurveyEvidence, { nowMs, isTurning, isShotSpent, isLastPassOver }: SurveyChances): boolean {
  const good = evidence.captures.filter((capture) => judgeExposure(evidence, capture).ok);
  if (good.length > 0) {
    return isLastPassOver && !good.some((capture) => evidence.pictures.some((p) => p.imageId === capture.imageId));
  }
  const [first] = evidence.windows;
  const last = evidence.windows[evidence.windows.length - 1];
  if (!isTurning && nowMs > first.closesAtMs + PASS_MS) {
    return true;
  }
  return nowMs > last.closesAtMs + 2 * ANSWER_MS || (isShotSpent && last.opensAtMs - nowMs <= PASS_MS);
}
