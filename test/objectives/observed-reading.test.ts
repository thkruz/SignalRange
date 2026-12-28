import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isReadingOnScreen, observedReading } from '../../src/objectives/observed-reading';

const rect = (top: number, height: number): DOMRect => ({ top, height, bottom: top + height, left: 0, right: 100, width: 100, x: 0, y: top }) as DOMRect;

describe('observed reading', () => {
  let box: HTMLElement;
  let reading: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = '<div id="box" style="overflow-y: auto"><span id="reading">Valid</span></div>';
    box = document.getElementById('box')!;
    reading = document.getElementById('reading')!;
    Object.defineProperty(box, 'scrollHeight', { value: 2000 });
    Object.defineProperty(box, 'clientHeight', { value: 400 });
    vi.spyOn(box, 'getBoundingClientRect').mockReturnValue(rect(100, 400));
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  const at = (top: number, height = 20): boolean => {
    vi.spyOn(reading, 'getBoundingClientRect').mockReturnValue(rect(top, height));
    return isReadingOnScreen('reading');
  };

  it('counts a reading in view and not one scrolled out of its box or the window', () => {
    expect(at(200)).toBe(true);
    expect(at(600)).toBe(false);
    expect(at(20)).toBe(false);
    expect(at(window.innerHeight + 200)).toBe(false);
  });

  it('never blocks a row whose reading cannot be measured', () => {
    expect(at(5000, 0)).toBe(true);
    expect(isReadingOnScreen('no-such-reading')).toBe(true);
  });

  it('asks for the reading only on RX Analysis', () => {
    expect(observedReading('rx-key-status', 'rx-analysis')?.panel).toBe('RX Decryption');
    expect(observedReading('rx-key-status', 'dashboard')).toBeNull();
    expect(observedReading('beacon-locked', 'rx-analysis')).toBeNull();
  });
});
