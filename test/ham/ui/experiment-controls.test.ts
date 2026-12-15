import { experimentControls } from '../../../src/ham/ui/experiment-controls';

const make = (needsConfirm: boolean) => {
  const calls: string[] = [];
  const el = experimentControls({
    className: 'x-controls',
    resetNeedsConfirm: () => needsConfirm,
    onReset: () => calls.push('reset'),
    onLeave: () => calls.push('leave'),
  });
  document.body.append(el);

  return { el, calls };
};
const btn = (cls: string): HTMLButtonElement => document.querySelector<HTMLButtonElement>(`.x-controls__${cls}`)!;

describe('experiment controls', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('resets at once when no work would be lost, asks before Leave', () => {
    const { calls } = make(false);
    btn('reset').click();
    expect(calls).toEqual(['reset']);
    btn('leave').click();
    expect(calls).toEqual(['reset']);
    expect(document.querySelector('.x-controls__question')?.textContent).toContain('Leave the experiment');
    btn('yes').click();
    expect(calls).toEqual(['reset', 'leave']);
  });

  it('asks before a reset that would clear recorded readings, and Escape or Keep going backs out with focus restored', () => {
    const { calls } = make(true);
    btn('reset').click();
    expect(calls).toEqual([]);
    expect(document.activeElement).toBe(btn('keep'));
    btn('keep').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(document.querySelector('.x-controls__question')).toBeNull();
    expect(document.activeElement).toBe(btn('reset'));
    btn('reset').click();
    btn('keep').click();
    expect(calls).toEqual([]);
    btn('reset').click();
    btn('yes').click();
    expect(calls).toEqual(['reset']);
  });
});
