import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { Character } from '@app/modal/character-enum';
import { DialogManager } from '@app/modal/dialog-manager';
import { FIELD_CHANNELS } from '@app/modal/field-talk';
import { PendingQuizIndicator } from '@app/modal/pending-quiz-indicator';
import { QuizManager } from '@app/modal/quiz-manager';
import { QuizModal } from '@app/modal/quiz-modal';
import { callerOf, RadioCall } from '@app/modal/radio-call';
import { PhysicalPlantService } from '@app/physical/physical-plant-service';
import { ScenarioManager } from '@app/scenario-manager';
import { Rng } from '@app/simulation/rng';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const QUESTION = {
  character: Character.MAREK_DOMANSKI,
  question: 'What can registration alone establish?',
  options: ['Everything', 'Only the terminal', 'Nothing'],
  correctIndex: 1,
  explanation: 'The link is up.',
  pointPenalty: 5,
};

const manager = (): QuizManager => QuizManager.getInstance();
const q = <T extends HTMLElement>(sel: string): T | null => document.querySelector<T>(sel);
const phase = (): string | undefined => q('.radio-call')?.dataset.phase;
const press = (key: string, target: EventTarget = document.body): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  vi.advanceTimersByTime(1);

  return event;
};
const ask = (): void => {
  manager().registerQuiz('obj', 0, QUESTION.question, QUESTION.options, 1, QUESTION.explanation, 5, QUESTION.character);
  vi.advanceTimersByTime(6000);
};
const replies = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('.radio-reply')];

/** Everything the rest of the game hears about a question */
function listen(): [string, unknown][] {
  const heard: [string, unknown][] = [];
  for (const name of [Events.QUIZ_ANSWERED, Events.QUIZ_PASSED, Events.QUIZ_COMPLETED, Events.QUIZ_DISMISSED] as const) {
    EventBus.getInstance().on(name, ((data: unknown) => heard.push([name, data])) as never);
  }

  return heard;
}

