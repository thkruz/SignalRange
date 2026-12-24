import { CheckoutDesk } from '@app/payload-checkout/checkout-desk';
import type { PayloadView } from '@app/payload-checkout/payload-session-api';
import { SurveyDesk } from '@app/payload-checkout/survey-desk';
import { describe, expect, it } from 'vitest';

const S = 1000;
const T = 7200 * S;
const windows = [
  { opensAtMs: 200 * S, closesAtMs: 226 * S },
  { opensAtMs: T + 200 * S, closesAtMs: T + 226 * S },
];
type Command = Pick<PayloadView['commands'][number], 'name' | 'stage' | 'issuedAtMs'>;
const view = (utcMs: number, target: 'SUN' | 'NADIR', commands: Command[] = [], over: Partial<PayloadView> = {}): PayloadView =>
  ({
    utcMs,
    isInContact: true,
    isStale: false,
    cover: 'OPEN',
    pointing: { target, angleDeg: 0.3, atMs: utcMs },
    commands,
    nextPass: { kind: 'set', inS: 60 },
    listed: [],
    images: [],
    ...over,
  }) as unknown as PayloadView;

describe('SurveyDesk', () => {
  it('goes on when the turn was answered in the last second of the pass, with no telemetry after it', () => {
    const turn: Command = { name: 'SET_POINTING', stage: 'completed', issuedAtMs: 540 * S };
    for (const [commands, isLost] of [
      [[turn], false],
      [[{ ...turn, stage: 'sent' }], true],
    ] as [Command[], boolean][]) {
      const desk = new SurveyDesk(windows, new CheckoutDesk());
      desk.note(view(540 * S, 'SUN', commands));
      desk.note(view(3600 * S, 'SUN', commands, { isInContact: false }));
      expect(desk.isLost).toBe(isLost);
    }
  });

  it('takes no points for more pictures after a good one', () => {
    const at = T + 210 * S;
    const checkout = new CheckoutDesk({
      coverReadings: [
        { atMs: at - 2 * S, cover: 'OPEN' },
        { atMs: at + 3 * S, cover: 'OPEN' },
      ],
      captures: [
        { imageId: 1, completedAtMs: 100 * S },
        { imageId: 2, completedAtMs: at + 300 },
        { imageId: 3, completedAtMs: 2 * T },
      ],
      pictures: [],
      record: { darkReferenceId: null, approvedId: null },
      wrongFilings: [],
    });
    const desk = new SurveyDesk(windows, checkout, {
      angles: [at - S, at].map((atMs) => ({ atMs, angleDeg: 0.3 })),
      exposures: [{ atMs: at, hasReach: true }],
      record: { clearedWindow: null, beforeCrestId: null },
      wrongCalls: [],
      isNadirSet: true,
      isTurnAnswered: true,
      nowMs: 2 * T,
    });
    expect(desk.wastedShots).toBe(1);
  });
});
