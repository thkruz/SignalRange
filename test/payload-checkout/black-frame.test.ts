import {
  type CheckoutEvidence,
  type CheckoutProgress,
  type CheckoutRecord,
  checkoutProgress,
  coverAt,
  judgeApproval,
  judgeEntry,
  type VerifiedPicture,
} from '@app/payload-checkout/black-frame';
import { describe, expect, it } from 'vitest';

const black: VerifiedPicture = { imageId: 1, capturedAtMs: 25_000, brightest: 1 };
const pattern: VerifiedPicture = { imageId: 2, capturedAtMs: 65_000, brightest: 255 };
const NOTHING_FILED: CheckoutRecord = { darkReferenceId: null, approvedId: null };
const REFERENCE_FILED: CheckoutRecord = { darkReferenceId: 1, approvedId: null };

/** Closed at 10, 20, 30 and 40 s, open at 50, 60 and 70 s. */
const evidence = (over: Partial<CheckoutEvidence> = {}): CheckoutEvidence => ({
  coverReadings: [10, 20, 30, 40, 50, 60, 70].map((s) => ({ atMs: s * 1000, cover: s < 45 ? ('CLOSED' as const) : ('OPEN' as const) })),
  captures: [
    { imageId: 1, completedAtMs: 26_000 },
    { imageId: 2, completedAtMs: 66_000 },
  ],
  pictures: [black, pattern],
  ...over,
});
const reason = (judgement: ReturnType<typeof judgeEntry>) => ('reason' in judgement ? judgement.reason : 'ok');

describe('coverAt', () => {
  const readings = evidence().coverReadings;

  it('is known when the readings on both sides agree', () => {
    expect(coverAt(readings, 25_000)).toBe('CLOSED');
    expect(coverAt(readings, 20_000)).toBe('CLOSED');
    expect(coverAt(readings, 65_000)).toBe('OPEN');
  });

  it('is unknown while the cover moves, and before the first or after the last reading', () => {
    for (const atMs of [45_000, 5_000, 75_000]) {
      expect(coverAt(readings, atMs)).toBe('UNKNOWN');
    }
    expect(coverAt([], 1)).toBe('UNKNOWN');
  });
});

describe('judgeEntry', () => {
  const entry = { imageId: 1, label: 'dark-reference', citedReadingAtMs: 20_000 } as const;

  it('takes the reading before or after the capture', () => {
    expect(judgeEntry(evidence(), entry)).toEqual({ ok: true });
    expect(judgeEntry(evidence(), { ...entry, citedReadingAtMs: 30_000 })).toEqual({ ok: true });
  });

  it('refuses a reading from another time, also when it says CLOSED', () => {
    expect(reason(judgeEntry(evidence(), { ...entry, citedReadingAtMs: 10_000 }))).toBe('reading-not-at-capture');
    expect(reason(judgeEntry(evidence(), { ...entry, citedReadingAtMs: 60_000 }))).toBe('reading-not-at-capture');
    expect(reason(judgeEntry(evidence(), { ...entry, citedReadingAtMs: 21_000 }))).toBe('reading-not-found');
  });

  it('refuses the other labels for a verified picture of a closed cover', () => {
    expect(reason(judgeEntry(evidence(), { ...entry, label: 'missing-data' }))).toBe('picture-is-complete');
    expect(reason(judgeEntry(evidence(), { ...entry, label: 'camera-fault' }))).toBe('cover-explains-frame');
  });

  it('refuses a picture that is not verified, or not black', () => {
    expect(reason(judgeEntry(evidence({ pictures: [] }), entry))).toBe('picture-not-verified');
    expect(reason(judgeEntry(evidence(), { ...entry, imageId: 2, citedReadingAtMs: 60_000 }))).toBe('picture-has-data');
  });

  it('refuses a black picture with the cover open: the cover does not explain it', () => {
    const coverReadings = evidence().coverReadings.map((r) => ({ ...r, cover: 'OPEN' as const }));

    expect(reason(judgeEntry(evidence({ coverReadings }), entry))).toBe('reading-does-not-explain');
  });
});

