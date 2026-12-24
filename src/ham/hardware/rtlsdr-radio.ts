/**
 * @file rtlsdr-radio - An RTL-SDR family radio on USB (one tuner of a KerberosSDR included), read through WebUSB
 * @description Wraps the rftk RTL-SDR source (lib/rftk/packages/iq-sources/src/rtlsdr-webusb.ts). Receive only. Samples
 * are unsigned 8-bit (cu8).
 * Not used by SignalRange, which is a simulation only: kept until SignalBench has its own copy.
 */

import { type BiasTeeStatus, biasTeeStatusOf } from '@app/sdr/engine/bias-tee';
import { capabilitiesFor, clampTuning, nearestTunerGainDb, radioIdentity } from '@app/sdr/engine/radio-kinds';
import type { UsbDeviceLike } from '@rftk/iq-hackrf';
import { RtlsdrWebusbSource } from '@rftk/iq-rtlsdr';
import type { IqBlock, RealRadio, RealRadioGain } from './real-radio';

const TRANSFER_BYTES = 262_144;
const caps = capabilitiesFor('rtlsdr');

/** Sample rate the SDR program runs an RTL-SDR at, Hz */
export const RTLSDR_SAMPLE_RATE_HZ = caps.defaultSampleRateHz;

export class RtlsdrRadio implements RealRadio {
  readonly kind = 'rtlsdr' as const;
  readonly retunable = true;
  readonly sampleRateHz = RTLSDR_SAMPLE_RATE_HZ;
  readonly maxBlockSamples = TRANSFER_BYTES / 2;
  private readonly source_: RtlsdrWebusbSource;
  private centerHz_: number;
  private retuned_ = false;

  constructor(
    private readonly device_: UsbDeviceLike,
    centerHz: number,
    gain: RealRadioGain
  ) {
    this.centerHz_ = Math.round(clampTuning('rtlsdr', centerHz));
    this.source_ = new RtlsdrWebusbSource(device_, {
      centerFrequencyHz: this.centerHz_,
      sampleRateHz: RTLSDR_SAMPLE_RATE_HZ,
      tunerGainDb: RtlsdrRadio.gainOf_(gain),
      transferBytes: TRANSFER_BYTES,
    });
  }

  private static gainOf_(g: RealRadioGain): number | 'auto' {
    return g.tunerDb === undefined || g.tunerDb === 'auto' ? 'auto' : nearestTunerGainDb(g.tunerDb);
  }

  get label(): string {
    return radioIdentity(this.device_, 'rtlsdr');
  }

  get centerHz(): number {
    return this.centerHz_;
  }

  /** What the driver read from the antenna-power register at the last start */
  get biasTee(): BiasTeeStatus | null {
    return biasTeeStatusOf(this.source_.info.hardware);
  }

  async start(onBlock: (b: IqBlock) => void, onError: (message: string) => void): Promise<void> {
    await this.source_.start({
      pressure: 'ok',
      whenReady: () => Promise.resolve(),
      fail: (e) => onError(e.message),
      push: (frame) => {
        const discontinuity = this.retuned_ || (frame.events?.length ?? 0) > 0;
        this.retuned_ = false;
        onBlock({ data: frame.data as Uint8Array, format: 'cu8', count: frame.count, discontinuity });

        return { accepted: frame.count, droppedSamples: 0n };
      },
    });
  }

  async retune(centerHz: number): Promise<void> {
    const hz = Math.round(clampTuning('rtlsdr', centerHz));
    if (hz === this.centerHz_) {
      return;
    }
    this.centerHz_ = hz;
    this.retuned_ = true;
    await this.source_.retune(hz);
  }

  async setGain(g: RealRadioGain): Promise<void> {
    await this.source_.setGain({ tunerGainDb: RtlsdrRadio.gainOf_(g) });
  }

  async dispose(): Promise<void> {
    await this.source_.dispose();
  }
}
