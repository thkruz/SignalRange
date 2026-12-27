/** What a screen reader says about a knob. The visible label stands next to the knob, so the name is given in full. */
export interface KnobAccess {
  /** The full name, for example "BUC gain" */
  label: string;
  /** Said after the value, for example "dB" */
  unit?: string;
  /** For a knob whose own position means nothing: the value it changes now */
  valueText?: () => string;
}

/** The arrow keys turn a knob one step up or down; null for any other key */
export const arrowTurn = (key: string): 1 | -1 | null => {
  if (key === 'ArrowUp' || key === 'ArrowRight') return 1;
  if (key === 'ArrowDown' || key === 'ArrowLeft') return -1;

  return null;
};

/** Knobs are synced on every frame, and a screen reader may read each write out */
export const setAttributeIfChanged = (el: HTMLElement, name: string, value: string): void => {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
};
