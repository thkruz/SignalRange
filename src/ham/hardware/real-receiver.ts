/**
 * @file real-receiver - Runs a real radio (or a recording) behind the SDR program
 * @description The SDR program keeps its own controls and settings. While a real radio is attached this object follows
 * them: it tunes the hardware to the display, processes its samples, and answers the display's and the audio port's
 * questions (spectrum for this view, signal level, sound). One instance for the app: a USB radio cannot be shared.
 * Not used by SignalRange, which is a simulation only: kept until SignalBench has its own copy.
 */

import { RTLSDR_DEFAULT_TUNER_GAIN_DB } from '../../sdr/engine/radio-kinds';
import type { HamMode } from '../ham-types';
import type { SdrView } from '../ui/sdr/sdr-math';
import { AudioOut } from './audio-out';
import type { RealRadio, RealRadioGain } from './real-radio';
import { type ChannelLevel, demodFor, ReceiverDsp } from './receiver-dsp';

/** What the SDR program is set to right now */
export interface ReceiverSettings {
  tunedHz: number;
  mode: HamMode;
  filterHz: number;
  view: SdrView;
  /** 0..10 */
  volume: number;
  /** 0 = open .. 10 = tightest */
  squelch: number;
}

/** Spans up to this keep the hardware centre (and its leftover DC spike) outside the display */
const OFFSET_TUNE_MAX_SPAN_HZ = 500_000;
const OFFSET_TUNE_HZ = 400_000;
/** Do not retune the hardware more often than this, ms */
const RETUNE_INTERVAL_MS = 150;
/** Squelch threshold per step, dB of signal above noise in the receive filter */
const SQUELCH_DB_PER_STEP = 2;

/** Hardware centre frequency that shows `view` without the centre spike in it when the span allows */
export function hardwareCentreFor(view: SdrView): number {
  return Math.round(view.spanHz <= OFFSET_TUNE_MAX_SPAN_HZ ? view.centerHz + OFFSET_TUNE_HZ : view.centerHz);
}

export class RealReceiver {
  private radio_: RealRadio | null = null;
  private dsp_: ReceiverDsp | null = null;
  private readonly audio_ = new AudioOut();
  private settings_: ReceiverSettings | null = null;
  private gain_: RealRadioGain = { lnaDb: 32, vgaDb: 36, tunerDb: RTLSDR_DEFAULT_TUNER_GAIN_DB };
  private lastRetuneAt_ = -1e9;
  private retuning_ = false;
  private error_ = '';
  private audioOn_ = false;
  private squelchOpen_ = true;
  private listeners_: (() => void)[] = [];

  /** Told when a radio is attached, removed or fails */
  onChange(fn: () => void): () => void {
    this.listeners_.push(fn);

    return () => {
      this.listeners_ = this.listeners_.filter((f) => f !== fn);
    };
  }

  private changed_(): void {
    for (const fn of this.listeners_) fn();
  }

  /** The prototype receiver's sideband runs from the carrier itself (receiver-dsp `build_`), and it hears CW as USB */
  passbandSide(mode: string): { side: 'upper' | 'lower' | 'centred'; offsetHz: number } {
    const d = demodFor(mode as HamMode, 0);

    return { side: d === 'usb' ? 'upper' : d === 'lsb' ? 'lower' : 'centred', offsetHz: 0 };
  }

  get radio(): RealRadio | null {
    return this.radio_;
  }

  get error(): string {
    return this.error_;
  }

  get gain(): RealRadioGain {
    return this.gain_;
  }

  get audioRunning(): boolean {
    return this.audioOn_ && this.audio_.running;
  }

  get squelchOpen(): boolean {
    return this.squelchOpen_;
  }

