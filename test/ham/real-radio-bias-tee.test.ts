/**
 * @file real-radio-bias-tee - The real-radio block of the SDR program: antenna-power (bias tee) status and refusals
 * The receiver and radio are fakes; no USB device is opened.
 */
import { buildRealRadioControls } from '@app/ham/hardware/real-radio-controls';
import type { RealReceiver } from '@app/ham/hardware/real-receiver';
import { RtlsdrRadio } from '@app/ham/hardware/rtlsdr-radio';
import { BIAS_TEE_STILL_ON_TEXT, BIAS_TEE_SWITCHED_OFF_NOTE, BIAS_TEE_UNVERIFIED_TEXT } from '@app/sdr/engine/bias-tee';
import { afterEach, describe, expect, it } from 'vitest';

const STILL_ON_RAW = 'bias tee still reads on after the off write; unplug the radio and plug it in again to clear it [bias tee: observed on, off-write still-on]';
const UNREAD_RAW =
  'the bias tee state could not be read, so it cannot be shown to be off; unplug the radio and plug it in again to clear it, then retry [bias tee: observed unknown, off-write unverified]';

function rig(real: Record<string, unknown>) {
  const said: string[] = [];
  const controls = buildRealRadioControls({ gain: { lnaDb: 16, vgaDb: 16 }, level: () => null, error: '', radio: null, ...real } as unknown as RealReceiver, {
    tunedHz: () => 98.3e6,
    say: (m) => void said.push(m),
  });
  document.body.append(controls.el);
  controls.sync();

  return { controls, said, status: document.querySelector<HTMLElement>('[data-testid="ham-real-status"]') as HTMLElement };
}

const radio = (biasTee: unknown) => ({ kind: 'rtlsdr', label: 'RTL-SDR', centerHz: 98.3e6, biasTee });

describe('real radio block: bias tee', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it.each([
    [STILL_ON_RAW, BIAS_TEE_STILL_ON_TEXT],
    [UNREAD_RAW, BIAS_TEE_UNVERIFIED_TEXT],
  ])('shows a refused start in plain words and keeps the raw error', (raw, plain) => {
    const { status } = rig({ error: raw });
    expect(status.textContent).toBe(plain);
    expect(status.dataset.rawMessage).toBe(raw);
  });

  it('leaves an unrelated start error unchanged', () => {
    const { status } = rig({ error: 'No RTL-SDR is available to this page.' });
    expect(status.textContent).toBe('No RTL-SDR is available to this page.');
  });

  it('adds the note after a verified switch-off and nothing for a radio that was already off', () => {
    const on = rig({ radio: radio({ biasTeeObserved: 'on', biasTeeForcedOff: 'verified' }) });
    expect(on.status.textContent).toContain(BIAS_TEE_SWITCHED_OFF_NOTE);
    document.body.replaceChildren();
    const off = rig({ radio: radio({ biasTeeObserved: 'off', biasTeeForcedOff: 'not-needed' }) });
    expect(off.status.textContent).not.toContain('bias tee');
  });

  it('the real-path radio reports the driver status it holds', () => {
    const device = { vendorId: 0x0bda, productId: 0x2838, productName: 'RTL-SDR', serialNumber: '001' };
    const r = new RtlsdrRadio(device as never, 98.3e6, { lnaDb: 0, vgaDb: 0 });
    // Not started: the driver has read nothing yet, and says so
    expect(r.biasTee).toEqual({ biasTeeObserved: 'unknown', biasTeeForcedOff: 'not-checked' });
  });
});
