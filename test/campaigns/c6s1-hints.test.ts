import '@app/campaigns/frontline/campaign-data';
import { frontlineScenario1Data } from '@app/campaigns/frontline/scenario1';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { HintModal } from '@app/modal/hint-modal';
import { describe, expect, it } from 'vitest';

describe('C6 mission 1 hints', () => {
  it.each(frontlineScenario1Data.objectives.map((o) => [o.id, o] as const))('%s has one hint of two or three stages', (_id, objective) => {
    const hints = objective.conditions.flatMap((c) => (c.hint ? [c.hint.split('\n')] : []));
    if (objective.conditions.every((c) => c.type === 'mission-brief-opened')) return;
    expect(hints).toHaveLength(1);
    expect(hints[0].length).toBeGreaterThanOrEqual(2);
    expect(hints[0].length).toBeLessThanOrEqual(3);
    for (const stage of hints[0]) expect(stage.trim().length).toBeGreaterThan(40);
  });

  it('the window shows one stage at a time', () => {
    HintModal.getInstance().showHintDirectly('o', 0, 'First.\nSecond.');
    const text = (): string => document.getElementById('hint-text')!.textContent ?? '';
    const more = document.getElementById('hint-more-btn')!;
    expect(text()).toBe('First.');
    more.click();
    expect(text()).toBe('First.\n\nSecond.');
    expect(more.style.display).toBe('none');
    EventBus.getInstance().emit(Events.HINT_SHOWN, { objectiveId: 'o', conditionIndex: 0, hint: 'First.\nSecond.' });
    expect(text()).toBe('First.');
    HintModal.destroy();
  });
});
