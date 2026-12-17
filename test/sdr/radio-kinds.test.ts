import {
  capabilitiesFor,
  clampSampleRate,
  clampTuning,
  convertToFloat,
  detectRadioKind,
  nearestTunerGainDb,
  RADIO_CAPABILITIES,
  RTL_GAIN_STEPS_DB,
  radioIdentity,
  SDR_USB_FILTERS,
  sampleRateValid,
  usbIdsFor,
} from '@app/sdr/engine/radio-kinds';
import { describe, expect, it } from 'vitest';

describe('detectRadioKind', () => {
  it('knows the HackRF One', () => {
    expect(detectRadioKind({ vendorId: 0x1d50, productId: 0x6089 })).toBe('hackrf');
  });
  it('knows both RTL2832U ids', () => {
    expect(detectRadioKind({ vendorId: 0x0bda, productId: 0x2838 })).toBe('rtlsdr');
    expect(detectRadioKind({ vendorId: 0x0bda, productId: 0x2832 })).toBe('rtlsdr');
  });
  it('refuses anything else', () => {
    expect(detectRadioKind({ vendorId: 0x0bda, productId: 0x0001 })).toBeNull();
    expect(detectRadioKind({ vendorId: 0x1d50, productId: 0x604b })).toBeNull();
  });
  it('offers every supported id in the chooser', () => {
    expect(SDR_USB_FILTERS).toHaveLength(3);
    expect(SDR_USB_FILTERS.every((f) => detectRadioKind(f) !== null)).toBe(true);
    expect(usbIdsFor('hackrf')).toHaveLength(1);
    expect(usbIdsFor('rtlsdr')).toHaveLength(2);
  });
});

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
    expect(c.exactLossCounts).toBe(false);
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
  it('uses the driver gain table and USB ids', async () => {
    const d = await import('../../lib/rftk/packages/iq-sources/src/rtlsdr-webusb');
    expect(Array.from(RTL_GAIN_STEPS_DB)).toEqual(Array.from(d.RTLSDR_R820T_GAINS_DB));
    expect(usbIdsFor('rtlsdr')).toEqual(d.RTLSDR_USB_FILTERS);
  });
  it('snaps a wanted gain to a table step', () => {
    expect(nearestTunerGainDb(30)).toBe(29.7);
    expect(nearestTunerGainDb(-5)).toBe(0);
    expect(nearestTunerGainDb(99)).toBe(RTL_GAIN_STEPS_DB.at(-1));
  });
});

describe('radioIdentity', () => {
  it('names the four KerberosSDR tuners', () => {
    for (const n of [1, 2, 3, 4]) {
      expect(radioIdentity({ productName: 'KerberosSDR', serialNumber: `00${n}` })).toBe(`KerberosSDR tuner ${n}`);
    }
  });
  it('shows product name and serial for anything else', () => {
    expect(radioIdentity({ productName: 'KerberosSDR', serialNumber: '005' })).toBe('KerberosSDR 005');
    expect(radioIdentity({ productName: 'Generic RTL2832U', serialNumber: '001' })).toBe('Generic RTL2832U 001');
    expect(radioIdentity({ serialNumber: null })).toBe('RTL-SDR');
  });
  it('keeps the HackRF label of the old controls (last 8 of the serial)', () => {
    expect(radioIdentity({ productName: 'HackRF One', serialNumber: '0000000000000000a06063c8215fa3c7' }, 'hackrf')).toBe('HackRF One 215fa3c7');
  });
});
