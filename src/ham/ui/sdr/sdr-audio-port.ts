/**
 * @file sdr-audio-port - The seam between the SignalBench receiver view and receiver audio
 * @description The SDR view owns the controls ("Start audio", caption line, "Repeat passage") and pushes every receiver
 * setting through `setParams` as it changes. The audio package supplies the implementation; until then the view uses
 * The "Start audio" button becomes "Stop audio" while the port runs (when the port has `stop`).
 * `NullSdrAudioPort`, which plays nothing and has no captions (the view then captions from `liveReception().liveText`).
 *
 * Plug in: `SdrApp.setAudioPort(port)` (sdr-app.ts), or pass `audioPort` to the SdrApp constructor options.
 */

/** Everything the receiver audio needs, refreshed on every control change and every simulation tick */
export interface SdrAudioParams {
  /** Receiver device id */
  deviceId: string;
  /** Emitter the receiver hears best right now (null = none in the passband) */
  emitterId: string | null;
  /** Receiver tuning minus the carrier frequency, Hz (0 when no emitter) */
  tuningOffsetHz: number;
  /** Receive filter full width, Hz */
  filterHz: number;
  /** Mode the receiver demodulates */
  mode: string;
  /** Signal-to-noise ratio inside the receive filter, dB (null = no signal) */
  snrDb: number | null;
  /** Carrier-to-noise density, dB-Hz, when known */
  cn0DbHz: number | null;
  /** Squelch setting 0..10 and whether it is open right now */
  squelch: number;
  squelchOpen: boolean;
  /** Volume 0..10 */
  volume: number;
  /** False when the antenna path is broken or the receiver is unpowered */
  signalPresent: boolean;
}

export interface SdrAudioPort {
  /** Timed transcript of the transmission, independent of simulated word recovery. */
  readonly sourceCaptions?: boolean;
  /** Start audio output. Must be called from a user gesture (browser autoplay rules). Resolves true when sound runs. */
  start(): Promise<boolean>;
  /** True once `start` succeeded and until `dispose` */
  readonly running: boolean;
  /** Apply the current receiver settings. Called often; the implementation smooths changes itself. */
  setParams(p: SdrAudioParams): void;
  /** Caption for what is audible at `nowS` (seconds of audio clock), or null when the port has no captions */
  captionAt(nowS?: number): string | null;
  /** Optional: true while the heard station sends carrier only, between repeats of its transmission */
  betweenRepeats?(): boolean;
  /**
   * Optional: stop the sound and release the audio graph, keeping captions and the port itself; a later start()
   * plays again with one audio instance. Ports without it cannot be stopped short of dispose().
   */
  stop?(): void;
  /** Follow another receiver (the laptop program switched dongles); ports with no station ignore it */
  setDevice?(deviceId: string): void;
  /** Play the current passage of the transmission again from its start */
  repeatPassage(): void;
  /** Stop audio and release every resource */
  dispose(): void;
}

/** No audio yet: the controls stay visible, start() reports that sound is not available */
export class NullSdrAudioPort implements SdrAudioPort {
  readonly running = false;
  last: SdrAudioParams | null = null;

  start(): Promise<boolean> {
    return Promise.resolve(false);
  }

  setParams(p: SdrAudioParams): void {
    this.last = p;
  }

  captionAt(): string | null {
    return null;
  }

  repeatPassage(): void {
    // No audio to repeat
  }

  dispose(): void {
    this.last = null;
  }
}
