import {
  capabilitiesFor,
  clampSampleRate,
  clampTuning,
  convertToFloat,
  nearestTunerGainDb,
  RADIO_CAPABILITIES,
  RTL_GAIN_STEPS_DB,
  sampleRateValid,
} from '@app/sdr/engine/radio-kinds';
import { RTLSDR_V3_GAIN_STEPS_DB } from '@klgs/equipment/receivers/rtlsdr-blog-v3';
import { describe, expect, it } from 'vitest';

describe('cu8 conversion', () => {
  it('maps 0 to about -1 and 255 to about +1, 127.5 to zero (rftk convention)', () => {
    const out = new Float32Array(4);
    convertToFloat('cu8', Uint8Array.of(0, 255, 128, 127), out);
    expect(out[0]).toBeCloseTo(-1, 6);
    expect(out[1]).toBeCloseTo(1, 6);
    expect(out[2]).toBeCloseTo(0.5 / 127.5, 6);
    expect(out[3]).toBeCloseTo(-0.5 / 127.5, 6);
  });
  it('matches rftk convertIq for every byte value', async () => {
    const { convertIq } = await import('../../lib/rftk/packages/dsp/src/kernels');
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    const mine = new Float32Array(256);
    const theirs = new Float32Array(256);
    convertToFloat('cu8', all, mine);
    convertIq('cu8', all, theirs);
    expect(Array.from(mine)).toEqual(Array.from(theirs));
  });
  it('leaves the HackRF signed 8-bit scale at v/128', () => {
    const out = new Float32Array(3);
    convertToFloat('cs8', Uint8Array.of(0x80, 0x7f, 0), out);
    expect(Array.from(out)).toEqual([-1, 127 / 128, 0]);
  });
  it('honours the byte offset of a block view', () => {
    const buf = new Uint8Array([9, 9, 0, 255]).buffer;
    const out = new Float32Array(2);
    convertToFloat('cu8', new Uint8Array(buf, 2, 2), out);
    expect(out[0]).toBeCloseTo(-1, 6);
    expect(out[1]).toBeCloseTo(1, 6);
  });
});

describe('capability tables', () => {
  it('keeps the HackRF numbers the engine already used', () => {
    const c = capabilitiesFor('hackrf');
    expect(c.wireFormat).toBe('cs8');
    expect(c.defaultSampleRateHz).toBe(8_000_000);
    expect(c.usableFraction).toBe(0.84);
    expect(c.gain.model).toBe('lna-vga');
  });
  it('describes the RTL-SDR', () => {
    const c = capabilitiesFor('rtlsdr');
    expect(c.wireFormat).toBe('cu8');
    expect(c.defaultSampleRateHz).toBe(2_000_000);
    expect(c.tuning.minHz).toBeGreaterThanOrEqual(24e6);
    expect(c.tuning.maxHz).toBeLessThanOrEqual(1_766e6);
    expect(c.gain.model).toBe('tuner-steps');
  });
  it('lists only sample rates the radio can run', () => {
    for (const kind of ['hackrf', 'rtlsdr'] as const) {
      expect(RADIO_CAPABILITIES[kind].sampleRateChoicesHz.every((hz) => sampleRateValid(kind, hz))).toBe(true);
      expect(sampleRateValid(kind, RADIO_CAPABILITIES[kind].defaultSampleRateHz)).toBe(true);
    }
  });
  it('knows the RTL-SDR gaps in its sample rates', () => {
    expect(sampleRateValid('rtlsdr', 250_000)).toBe(true);
    expect(sampleRateValid('rtlsdr', 600_000)).toBe(false);
    expect(sampleRateValid('rtlsdr', 3_200_000)).toBe(true);
    expect(sampleRateValid('rtlsdr', 8_000_000)).toBe(false);
    expect(sampleRateValid('hackrf', 8_000_000)).toBe(true);
    expect(sampleRateValid('hackrf', 1_000_000)).toBe(false);
  });
  it('moves an impossible rate or frequency to the nearest possible one', () => {
    expect(clampSampleRate('rtlsdr', 8_000_000)).toBe(3_200_000);
    expect(clampSampleRate('rtlsdr', 600_000)).toBe(300_000);
    expect(clampSampleRate('rtlsdr', 800_000)).toBe(900_001);
    expect(clampSampleRate('rtlsdr', 2_048_000)).toBe(2_048_000);
    expect(clampTuning('rtlsdr', 1e6)).toBe(24e6);
    expect(clampTuning('rtlsdr', 2.4e9)).toBe(1_766e6);
    expect(clampTuning('rtlsdr', 100e6)).toBe(100e6);
  });
  it('uses the gain table of the receiver model', () => {
    expect(Array.from(RTL_GAIN_STEPS_DB)).toEqual(Array.from(RTLSDR_V3_GAIN_STEPS_DB));
  });
  it('snaps a wanted gain to a table step', () => {
    expect(nearestTunerGainDb(30)).toBe(29.7);
    expect(nearestTunerGainDb(-5)).toBe(0);
    expect(nearestTunerGainDb(99)).toBe(RTL_GAIN_STEPS_DB.at(-1));
  });
});
