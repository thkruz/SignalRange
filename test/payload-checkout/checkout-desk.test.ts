import { CheckoutDesk, type DeskState } from '@app/payload-checkout/checkout-desk';
import { describe, expect, it } from 'vitest';

/** Closed, black picture 1 at 25 s; open, pattern 2 at 65 s; closed again, black picture 3 at 105 s. */
const state = (over: Partial<DeskState> = {}): DeskState => ({
  coverReadings: [20, 30, 60, 70, 100, 110].map((s) => ({ atMs: s * 1000, cover: s === 60 || s === 70 ? ('OPEN' as const) : ('CLOSED' as const) })),
  captures: [25, 65, 105].map((s, i) => ({ imageId: i + 1, completedAtMs: s * 1000 })),
  pictures: [25, 65, 105].map((s, i) => ({ imageId: i + 1, capturedAtMs: s * 1000, brightest: i === 1 ? 255 : 1 })),
  record: { darkReferenceId: null, approvedId: null },
  wrongFilings: [],
  ...over,
});
const dark = (imageId: number, citedS: number) => ({ imageId, label: 'dark-reference' as const, citedReadingAtMs: citedS * 1000 });

describe('CheckoutDesk', () => {
  it('counts the same wrong filing once, and each different one', () => {
    const desk = new CheckoutDesk(state());
    desk.label({ ...dark(1, 20), label: 'missing-data' });
    desk.label({ ...dark(1, 20), label: 'missing-data' });
    expect(desk.state.wrongFilings).toHaveLength(1);
    desk.label({ ...dark(1, 20), label: 'camera-fault' });
    expect(desk.state.wrongFilings).toHaveLength(2);
  });

  it('does not count a filing while its evidence is still on the way', () => {
    const desk = new CheckoutDesk(state({ coverReadings: state().coverReadings.slice(0, 3), record: { darkReferenceId: 1, approvedId: null } }));
    expect(desk.approve(2)).toEqual({ ok: false, reason: 'reading-pending' });
    expect(desk.approve(9)).toEqual({ ok: false, reason: 'picture-not-verified' });
    expect(desk.state.wrongFilings).toEqual([]);
  });

  it('keeps the oldest black picture as the reference', () => {
    const desk = new CheckoutDesk(state());
    expect(desk.label(dark(3, 100))).toEqual({ ok: true });
    expect(desk.state.record.darkReferenceId).toBe(3);
    expect(desk.label(dark(1, 20))).toEqual({ ok: true });
    expect(desk.label(dark(3, 100))).toEqual({ ok: true });
    expect(desk.state.record.darkReferenceId).toBe(1);
    expect(desk.approve(2)).toEqual({ ok: true });
  });
});
