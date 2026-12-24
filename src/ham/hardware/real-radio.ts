/**
 * @file real-radio - Sources of real IQ samples: a radio on USB, or a recording of one
 * @description The SDR program reads either through one small interface, so a recording can stand in for the radio in
 * tests and on machines with no hardware. Receive only: nothing here can make a radio transmit.
 * Not used by SignalRange, which is a simulation only: kept until SignalBench has its own copy.
 */

import type { BiasTeeStatus } from '@app/sdr/engine/bias-tee';
import type { IqWireFormat } from './receiver-dsp';

export interface IqBlock {
  /** Interleaved I and Q, one byte each */
  data: Int8Array | Uint8Array;
  format: IqWireFormat;
  /** Complex samples in `data` */
  count: number;
  /** True when samples were lost or the tuning changed just before this block */
  discontinuity: boolean;
}

export interface RealRadioGain {
  /** HackRF RF-side (LNA) gain, dB: 0 to 40 in steps of 8 */
  lnaDb: number;
  /** HackRF baseband (VGA) gain, dB: 0 to 62 in steps of 2 */
  vgaDb: number;
  /** RTL-SDR tuner gain, dB (a table step) or 'auto'. HackRF radios ignore it. */
  tunerDb?: number | 'auto';
}

export interface RealRadio {
  /** Shown in the SDR program's device line */
  readonly label: string;
  readonly kind: 'hackrf' | 'rtlsdr' | 'recording';
  readonly sampleRateHz: number;
  /** Largest block `onBlock` will deliver, complex samples */
  readonly maxBlockSamples: number;
  /** Centre frequency the samples are tuned to now, Hz */
  readonly centerHz: number;
  /** False for a recording: its centre frequency is whatever was recorded */
  readonly retunable: boolean;
  /** RTL-SDR only: antenna power (bias tee) as the driver found it at start; null before a start or on other radios */
  readonly biasTee?: BiasTeeStatus | null;
  start(onBlock: (b: IqBlock) => void, onError: (message: string) => void): Promise<void>;
  retune(centerHz: number): Promise<void>;
  setGain(g: RealRadioGain): Promise<void>;
  dispose(): Promise<void>;
}

/** The fields this program reads from a SigMF metadata file */
export interface RecordingMeta {
  datatype: 'ci8' | 'cu8';
  sampleRateHz: number;
  centerHz: number;
  description: string;
}

/** Read the SigMF fields needed to play a recording; throws with a plain message when one is missing or unsupported */
export function parseSigmfMeta(text: string): RecordingMeta {
  let doc: { global?: Record<string, unknown>; captures?: Record<string, unknown>[] };
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error('The metadata file is not valid JSON.');
  }
  const g = doc.global ?? {};
  const datatype = String(g['core:datatype'] ?? '');
  if (datatype !== 'ci8' && datatype !== 'cu8') {
    throw new Error(`This recording stores samples as "${datatype || 'unknown'}". Only ci8 (HackRF) and cu8 (RTL-SDR) recordings can be played.`);
  }
  const sampleRateHz = Number(g['core:sample_rate']);
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    throw new Error('The metadata file has no sample rate.');
  }
  const centerHz = Number(doc.captures?.[0]?.['core:frequency']);
  if (!Number.isFinite(centerHz)) {
    throw new Error('The metadata file has no centre frequency.');
  }

  return { datatype, sampleRateHz, centerHz, description: String(g['core:description'] ?? '') };
}

/** Something that hands out bytes of a recording (a browser File, or a buffer in tests) */
export interface RecordingBytes {
  readonly size: number;
  read(start: number, end: number): Promise<ArrayBuffer>;
}

export const fileBytes = (f: Blob): RecordingBytes => ({ size: f.size, read: (a, b) => f.slice(a, b).arrayBuffer() });

/** Plays a SigMF recording at its recorded rate, over and over */
export class RecordingRadio implements RealRadio {
  readonly kind = 'recording' as const;
  readonly retunable = false;
  readonly sampleRateHz: number;
  readonly centerHz: number;
  readonly maxBlockSamples: number;
  readonly label: string;
  private timer_: ReturnType<typeof setTimeout> | null = null;
  private pos_ = 0;
  private stopped_ = false;
  private startedAt_ = 0;
  private played_ = 0;

  constructor(
    private readonly meta_: RecordingMeta,
    private readonly bytes_: RecordingBytes,
    name: string,
    /** Milliseconds since some fixed point; replaced in tests */
    private readonly now_: () => number = () => performance.now()
  ) {
    this.sampleRateHz = meta_.sampleRateHz;
    this.centerHz = meta_.centerHz;
    // About 64 ms of samples per block, a whole number of 512-byte USB packets like the radio delivers
    this.maxBlockSamples = Math.max(256, Math.round((meta_.sampleRateHz * 0.064) / 256) * 256);
    this.label = `Recording: ${name}`;
  }

  async start(onBlock: (b: IqBlock) => void, onError: (message: string) => void): Promise<void> {
    this.stopped_ = false;
    this.startedAt_ = this.now_();
    this.played_ = 0;
    const blockBytes = 2 * this.maxBlockSamples;
    const total = this.bytes_.size - (this.bytes_.size % 2);
    if (total < blockBytes) {
      onError('The recording is shorter than one block of samples.');

      return;
    }
    const step = async (): Promise<void> => {
      if (this.stopped_) return;
      try {
        // Deliver every block that is due by the clock, at most a few at a time after a stall
        const due = Math.min(4, Math.floor((((this.now_() - this.startedAt_) / 1000) * this.sampleRateHz - this.played_) / this.maxBlockSamples));
        for (let i = 0; i < due && !this.stopped_; i++) {
          let wrapped = false;
          if (this.pos_ + blockBytes > total) {
            this.pos_ = 0;
            wrapped = true;
          }
          const buf = await this.bytes_.read(this.pos_, this.pos_ + blockBytes);
          this.pos_ += blockBytes;
          this.played_ += this.maxBlockSamples;
          const data = this.meta_.datatype === 'ci8' ? new Int8Array(buf) : new Uint8Array(buf);
          onBlock({ data, format: this.meta_.datatype === 'ci8' ? 'cs8' : 'cu8', count: this.maxBlockSamples, discontinuity: wrapped });
        }
        if (due >= 4) {
          // Fell behind (hidden tab): do not try to catch up
          this.startedAt_ = this.now_();
          this.played_ = 0;
        }
      } catch (e) {
        onError(`Could not read the recording: ${e instanceof Error ? e.message : String(e)}`);

        return;
      }
      this.timer_ = setTimeout(() => void step(), 20);
    };
    await step();
  }

  retune(): Promise<void> {
    return Promise.resolve();
  }

  setGain(): Promise<void> {
    return Promise.resolve();
  }

  dispose(): Promise<void> {
    this.stopped_ = true;
    if (this.timer_ !== null) clearTimeout(this.timer_);
    this.timer_ = null;

    return Promise.resolve();
  }
}
