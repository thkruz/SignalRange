import { natsEuScenario6Data } from '@app/campaigns/nats-eu/scenario6';
import { natsEuScenario16Data } from '@app/campaigns/nats-eu/scenario16';
import { describe, expect, it } from 'vitest';

const cases = [
  {
    data: natsEuScenario6Data,
    order: ['decode-sar2', 'sample-the-access-rights', 'close-the-baseline'],
    correct: ['an-doyle: it holds PAYLOAD', 'No: move the mismatched analyst to ANALYSIS'],
  },
  {
    data: natsEuScenario16Data,
    order: ['customer-impact', 'check-the-recovery-drill', 'actions-and-open-items'],
    correct: ['The SH-02 record', 'Fail: it met the time limit'],
  },
];

describe.each(cases)('$data.id scored check', ({ data, order, correct }) => {
  const objective = (id: string) => data.objectives!.find((o) => o.id === id)!;

  it('sits between its neighbors', () => {
    const at = data.objectives!.findIndex((o) => o.id === order[0]);
    expect(data.objectives!.slice(at, at + 3).map((o) => o.id)).toEqual(order);
    expect(objective(order[1]).prerequisiteObjectiveIds).toEqual([order[0]]);
    expect(objective(order[2]).prerequisiteObjectiveIds).toEqual([order[1]]);
  });

  it('marks the correct choice of both questions', () => {
    const marked = objective(order[1]).conditions.map((c) => c.params!.options![c.params!.correctIndex!]);
    expect(marked).toHaveLength(correct.length);
    for (const [i, start] of correct.entries()) expect(marked[i].startsWith(start)).toBe(true);
  });
});
