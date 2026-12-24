/**
 * @file hints - The one line that says what the buttons do now
 */

/** What the player used last. A mouse shows the signs of the keyboard beside it. */
export type Device = 'mouse' | 'keys' | 'pad' | 'touch';
export type HintScene = 'room' | 'unit' | 'question' | 'panel' | 'cable';
export type Hint = readonly [sign: string, words: string];

const PAD: Readonly<Record<HintScene, readonly Hint[]>> = {
  room: [
    ['D-pad', 'Move'],
    ['A', 'Choose'],
    ['B', 'Back'],
    ['LB RB', 'Places'],
    ['Right stick', 'Look'],
    ['Y', 'Sit down'],
  ],
  unit: [
    ['D-pad', 'Move'],
    ['A', 'Choose'],
    ['B', 'Step back'],
    ['Right stick', 'Look'],
    ['Y', 'Sit down'],
  ],
  question: [
    ['D-pad', 'Move'],
    ['A', 'Answer'],
    ['B', 'Fold'],
    ['Right stick', 'Look'],
  ],
  panel: [
    ['D-pad', 'Scroll'],
    ['B', 'Close'],
  ],
  cable: [
    ['D-pad', 'Next cable'],
    ['A', 'Done'],
    ['B', 'Put down'],
  ],
};
const KEYS: Readonly<Record<HintScene, readonly Hint[]>> = {
  room: [
    ['← →', 'Places'],
    ['Tab', 'Controls'],
    ['Enter', 'Choose'],
    ['Esc', 'Back'],
  ],
  unit: [
    ['← →', 'Places'],
    ['Tab', 'Controls'],
    ['Enter', 'Choose'],
    ['Esc', 'Step back'],
  ],
  question: [
    ['Arrows', 'Move'],
    ['Enter', 'Answer'],
    ['Esc', 'Fold'],
  ],
  panel: [
    ['Tab', 'Controls'],
    ['Esc', 'Close'],
  ],
  cable: [
    ['↑ ↓', 'Next cable'],
    ['Esc', 'Put down'],
  ],
};
const TOUCH: Readonly<Record<HintScene, readonly Hint[]>> = {
  room: [
    ['Tap', 'Go there'],
    ['Drag', 'Look around'],
  ],
  unit: [
    ['Tap', 'Use a button'],
    ['Drag', 'Look around'],
  ],
  question: [
    ['Tap', 'Answer'],
    ['Fold', 'See the unit'],
  ],
  panel: [['Drag', 'Scroll']],
  cable: [['Tap', 'Choose a cable']],
};

export function hintsFor(device: Device, scene: HintScene): readonly Hint[] {
  if (device === 'pad') return PAD[scene];

  return device === 'touch' ? TOUCH[scene] : KEYS[scene];
}

/** Beside the hints of a place, how to get to a question that waits */
const FOLD_SIGN: Readonly<Record<Device, string>> = { pad: 'X', keys: 'F', mouse: 'F', touch: '' };

export function showHints(line: HTMLElement, device: Device, scene: HintScene, hasQuestion = false): void {
  const sign = hasQuestion && (scene === 'room' || scene === 'unit') ? FOLD_SIGN[device] : '';
  const hints: readonly Hint[] = sign ? [...hintsFor(device, scene), [sign, 'Question']] : hintsFor(device, scene);
  const key = `${device} ${scene} ${sign}`;
  if (line.dataset.hints === key) return;
  line.dataset.hints = key;
  line.replaceChildren(
    ...hints.map(([mark, words]) => {
      const hint = document.createElement('span');
      hint.append(Object.assign(document.createElement('kbd'), { textContent: mark }), ` ${words}`);

      return hint;
    })
  );
}
