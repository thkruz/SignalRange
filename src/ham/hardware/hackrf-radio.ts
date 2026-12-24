/**
 * @file hackrf-radio - A HackRF One on USB, read through the browser's WebUSB
 * @description Wraps the rftk HackRF source (lib/rftk/packages/iq-sources/src/hackrf-webusb.ts), which can only
 * receive: it has no transmit request at all. The browser asks the user to pick the radio; that needs a click, a
 * Chromium browser and a page served over https or from localhost.
 * Not used by SignalRange, which is a simulation only: kept until SignalBench has its own copy.
 */

import { detectRadioKind, SDR_USB_FILTERS } from '@app/sdr/engine/radio-kinds';
import { HACKRF_USB_FILTERS, HackrfWebusbSource, type UsbDeviceLike } from '@rftk/iq-hackrf';
import type { IqBlock, RealRadio, RealRadioGain } from './real-radio';
import { RtlsdrRadio } from './rtlsdr-radio';

/** Sample rate the SDR program runs the radio at, Hz */
export const HACKRF_SAMPLE_RATE_HZ = 2_048_000;
const TRANSFER_BYTES = 262_144;

interface UsbLike {
  requestDevice(o: { filters: readonly { vendorId: number; productId: number }[] }): Promise<UsbDeviceLike>;
}

/** Can this browser reach a USB radio at all */
export function webUsbAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'usb' in navigator;
}

/** Ask the user to pick a HackRF. Must be called from a click. Resolves null when they close the chooser. */
export async function requestHackrf(start: { centerHz: number; gain: RealRadioGain }): Promise<HackrfRadio | null> {
  const usb = (navigator as unknown as { usb?: UsbLike }).usb;
  if (!usb) {
    throw new Error('This browser cannot reach USB radios. Use Chrome, Edge or another Chromium browser.');
  }
  let device: UsbDeviceLike;
  try {
    device = await usb.requestDevice({ filters: HACKRF_USB_FILTERS });
  } catch (e) {
    if (e instanceof Error && e.name === 'NotFoundError') return null;
    throw e;
  }

  return new HackrfRadio(device, start.centerHz, start.gain);
}

/**
 * Ask the user to pick any supported radio (HackRF or RTL-SDR; a KerberosSDR lists four tuners). Must be called from a
 * click. The driver follows from the USB ids of the device picked. Resolves null when they close the chooser.
 */
export async function requestUsbRadio(start: { centerHz: number; gain: RealRadioGain }): Promise<RealRadio | null> {
  const usb = (navigator as unknown as { usb?: UsbLike }).usb;
  if (!usb) {
    throw new Error('This browser cannot reach USB radios. Use Chrome, Edge or another Chromium browser.');
  }
  let device: UsbDeviceLike;
  try {
    device = await usb.requestDevice({ filters: SDR_USB_FILTERS });
  } catch (e) {
    if (e instanceof Error && e.name === 'NotFoundError') return null;
    throw e;
  }
  const kind = detectRadioKind(device as unknown as { vendorId: number; productId: number });
  if (kind === 'rtlsdr') return new RtlsdrRadio(device, start.centerHz, start.gain);
  if (kind === 'hackrf') return new HackrfRadio(device, start.centerHz, start.gain);
  throw new Error('That device is not a radio this program supports.');
}

export class HackrfRadio implements RealRadio {
  readonly kind = 'hackrf' as const;
  readonly retunable = true;
  readonly sampleRateHz = HACKRF_SAMPLE_RATE_HZ;
  readonly maxBlockSamples = TRANSFER_BYTES / 2;
  private readonly source_: HackrfWebusbSource;
  private centerHz_: number;
  private retuned_ = false;

  constructor(
    private readonly device_: UsbDeviceLike,
    centerHz: number,
    gain: RealRadioGain
  ) {
    this.centerHz_ = Math.round(centerHz);
    this.source_ = new HackrfWebusbSource(device_, {
      centerFrequencyHz: this.centerHz_,
      sampleRateHz: HACKRF_SAMPLE_RATE_HZ,
      lnaGainDb: gain.lnaDb,
      vgaGainDb: gain.vgaDb,
      transferBytes: TRANSFER_BYTES,
    });
  }

  get label(): string {
    const serial = this.device_.serialNumber ? ` ${this.device_.serialNumber.slice(-8)}` : '';

    return `${this.device_.productName ?? 'HackRF One'}${serial}`;
  }

  get centerHz(): number {
    return this.centerHz_;
  }

  async start(onBlock: (b: IqBlock) => void, onError: (message: string) => void): Promise<void> {
    await this.source_.start({
      pressure: 'ok',
      whenReady: () => Promise.resolve(),
      fail: (e) => onError(e.message),
      push: (frame) => {
        const discontinuity = this.retuned_ || (frame.events?.length ?? 0) > 0;
        this.retuned_ = false;
        onBlock({ data: frame.data as Int8Array, format: 'cs8', count: frame.count, discontinuity });

        return { accepted: frame.count, droppedSamples: 0n };
      },
    });
  }

  async retune(centerHz: number): Promise<void> {
    const hz = Math.round(centerHz);
    if (hz === this.centerHz_) return;
    this.centerHz_ = hz;
    this.retuned_ = true;
    await this.source_.retune(hz);
  }

  async setGain(g: RealRadioGain): Promise<void> {
    await this.source_.setGain({ lnaGainDb: g.lnaDb, vgaGainDb: g.vgaDb });
  }

  async dispose(): Promise<void> {
    await this.source_.dispose();
  }
}
