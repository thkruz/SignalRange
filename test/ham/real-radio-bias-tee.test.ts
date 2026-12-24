/**
 * @file real-radio-bias-tee - Antenna power (bias tee) status in the radio code that waits for SignalBench: no USB device is opened.
 */
import { RtlsdrRadio } from '@app/ham/hardware/rtlsdr-radio';
import { describe, expect, it } from 'vitest';

describe('bias tee in the radio code', () => {
  it('the real-path radio reports the driver status it holds', () => {
    const device = { vendorId: 0x0bda, productId: 0x2838, productName: 'RTL-SDR', serialNumber: '001' };
    const r = new RtlsdrRadio(device as never, 98.3e6, { lnaDb: 0, vgaDb: 0 });
    // Not started: the driver has read nothing yet, and says so
    expect(r.biasTee).toEqual({ biasTeeObserved: 'unknown', biasTeeForcedOff: 'not-checked' });
  });
});
