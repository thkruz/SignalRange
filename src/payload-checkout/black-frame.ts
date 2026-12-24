/**
 * The black frame (issue #485, mission 1): judges a camera checkout from what
 * the ground session holds: cover telemetry, completed captures and verified
 * pictures. No browser or session state, so it can be tested alone. Reasons are
 * codes; the console turns them into text.
 */

export type CoverState = 'OPEN' | 'CLOSED' | 'UNKNOWN';

export interface CoverReading {
  atMs: number;
  cover: CoverState;
}

/** A CAPTURE that the spacecraft reported as completed, not only accepted. */
export interface CompletedCapture {
  imageId: number;
  completedAtMs: number;
}

/** A picture on the ground whose length and CRC-32 match the image list. */
export interface VerifiedPicture {
  imageId: number;
  capturedAtMs: number;
  /** Brightest pixel of the decoded picture, 0 to 255. */
  brightest: number;
}

export interface CheckoutEvidence {
  /** Oldest first. */
  coverReadings: readonly CoverReading[];
  captures: readonly CompletedCapture[];
  pictures: readonly VerifiedPicture[];
}

export const FRAME_LABELS = ['dark-reference', 'missing-data', 'camera-fault'] as const;
export type FrameLabel = (typeof FRAME_LABELS)[number];

/** One line of the shift log: what the player says a picture is, and the telemetry reading they cite for it. */
export interface FrameEntry {
  imageId: number;
  label: FrameLabel;
  citedReadingAtMs: number;
}

/** What the player filed. Plain data, so a checkpoint can hold it. */
export interface CheckoutRecord {
  darkReferenceId: number | null;
  approvedId: number | null;
}

export type RefusalReason =
  | 'picture-not-verified'
  | 'picture-has-data'
  | 'picture-is-complete'
  | 'reading-not-found'
  | 'reading-not-at-capture'
  | 'reading-does-not-explain'
  | 'reading-pending'
  | 'cover-explains-frame'
  | 'dark-reference-missing'
  | 'no-completed-capture'
  | 'taken-before-reference'
  | 'cover-not-open'
  | 'picture-is-dark';

export type Judgement = { ok: true } | { ok: false; reason: RefusalReason };

/** JPEG coding can lift black by a few steps. The test pattern reaches 255. */
export const DARK_LIMIT = 16;

const OK: Judgement = { ok: true };
const refuse = (reason: RefusalReason): Judgement => ({ ok: false, reason });

export const isDark = (picture: VerifiedPicture): boolean => picture.brightest <= DARK_LIMIT;

/** The last reading up to a time and the first one after it. */
export function readingsAround(readings: readonly CoverReading[], atMs: number): { before: CoverReading | null; after: CoverReading | null } {
  let before: CoverReading | null = null;

  for (const reading of readings) {
    if (reading.atMs > atMs) {
      return { before, after: reading };
    }
    before = reading;
  }

  return { before, after: null };
}

/** The cover at a time. Known only when the readings on both sides agree: between two that differ, the cover moved at an unknown moment. */
export function coverAt(readings: readonly CoverReading[], atMs: number): CoverState {
  const { before, after } = readingsAround(readings, atMs);

  return before && after && before.cover === after.cover ? before.cover : 'UNKNOWN';
}

const pictureOf = (evidence: CheckoutEvidence, imageId: number): VerifiedPicture | undefined => evidence.pictures.find((p) => p.imageId === imageId);

/** Checks a label for a black picture against the picture and the cited reading. */
export function judgeEntry(evidence: CheckoutEvidence, entry: FrameEntry): Judgement {
  const picture = pictureOf(evidence, entry.imageId);

  if (!picture) {
    return refuse('picture-not-verified');
  }
  if (!isDark(picture)) {
    return refuse('picture-has-data');
  }

  const cited = evidence.coverReadings.find((r) => r.atMs === entry.citedReadingAtMs);

  if (!cited) {
    return refuse('reading-not-found');
  }

  const { before, after } = readingsAround(evidence.coverReadings, picture.capturedAtMs);

  if (cited !== before && cited !== after) {
    return refuse('reading-not-at-capture');
  }
  if (!after) {
    return refuse('reading-pending');
  }
  if (coverAt(evidence.coverReadings, picture.capturedAtMs) !== 'CLOSED') {
    return refuse('reading-does-not-explain');
  }
  // Every byte arrived, so nothing is missing
  if (entry.label === 'missing-data') {
    return refuse('picture-is-complete');
  }
  // A covered camera that sees black works as it should
  if (entry.label === 'camera-fault') {
    return refuse('cover-explains-frame');
  }

  return OK;
}

/** Checks whether a picture proves that the camera works. */
export function judgeApproval(evidence: CheckoutEvidence, record: CheckoutRecord, imageId: number): Judgement {
  const picture = pictureOf(evidence, imageId);

  if (!picture) {
    return refuse('picture-not-verified');
  }
  if (isDark(picture)) {
    return refuse('picture-is-dark');
  }
  if (!evidence.captures.some((c) => c.imageId === imageId)) {
    return refuse('no-completed-capture');
  }

  const reference = record.darkReferenceId === null ? undefined : pictureOf(evidence, record.darkReferenceId);

  if (!reference) {
    return refuse('dark-reference-missing');
  }
  if (picture.capturedAtMs <= reference.capturedAtMs) {
    return refuse('taken-before-reference');
  }
  if (!readingsAround(evidence.coverReadings, picture.capturedAtMs).after) {
    return refuse('reading-pending');
  }
  if (coverAt(evidence.coverReadings, picture.capturedAtMs) !== 'OPEN') {
    return refuse('cover-not-open');
  }

  return OK;
}

export interface CheckoutProgress {
  /** A black picture is on the ground and verified. */
  blackFrameVerified: boolean;
  darkReferenceFiled: boolean;
  /** Telemetry, not the command, says OPEN after the reference picture. */
  coverOpenConfirmed: boolean;
  /** A capture after the reference picture completed, and the last reading before it says OPEN. */
  secondCaptureCompleted: boolean;
  /** That picture is on the ground, verified and not black. */
  patternRetrieved: boolean;
  approved: boolean;
}

export function checkoutProgress(evidence: CheckoutEvidence, record: CheckoutRecord): CheckoutProgress {
  const reference = record.darkReferenceId === null ? undefined : pictureOf(evidence, record.darkReferenceId);
  const opened = reference && evidence.coverReadings.find((r) => r.atMs > reference.capturedAtMs && r.cover === 'OPEN');
  const isTakenOpen = ({ imageId, completedAtMs }: CompletedCapture): boolean => {
    const { before } = readingsAround(evidence.coverReadings, completedAtMs);

    return imageId !== reference?.imageId && opened !== undefined && before?.cover === 'OPEN' && before.atMs >= opened.atMs;
  };
  const second = evidence.captures.filter(isTakenOpen);

  return {
    blackFrameVerified: evidence.pictures.some(isDark),
    darkReferenceFiled: reference !== undefined,
    coverOpenConfirmed: opened !== undefined,
    secondCaptureCompleted: second.length > 0,
    patternRetrieved: second.some((c) => {
      const picture = pictureOf(evidence, c.imageId);

      return picture !== undefined && !isDark(picture);
    }),
    approved: record.approvedId !== null && judgeApproval(evidence, record, record.approvedId).ok,
  };
}
