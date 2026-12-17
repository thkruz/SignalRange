/**
 * @file audio-out - Plays demodulated receiver audio as it arrives
 * @description Blocks of audio come from the radio's clock, the speakers run on the computer's. Each block is scheduled
 * straight after the one before; when the two clocks have drifted so far that the queue is empty or too long, playback
 * re-anchors a short lead ahead of now. A user gesture must start it (browser autoplay rules).
 */

import { AUDIO_RATE_HZ } from './receiver-dsp';

/** Lead kept between scheduling and playing, seconds */
const LEAD_S = 0.12;
/** Re-anchor when more than this is queued, seconds */
const MAX_QUEUE_S = 0.5;

export class AudioOut {
  private ctx_: AudioContext | null = null;
  private gain_: GainNode | null = null;
  private nextAt_ = 0;

  get running(): boolean {
    return this.ctx_ !== null && this.ctx_.state === 'running';
  }

  async start(): Promise<boolean> {
    try {
      if (!this.ctx_) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return false;
        this.ctx_ = new Ctor();
        this.gain_ = this.ctx_.createGain();
        this.gain_.connect(this.ctx_.destination);
      }
      await this.ctx_.resume();
      this.nextAt_ = 0;

      return this.ctx_.state === 'running';
    } catch {
      return false;
    }
  }

  /** Volume 0..10, as on the receiver */
  setVolume(volume: number): void {
    if (this.gain_ && this.ctx_) {
      const v = Math.max(0, Math.min(10, volume)) / 10;
      this.gain_.gain.setTargetAtTime(v * v, this.ctx_.currentTime, 0.02);
    }
  }

  /** Queue one block of audio (copied; the caller may reuse the array) */
  play(samples: Float32Array): void {
    const ctx = this.ctx_;
    if (!ctx || !this.gain_ || ctx.state !== 'running' || samples.length === 0) {
      return;
    }
    const buf = ctx.createBuffer(1, samples.length, AUDIO_RATE_HZ);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i];
      ch[i] = v > 1 ? 1 : v < -1 ? -1 : v;
    }
    const now = ctx.currentTime;
    if (this.nextAt_ < now + 0.01 || this.nextAt_ > now + MAX_QUEUE_S) {
      this.nextAt_ = now + LEAD_S;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.gain_);
    src.start(this.nextAt_);
    this.nextAt_ += buf.duration;
  }

  stop(): void {
    void this.ctx_?.suspend();
  }

  dispose(): void {
    void this.ctx_?.close();
    this.ctx_ = null;
    this.gain_ = null;
  }
}