describe('judgeApproval', () => {
  it('takes only the pattern, after the dark reference', () => {
    expect(judgeApproval(evidence(), REFERENCE_FILED, 2)).toEqual({ ok: true });
    expect(reason(judgeApproval(evidence(), REFERENCE_FILED, 1))).toBe('picture-is-dark');
    expect(reason(judgeApproval(evidence(), NOTHING_FILED, 2))).toBe('dark-reference-missing');
  });

  it('refuses a picture without a completed capture or a verified download', () => {
    expect(reason(judgeApproval(evidence({ captures: [{ imageId: 1, completedAtMs: 26_000 }] }), REFERENCE_FILED, 2))).toBe('no-completed-capture');
    expect(reason(judgeApproval(evidence({ pictures: [black] }), REFERENCE_FILED, 2))).toBe('picture-not-verified');
  });

  it('refuses a picture from before the reference, or taken while the cover moved', () => {
    expect(reason(judgeApproval(evidence({ pictures: [black, { ...pattern, capturedAtMs: 15_000 }] }), REFERENCE_FILED, 2))).toBe('taken-before-reference');
    expect(reason(judgeApproval(evidence({ pictures: [black, { ...pattern, capturedAtMs: 45_000 }] }), REFERENCE_FILED, 2))).toBe('cover-not-open');
  });

  it('waits for the reading after the capture', () => {
    const coverReadings = evidence().coverReadings.slice(0, 6);

    expect(reason(judgeApproval(evidence({ coverReadings }), REFERENCE_FILED, 2))).toBe('reading-pending');
  });
});

describe('checkoutProgress', () => {
  const none: CheckoutProgress = {
    blackFrameVerified: false,
    darkReferenceFiled: false,
    coverOpenConfirmed: false,
    secondCaptureCompleted: false,
    patternRetrieved: false,
    approved: false,
  };

  it('goes step by step', () => {
    const all = evidence();
    const early = all.coverReadings.slice(0, 4);
    const first = all.captures.slice(0, 1);
    let expected = { ...none };
    const step = (done: Partial<CheckoutProgress>, over: Partial<CheckoutEvidence>, record: CheckoutRecord) => {
      expected = { ...expected, ...done };
      expect(checkoutProgress(evidence(over), record)).toEqual(expected);
    };

    step({}, { coverReadings: early, captures: first, pictures: [] }, NOTHING_FILED);
    step({ blackFrameVerified: true }, { coverReadings: early, captures: first, pictures: [black] }, NOTHING_FILED);
    step({ darkReferenceFiled: true }, { coverReadings: early, captures: first, pictures: [black] }, REFERENCE_FILED);
    step({ coverOpenConfirmed: true }, { captures: first, pictures: [black] }, REFERENCE_FILED);
    step({ secondCaptureCompleted: true }, { pictures: [black] }, REFERENCE_FILED);
    step({ patternRetrieved: true }, {}, REFERENCE_FILED);
    step({ approved: true }, {}, { darkReferenceId: 1, approvedId: 2 });
  });

  it('a capture after the cover was closed again does not count', () => {
    const coverReadings = [...evidence().coverReadings.slice(0, 6), { atMs: 64_000, cover: 'CLOSED' as const }];

    expect(checkoutProgress(evidence({ coverReadings, pictures: [black] }), REFERENCE_FILED)).toMatchObject({ coverOpenConfirmed: true, secondCaptureCompleted: false });
  });

  it('a second capture with the cover still closed does not count', () => {
    const coverReadings = evidence().coverReadings.map((r) => ({ ...r, cover: 'CLOSED' as const }));
    const progress = checkoutProgress(evidence({ coverReadings, pictures: [black, { ...pattern, brightest: 1 }] }), REFERENCE_FILED);

    expect(progress).toMatchObject({ coverOpenConfirmed: false, secondCaptureCompleted: false, patternRetrieved: false });
  });
});
