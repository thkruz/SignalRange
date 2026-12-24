import {
  type AngleReading,
  isSurveyLost,
  judgeClearance,
  judgeExposure,
  judgeSlot,
  pointingRefusal,
  type SurveyEvidence,
  type SurveyJudgement,
  surveyProgress,
} from '@app/payload-checkout/survey';
import { describe, expect, it } from 'vitest';

const S = 1000;
const HOUR = 3600 * S;
const reason = (judgement: SurveyJudgement) => ('reason' in judgement ? judgement.reason : 'ok');
const angles = (...degrees: (number | null)[]): AngleReading[] => degrees.map((angleDeg, i) => ({ atMs: (i + 1) * S, angleDeg }));

describe('pointingRefusal', () => {
  it('needs two readings in a row at 5 degrees or less', () => {
    expect(pointingRefusal(angles(9, 5, 5), 3 * S)).toBeNull();
    expect(pointingRefusal(angles(9, 7, 5), 3 * S)).toBe('one-reading');
    expect(pointingRefusal(angles(4), 1 * S)).toBe('one-reading');
    expect(pointingRefusal(angles(4, 4, 5.1), 3 * S)).toBe('still-turning');
  });

  it('takes an unknown angle as no clearance', () => {
    expect(pointingRefusal([], 1)).toBe('angle-unknown');
    expect(pointingRefusal(angles(2, 2, null), 3 * S)).toBe('angle-unknown');
    expect(pointingRefusal(angles(2, null, 2), 3 * S)).toBe('one-reading');
  });

  it('does not use old readings, or ones from after the moment', () => {
    expect(pointingRefusal(angles(2, 2), 10 * S)).toBe('angle-stale');
    expect(pointingRefusal([...angles(2), { atMs: 60 * S, angleDeg: 2 }], 60 * S)).toBe('one-reading');
    expect(pointingRefusal(angles(40, 30, 2, 2), 2 * S)).toBe('still-turning');
  });
});

/** Second pass: the window is 200 to 226 s after two hours, the camera steady, the cover open. */
const T = 2 * HOUR;
const window = { opensAtMs: T + 200 * S, closesAtMs: T + 226 * S };
const steady = Array.from({ length: 300 }, (_, i) => ({ atMs: T + i * S, angleDeg: 0.3 }));
const open = Array.from({ length: 60 }, (_, i) => ({ atMs: T + i * 5 * S, cover: 'OPEN' as const }));
const shotAt = T + 210 * S;
const capture = { imageId: 1, completedAtMs: shotAt + 300 };
const evidence = (over: Partial<SurveyEvidence> = {}): SurveyEvidence => ({
  windows: [{ opensAtMs: 200 * S, closesAtMs: 226 * S }, window],
  angles: steady,
  coverReadings: open,
  captures: [capture],
  exposures: [{ atMs: shotAt, hasReach: true }],
  pictures: [{ imageId: 1, capturedAtMs: shotAt, brightest: 240 }],
  ...over,
});
const turning = steady.map((r) => ({ ...r, angleDeg: 24 }));
const closed = open.map((r) => ({ ...r, cover: 'CLOSED' as const }));

describe('judgeClearance', () => {
  it('is given on cover, angle and a window in this pass', () => {
    expect(reason(judgeClearance(evidence(), T + 150 * S, true))).toBe('ok');
    expect(reason(judgeClearance(evidence(), T + 150 * S, false))).toBe('no-contact');
    expect(reason(judgeClearance(evidence({ coverReadings: closed }), T + 150 * S, true))).toBe('cover-not-open');
    expect(reason(judgeClearance(evidence({ coverReadings: [] }), T + 150 * S, true))).toBe('cover-not-open');
    expect(reason(judgeClearance(evidence({ angles: turning }), T + 150 * S, true))).toBe('still-turning');
    expect(reason(judgeClearance(evidence(), T + 227 * S, true))).toBe('no-window-soon');
    // The second window is not in the first pass
    expect(reason(judgeClearance(evidence(), 300 * S, true))).toBe('no-window-soon');
  });
});

describe('judgeExposure and judgeSlot', () => {
  it('take the picture that met every rule', () => {
    expect(reason(judgeExposure(evidence(), capture))).toBe('ok');
    expect(reason(judgeSlot(evidence(), 1))).toBe('ok');
  });

  it('say what was wrong at the time of the exposure', () => {
    const shot = (over: Partial<SurveyEvidence>) => reason(judgeSlot(evidence(over), 1));
    expect(shot({ angles: turning })).toBe('still-turning');
    expect(shot({ coverReadings: closed })).toBe('cover-not-open');
    expect(shot({ exposures: [] })).toBe('cover-not-open');
    expect(shot({ exposures: [{ atMs: shotAt, hasReach: false }] })).toBe('reach-not-in-picture');
    expect(shot({ windows: [window].map((w) => ({ ...w, opensAtMs: shotAt + 1 })) })).toBe('outside-window');
    expect(shot({ pictures: [] })).toBe('picture-not-verified');
    expect(shot({ captures: [] })).toBe('no-completed-capture');
    expect(shot({ pictures: [{ imageId: 1, capturedAtMs: shotAt, brightest: 1 }] })).toBe('cover-not-open');
  });
});

describe('surveyProgress', () => {
  const record = { clearedWindow: null, beforeCrestId: null };

  it('counts a good shot as cleared, and a bad one as nothing', () => {
    expect(surveyProgress(evidence(), record, shotAt + S, true)).toEqual({ nadirSet: true, firstWindowOver: true, cleared: true, shotTaken: true, retrieved: true, filed: false });
    expect(surveyProgress(evidence({ angles: turning }), record, shotAt + S, true)).toMatchObject({ cleared: false, shotTaken: false, retrieved: false });
  });
});

describe('isSurveyLost', () => {
  const none = evidence({ captures: [], pictures: [], exposures: [] });
  const at = (nowMs: number, isNadirSet = true) => ({ nowMs, isNadirSet });

  it('is true once no window can give a picture', () => {
    expect(isSurveyLost(none, at(T + 150 * S), false)).toBe(false);
    expect(isSurveyLost(none, at(T + 260 * S), false)).toBe(true);
    expect(isSurveyLost(evidence(), at(T + 260 * S), true)).toBe(false);
  });

  it('is true when the only exposure of the last pass is gone, not that of the first', () => {
    expect(isSurveyLost(none, at(T + 150 * S), true)).toBe(true);
    expect(isSurveyLost(none, at(250 * S), true)).toBe(false);
  });

  it('is true when the first pass ended without the turn', () => {
    expect(isSurveyLost(none, at(230 * S, false), false)).toBe(false);
    expect(isSurveyLost(none, at(T, false), false)).toBe(true);
  });
});
