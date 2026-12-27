import { BEHAVIORS } from '@app/cctv/indoor/behaviors';
import { lampWords, unitName } from '@app/cctv/indoor/lamp-words';
import { describe, expect, it } from 'vitest';

describe('lamp words', () => {
  it('names each lamp with its state, off included', () => {
    expect(lampWords(['power', 'fault', 'alarm'], { power: 'green', alarm: 'red blink', fault: false })).toBe('Lamps: power green; fault off; alarm red, blinking');
  });

  it('names the lit lamps of a unit that has many, and counts the rest', () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    expect(lampWords(names, { a: 'green', c: 'amber' })).toBe('Lamps: a green; c amber; 6 off');
    const full = Object.fromEntries(names.map((n) => [n, n === 'h' ? 'red blink' : 'green']));
    expect(lampWords(names, full)).toBe('Lamps: h red, blinking; 7 green');
  });

  it('has words for every lamp a behavior lights', () => {
    for (const [id, behavior] of Object.entries(BEHAVIORS)) {
      const lamps = behavior.lamps?.(behavior.defaults, ['power']) ?? {};
      const names = Object.keys(lamps);
      if (names.length > 0) expect(lampWords(names, lamps), id).toMatch(/^Lamps: /u);
    }
  });

  it('calls a unit what a player would', () => {
    expect(unitName('rx-modem.2')).toBe('Receive modem 2');
    expect(unitName('net-switch')).toBe('Net switch');
    expect(unitName('rack-buc.A')).toBe('Rack BUC A');
  });
});