describe('RadioCall', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    QuizManager.destroy();
    EventBus.destroy();
    vi.stubGlobal('WebGL2RenderingContext', class {});
    ScenarioManager.getInstance().settings = { ...ScenarioManager.getInstance().settings, isFieldImmersive: true };
    QuizModal.getInstance();
  });

  afterEach(() => {
    QuizModal.destroy();
    QuizManager.destroy();
    PendingQuizIndicator.destroy();
    ScenarioManager.getInstance().settings = { ...ScenarioManager.getInstance().settings, isFieldImmersive: false };
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('calls with the name of the person instead of offering a quiz, and F takes the call', () => {
    PendingQuizIndicator.getInstance();
    ask();
    expect(phase()).toBe('ringing');
    expect(q('.radio-notice-text')?.textContent).toBe('Marek is calling');
    expect(q('.pending-quiz-indicator.show')).toBeNull();

    press('f');
    expect(phase()).toBe('open');
    expect(q('#quiz-modal .quiz-question, #quiz-modal .quiz-option-btn')).toBeNull();
    expect(q('.radio-line')?.textContent).toBe(QUESTION.question);
    expect(replies().map((b) => b.textContent)).toHaveLength(3);
    expect(QuizModal.isShowingQuiz()).toBe(true);
  });

  it('waits until nobody is speaking', () => {
    const busy = vi.spyOn(DialogManager.getInstance(), 'isBusy').mockReturnValue(true);
    ask();
    expect(phase()).not.toBe('ringing');
    busy.mockReturnValue(false);
    vi.advanceTimersByTime(300);
    expect(phase()).toBe('ringing');
  });

  it('can be lowered and taken again, with the replies in the same order', () => {
    ask();
    const heard = listen();
    press('f');
    const order = replies().map((b) => b.textContent);
    expect(press('Escape').defaultPrevented).toBe(true);
    expect(phase()).toBe('lowered');
    expect(heard).toEqual([[Events.QUIZ_DISMISSED, { objectiveId: 'obj', conditionIndex: 0 }]]);
    expect(q('.radio-notice-text')?.textContent).toBe('Marek is waiting for your answer');

    document.dispatchEvent(new CustomEvent('field:open', { detail: { item: 'radio' } }));
    expect(phase()).toBe('open');
    expect(replies().map((b) => b.textContent)).toEqual(order);
  });

  it('counts one press once when the view also asks for the radio', () => {
    ask();
    press('f');
    vi.advanceTimersByTime(5);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
    document.dispatchEvent(new CustomEvent('field:open', { detail: { item: 'radio' } }));
    expect(phase()).toBe('lowered');
  });

  it('tells the view what is in the hand and goes down for the notebook, not for the clipboard', () => {
    const items: unknown[] = [];
    const onHeld = (e: Event): void => void items.push((e as CustomEvent).detail.item);
    document.addEventListener('field:held', onHeld);
    ask();
    press('f');
    press('Escape');
    press('f');
    document.dispatchEvent(new CustomEvent('field:held', { detail: { item: 'clipboard' } }));
    expect(phase()).not.toBe('lowered');
    document.dispatchEvent(new CustomEvent('field:held', { detail: { item: 'notebook' } }));
    document.removeEventListener('field:held', onHeld);
    expect(phase()).toBe('lowered');
    expect(items).toEqual(['radio', null, 'radio', 'clipboard', 'notebook']);
  });

  it('ignores the keys while the player types', () => {
    ask();
    const input = document.body.appendChild(document.createElement('input'));
    press('f', input);
    expect(phase()).toBe('ringing');
  });

  it('answers a wrong reply in the words of the quiz and keeps the call open', () => {
    ask();
    press('f');
    const wrong = replies().find((b) => b.textContent === 'Everything')!;
    wrong.click();
    expect(wrong.disabled).toBe(true);
    expect(q('.radio-said')?.textContent).toContain('Not quite. Try again.');
    expect(q('.radio-points')?.textContent).toBe('-5 points (Total: -5 points)');
    replies()
      .find((b) => b.textContent === 'Only the terminal')!
      .click();
    expect(q('.radio-line')?.textContent).toBe('Correct! The link is up.');
    q('.radio-continue')!.click();
    expect(phase()).toBe('idle');
    expect(manager().hasPendingQuiz()).toBe(false);
  });

  it('reports the same score, state and answer order as the quiz box', () => {
    const play = (isField: boolean): { heard: [string, unknown][]; order: (string | undefined)[]; state: unknown } => {
      QuizModal.destroy();
      QuizManager.destroy();
      EventBus.destroy();
      document.body.innerHTML = '<div id="root"></div>';
      Rng.setSeed(7);
      ScenarioManager.getInstance().settings = { ...ScenarioManager.getInstance().settings, isFieldImmersive: isField };
      manager();
      QuizModal.getInstance();
      const heard = listen();
      ask();
      manager().reopenPendingQuiz();
      const buttons = isField ? replies() : [...document.querySelectorAll<HTMLButtonElement>('.quiz-option-btn')];
      const text = (b: HTMLButtonElement): string | undefined => QUESTION.options.find((o) => b.textContent?.includes(o));
      const order = buttons.map(text);
      for (const pick of ['Nothing', 'Everything', 'Only the terminal']) buttons.find((b) => text(b) === pick)!.click();
      (isField ? q('.radio-continue') : q('#quiz-continue-btn'))!.click();

      return { heard, order, state: [manager().isQuizComplete('obj', 0), manager().hasPendingQuiz(), manager().getAttempts('obj', 0), manager().getPointsDeducted('obj', 0)] };
    };
    const box = play(false);
    const radio = play(true);
    expect(box.heard.map(([name]) => name)).toEqual([Events.QUIZ_ANSWERED, Events.QUIZ_ANSWERED, Events.QUIZ_PASSED, Events.QUIZ_COMPLETED]);
    expect(radio).toEqual(box);
  });

  it('shows what was said last when nobody is calling', () => {
    press('r');
    expect(phase()).toBe('log');
    press('r');
    expect(phase()).toBe('idle');
  });

  it.each([Character.SYSTEM, Character.NOTICE, undefined])('lets a person of the mission call when the question names none (%s)', (asked) => {
    const scenarios = ScenarioManager.getInstance();
    const before = scenarios.data;
    scenarios.settings = { ...scenarios.settings, physicalPlant: { site: { mode: 'forward' } } } as never;
    const clip = (character: Character) => ({ character, text: '', audioUrl: '' });
    try {
      scenarios.data = { ...before, dialogClips: { intro: clip(Character.ALEKSANDRA_WYSOCKA), objectives: { other: clip(Character.TOMASZ_WRONA) } } } as never;
      expect(callerOf(asked, 'obj')).toBe(Character.IRENA_MAZUR);
      scenarios.settings.physicalPlant!.site!.mode = 'camp';
      expect(callerOf(asked, 'obj')).toBe(Character.MAREK_DOMANSKI);
      scenarios.settings.physicalPlant!.site!.mode = 'forward';
      expect(callerOf(asked, 'other')).toBe(Character.TOMASZ_WRONA);
      expect(callerOf(Character.ALEKSANDRA_WYSOCKA, 'other')).toBe(Character.ALEKSANDRA_WYSOCKA);
      manager().registerQuiz('obj', 0, QUESTION.question, QUESTION.options, 1, QUESTION.explanation, 5, asked);
      vi.advanceTimersByTime(6000);
      expect(q('.radio-notice-text')?.textContent).toBe('Irena is calling');
      press('f');
      expect(q('.radio-name')?.textContent).toBe('Irena Mazur');
    } finally {
      scenarios.data = before;
      scenarios.settings = { ...scenarios.settings, physicalPlant: undefined } as never;
    }
  });

  it('offers the channels where there are services to ask about, and puts the call down first', () => {
    const asked = vi.fn();
    document.addEventListener(FIELD_CHANNELS, asked);
    press('r');
    expect(q('.radio-channels')).toBeNull();
    press('r');
    vi.spyOn(PhysicalPlantService, 'servicesOrNull').mockReturnValue({ getServiceIds: () => ['a'] } as never);
    document.documentElement.classList.add('field-immersive');
    press('r');
    q('.radio-channels')!.click();
    expect(phase()).toBe('idle');
    expect(asked).toHaveBeenCalledTimes(1);
    ask();
    press('f');
    q('.radio-channels')!.click();
    expect(phase()).toBe('lowered');
    expect(asked).toHaveBeenCalledTimes(2);
    document.documentElement.classList.remove('field-immersive');
    document.removeEventListener(FIELD_CHANNELS, asked);
  });

  it('leaves every other mission with the quiz box', () => {
    ScenarioManager.getInstance().settings = { ...ScenarioManager.getInstance().settings, isFieldImmersive: false };
    ask();
    expect(phase()).not.toBe('ringing');
    press('r');
    expect(q('.radio-call')).toBeNull();
  });
});