  /** Attach a radio and start it (replaces the one attached) */
  async attach(radio: RealRadio): Promise<void> {
    await this.detach();
    this.error_ = '';
    this.radio_ = radio;
    this.dsp_ = new ReceiverDsp(radio.sampleRateHz, radio.maxBlockSamples);
    this.changed_();
    try {
      await radio.start(
        (b) => {
          const dsp = this.dsp_;
          if (!dsp || this.radio_ !== radio) return;
          if (b.discontinuity) dsp.discontinuity();
          const audio = dsp.push(b.data, b.format, b.count);
          if (this.audioOn_ && audio.length > 0) {
            const lv = dsp.level();
            const threshold = (this.settings_?.squelch ?? 0) * SQUELCH_DB_PER_STEP;
            this.squelchOpen_ = threshold <= 0 || (lv !== null && lv.channelDbfs - lv.noiseDbfs >= threshold);
            if (this.squelchOpen_) this.audio_.play(audio);
          }
        },
        (message) => {
          this.error_ = message;
          void this.detach();
        }
      );
    } catch (e) {
      this.error_ = e instanceof Error ? e.message : String(e);
      await this.detach();
    }
  }

  async detach(): Promise<void> {
    const radio = this.radio_;
    if (!radio) return;
    this.radio_ = null;
    this.dsp_ = null;
    this.audio_.stop();
    this.audioOn_ = false;
    try {
      await radio.dispose();
    } catch {
      // The radio may already be unplugged
    }
    this.changed_();
  }

  async setGain(g: RealRadioGain): Promise<void> {
    this.gain_ = g;
    try {
      await this.radio_?.setGain(g);
    } catch (e) {
      this.error_ = e instanceof Error ? e.message : String(e);
    }
    this.changed_();
  }

  async startAudio(): Promise<boolean> {
    const ok = await this.audio_.start();
    this.audioOn_ = ok;
    if (ok && this.settings_) this.audio_.setVolume(this.settings_.volume);

    return ok;
  }

  stopAudio(): void {
    this.audioOn_ = false;
    this.audio_.stop();
  }

  /** Follow the SDR program's settings. Cheap; called on every display frame. */
  follow(s: ReceiverSettings, nowMs: number): void {
    const radio = this.radio_;
    const dsp = this.dsp_;
    this.settings_ = s;
    if (!radio || !dsp) return;
    this.audio_.setVolume(s.volume);
    if (radio.retunable && !this.retuning_ && nowMs - this.lastRetuneAt_ >= RETUNE_INTERVAL_MS) {
      const want = hardwareCentreFor(s.view);
      if (Math.abs(want - radio.centerHz) >= 1000) {
        this.lastRetuneAt_ = nowMs;
        this.retuning_ = true;
        radio
          .retune(want)
          .catch((e: unknown) => {
            this.error_ = e instanceof Error ? e.message : String(e);
            this.changed_();
          })
          .finally(() => {
            this.retuning_ = false;
          });
      }
    }
    const offsetHz = s.tunedHz - radio.centerHz;
    // The channel must sit inside the sampled bandwidth, clear of the anti-alias filter's edge
    const usable = radio.sampleRateHz * 0.42;
    dsp.setChannel(Math.abs(offsetHz) < usable ? { offsetHz, demod: demodFor(s.mode, s.tunedHz), filterHz: s.filterHz } : null);
  }

  /**
   * Fill `out` with the measured spectrum for `view`, linear power per display bin relative to full scale.
   * Returns the median level in dBFS, or null while there is nothing to draw.
   */
  spectrumRow(view: SdrView, out: Float32Array): number | null {
    const radio = this.radio_;
    const dsp = this.dsp_;
    if (!radio || !dsp) return null;

    return dsp.spectrumRow(view.centerHz - radio.centerHz, view.spanHz, out, 1e-14);
  }

  /** Counts measured spectra, so the display advances its waterfall once per new one */
  get spectrumSeq(): number {
    return this.dsp_?.spectrumSeq ?? 0;
  }

  level(): ChannelLevel | null {
    return this.dsp_?.level() ?? null;
  }
}

let shared: RealReceiver | null = null;

/** The app's one real receiver */
export function realReceiver(): RealReceiver {
  shared = shared ?? new RealReceiver();

  return shared;
}
