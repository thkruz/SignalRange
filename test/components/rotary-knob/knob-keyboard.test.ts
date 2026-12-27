import { vi } from 'vitest';
import { ContinuousRotaryKnob } from '../../../src/components/rotary-knob/continuous-rotary-knob';
import { RotaryKnob } from '../../../src/components/rotary-knob/rotary-knob';
import { AntennaUIBasic } from '../../../src/equipment/antenna/antenna-ui-basic';
import { AntennaUIStandard } from '../../../src/equipment/antenna/antenna-ui-standard';
import { createRFFrontEnd } from '../../../src/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '../../../src/events/event-bus';
import { Events } from '../../../src/events/events';

Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: vi.fn().mockResolvedValue(undefined) });

const show = <T extends { html: string; dom: HTMLElement }>(knob: T): T => {
  document.body.innerHTML = knob.html;
  EventBus.getInstance().emit(Events.DOM_READY);

  return knob;
};
const press = (el: HTMLElement, key: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(event);

  return event;
};
const said = (el: HTMLElement): (string | null)[] => ['role', 'aria-label', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext'].map((a) => el.getAttribute(a));

afterEach(() => {
  EventBus.destroy();
  document.body.innerHTML = '';
});

describe('RotaryKnob by keyboard (#286)', () => {
  const make = (onTurn = vi.fn()) => ({ onTurn, knob: show(RotaryKnob.create('k', 20, 0, 65, 2, onTurn, undefined, { label: 'BUC gain', unit: 'dB' })) });

  it('tells its name, range, value and unit, and takes the focus', () => {
    const { knob } = make();
    expect(said(knob.dom)).toEqual(['slider', 'BUC gain', '0', '65', '20', '20.0 dB']);
    knob.dom.focus();
    expect(document.activeElement).toBe(knob.dom);
  });

  it.each([
    ['ArrowUp', 22],
    ['ArrowRight', 22],
    ['ArrowDown', 18],
    ['ArrowLeft', 18],
    ['PageUp', 40],
    ['PageDown', 0],
    ['Home', 0],
    ['End', 65],
  ])('%s turns it to %d', (key, value) => {
    const { knob, onTurn } = make();
    expect(press(knob.dom, key).defaultPrevented).toBe(true);
    expect(onTurn).toHaveBeenCalledExactlyOnceWith(value);
    expect(said(knob.dom).slice(4)).toEqual([String(value), `${value.toFixed(1)} dB`]);
  });

  it('keeps its keys from the page behind it, and leaves the others alone', () => {
    const { knob, onTurn } = make();
    const behind = vi.fn();
    document.addEventListener('keydown', behind);
    press(knob.dom, 'ArrowUp');
    expect(behind).not.toHaveBeenCalled();
    expect(press(knob.dom, 'Tab').defaultPrevented).toBe(false);
    press(knob.dom, 'ArrowUp', { ctrlKey: true });
    document.removeEventListener('keydown', behind);
    expect(behind).toHaveBeenCalledTimes(2);
    expect(onTurn).toHaveBeenCalledTimes(1);
  });

  it('does not turn while it is disabled, and says so', () => {
    const { knob, onTurn } = make();
    knob.setEnabled(false, 'Manual only');
    press(knob.dom, 'ArrowUp');
    expect(onTurn).not.toHaveBeenCalled();
    expect(knob.dom.getAttribute('aria-disabled')).toBe('true');
    knob.setEnabled(true);
    press(knob.dom, 'ArrowUp');
    expect(onTurn).toHaveBeenCalledWith(22);
  });

  it('says the text on the knob when there is one, also after sync', () => {
    const knob = show(RotaryKnob.create('k', 0, 0, 13, 1, undefined, 'OFF', { label: 'IF filter bandwidth' }));
    expect(knob.dom.getAttribute('aria-valuetext')).toBe('OFF');
    knob.valueOverride = '30 kHz';
    knob.sync(1);
    expect(said(knob.dom).slice(4)).toEqual(['1', '30 kHz']);
  });
});

describe('ContinuousRotaryKnob by keyboard (#287)', () => {
  const make = () => {
    const onTurn = vi.fn();
    const span = { value: 5 };
    const knob = show(ContinuousRotaryKnob.create('c', 0, 10, onTurn, 'Minor Tick', { label: 'Minor Tick', valueText: () => `Span ${span.value} MHz` }));

    return { knob, onTurn, span };
  };

  it('is a spinbutton without limits that says the setting it changes', () => {
    const { knob, onTurn, span } = make();
    expect(said(knob.dom)).toEqual(['spinbutton', 'Minor Tick', null, null, '0', 'Span 5 MHz']);
    onTurn.mockImplementation(() => (span.value = 6));
    press(knob.dom, 'ArrowUp');
    expect(knob.dom.getAttribute('aria-valuetext')).toBe('Span 6 MHz');
    span.value = 7;
    knob.dom.focus();
    expect(knob.dom.getAttribute('aria-valuetext')).toBe('Span 7 MHz');
  });

  it.each([
    ['ArrowUp', {}, 10],
    ['ArrowLeft', {}, -10],
    ['ArrowRight', { shiftKey: true }, 1],
    ['ArrowDown', { shiftKey: true }, -1],
    ['PageUp', {}, 100],
    ['PageDown', {}, -100],
  ])('%s %o turns it by %d', (key, init, delta) => {
    const { knob, onTurn } = make();
    press(knob.dom, key, init);
    expect(onTurn).toHaveBeenCalledExactlyOnceWith(delta);
    expect(knob.getAngle()).toBe(delta);
  });

  it('adds fine steps up without rounding them away', () => {
    const { knob } = make();
    for (let i = 0; i < 3; i++) press(knob.dom, 'ArrowUp', { shiftKey: true });
    expect(knob.getAngle()).toBe(3);
  });
});

describe('the knobs of the equipment panels', () => {
  const names = (): (string | null)[] => [...document.querySelectorAll('.rotary-knob')].map((k) => k.getAttribute('aria-label'));

  it.each([
    ['standard antenna', () => new AntennaUIStandard('root'), ['Antenna azimuth command', 'Antenna elevation command', 'Antenna polarization skew']],
    ['basic antenna', () => new AntennaUIBasic('root'), ['Antenna azimuth command', 'Antenna elevation command']],
    [
      'RF front end',
      () => createRFFrontEnd('root'),
      ['BUC gain', 'BUC local oscillator frequency', 'HPA back-off', 'IF filter bandwidth', 'LNB gain', 'LNB local oscillator frequency'],
    ],
  ])('%s: every knob has a name of its own', (_, build, expected) => {
    window.signalRange ??= {} as typeof window.signalRange;
    document.body.innerHTML = '<div id="root"></div>';
    build();
    expect(names().sort()).toEqual(expected);
  });
});
