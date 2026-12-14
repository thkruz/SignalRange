/**
 * @file AudioWorklet processor that runs FmReceiverCore on the audio thread.
 * Loaded with `context.audioWorklet.addModule(...)`; see FmReceiverAudio.
 * Everything it imports is pure TypeScript, so the bundler can inline it into
 * a single worklet chunk.
 */
import { FmReceiverCore } from './fm-receiver-core';
import { FM_RECEIVER_PROCESSOR_NAME, type FmFromWorkletMessage, type FmToWorkletMessage } from './fm-receiver-messages';

// AudioWorkletGlobalScope members (not in lib.dom).
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: new (options?: unknown) => FmReceiverProcessor): void;
declare const AudioWorkletProcessor: new (options?: unknown) => { readonly port: MessagePort };

const STATUS_INTERVAL_S = 0.05;

const now = (): number => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());

class FmReceiverProcessor extends AudioWorkletProcessor {
  private core_: FmReceiverCore | null = null;
  private disposed_ = false;
  private framesSinceStatus_ = 0;
  private cpuSum_ = 0;
  private cpuMax_ = 0;
  private quanta_ = 0;

  constructor(options?: unknown) {
    super(options);
    this.port.onmessage = (ev: MessageEvent<FmToWorkletMessage>): void => this.onMessage_(ev.data);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (this.disposed_) {
      return false;
    }
    const out = outputs[0];
    if (!out || out.length === 0) {
      return true;
    }
    const ch0 = out[0];
    if (!this.core_) {
      ch0.fill(0);
    } else {
      const t0 = now();
      this.core_.process(ch0);
      const dt = now() - t0;
      this.cpuSum_ += dt;
      this.cpuMax_ = Math.max(this.cpuMax_, dt);
      this.quanta_++;
    }
    for (let c = 1; c < out.length; c++) {
      out[c].set(ch0);
    }
    this.framesSinceStatus_ += ch0.length;
    if (this.core_ && this.framesSinceStatus_ >= STATUS_INTERVAL_S * sampleRate) {
      this.framesSinceStatus_ = 0;
      const msg: FmFromWorkletMessage = { type: 'status', status: this.core_.status(), cpuMsPerQuantum: this.cpuSum_ / Math.max(1, this.quanta_), cpuMsMax: this.cpuMax_ };
      this.port.postMessage(msg);
      this.cpuSum_ = 0;
      this.cpuMax_ = 0;
      this.quanta_ = 0;
    }

    return true;
  }

  private onMessage_(msg: FmToWorkletMessage): void {
    switch (msg.type) {
      case 'init': {
        const modulation = {
          sampleRate,
          deviationHz: msg.deviationHz,
          peakDeviationHz: msg.peakDeviationHz,
          preEmphasis: msg.preEmphasis,
          audioLowHz: msg.audioLowHz,
          audioHighHz: msg.audioHighHz,
        };
        this.core_ = new FmReceiverCore(modulation, msg.params, msg.options);
        const ready: FmFromWorkletMessage = { type: 'ready', passageS: this.core_.passageS, cycleS: this.core_.cycleS };
        this.port.postMessage(ready);
        break;
      }
      case 'params':
        this.core_?.setParams(msg.params);
        break;
      case 'seek':
        this.core_?.seek(msg.positionS);
        break;
      case 'repeat':
        this.core_?.repeatPassage();
        break;
      case 'dispose':
        this.disposed_ = true;
        this.core_ = null;
        break;
      default:
        break;
    }
  }
}

registerProcessor(FM_RECEIVER_PROCESSOR_NAME, FmReceiverProcessor);
