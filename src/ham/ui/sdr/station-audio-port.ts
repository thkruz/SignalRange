/**
 * @file station-audio-port - SdrAudioPort backed by the station receiver audio
 * @description Thin adapter from the SDR view's audio seam (sdr-audio-port.ts) to StationReceiverAudio
 * (src/ham/audio/station-receiver-audio.ts). The controller derives every audio parameter from the
 * station itself, so setParams() only tells it to recompute now. Captions follow the recording
 * position (the audio position while it plays, the on-air schedule otherwise) and carry the same
 * dropped words as the simulated live transcript, so caption, status and sound agree.
 */

import type { CaptionCue } from '@app/ham/audio/caption-track';
import { StationReceiverAudio, type StationTransmission } from '@app/ham/audio/station-receiver-audio';
import type { ReceptionResult } from '@app/ham/ham-types';
import type { SdrAudioParams, SdrAudioPort } from './sdr-audio-port';

/** Station queries the adapter needs on top of the controller's (HamStationManager satisfies it) */
export type StationAudioSource = ConstructorParameters<typeof StationReceiverAudio>[0];

export const CARRIER_ONLY_CAPTION = '(carrier only, between repeats)';

/** Word ranges of each cue inside the full transmission text */
function cueWordRanges(cues: readonly CaptionCue[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let at = 0;
  for (const c of cues) {
    const n = c.text.split(/\s+/u).filter((w) => w.length > 0).length;
    ranges.push([at, at + n]);
    at += n;
  }

  return ranges;
}

export class StationSdrAudioPort implements SdrAudioPort {
  readonly rx: StationReceiverAudio;
  private readonly ranges_: Array<[number, number]>;
  private readonly offCaption_: () => void;
  private onChange_: () => void;
  private disposed_ = false;

  /** onChange runs when the spoken phrase changes, so the view can redraw the caption at once */
  constructor(
    private readonly station_: StationAudioSource,
    public deviceId: string,
    readonly transmission: StationTransmission,
    onChange: () => void = () => undefined,
    rx?: StationReceiverAudio
  ) {
    this.rx = rx ?? new StationReceiverAudio(station_, deviceId, transmission);
    this.ranges_ = cueWordRanges(transmission.recording.captions);
    this.onChange_ = onChange;
    this.offCaption_ = this.rx.onCaption(() => this.onChange_());
  }

  /** Listen through another receiver on the same station (the SDR program picked a different dongle) */
  setDevice(deviceId: string): void {
    this.deviceId = deviceId;
    this.rx.setDevice(deviceId);
  }

  /** The station this port listens to */
  get station(): StationAudioSource {
    return this.station_;
  }

  /** Point caption-change redraws at a new view (the SDR view is rebuilt on every visit) */
  setOnChange(onChange: () => void): void {
    this.onChange_ = onChange;
  }

  get running(): boolean {
    return this.rx.isPlaying;
  }

  start(): Promise<boolean> {
    if (this.disposed_) {
      return Promise.resolve(false);
    }

    return this.rx.start().then(
      () => this.rx.isPlaying,
      (err: unknown) => {
        console.warn('Receiver audio did not start:', err);

        return false;
      }
    );
  }

  setParams(_p: SdrAudioParams): void {
    this.rx.update();
  }

  /** True in the pause after the last phrase, while the station sends its carrier only */
  betweenRepeats(): boolean {
    return this.heard_() !== null && this.rx.betweenRepeats();
  }

  captionAt(): string | null {
    const heard = this.heard_();
    if (!heard) {
      return null;
    }
    const pos = this.rx.positionS();
    if (pos === null) {
      return null;
    }
    if (this.rx.betweenRepeats()) {
      return CARRIER_ONLY_CAPTION;
    }
    if (!heard.liveText) {
      return null;
    }
    const cues = this.transmission.recording.captions;
    let i = cues.findIndex((c) => pos < c.endS);
    if (i < 0) {
      i = cues.length - 1;
    }
    const words = heard.liveText.split(/\s+/u).filter((w) => w.length > 0);
    const [a, b] = this.ranges_[i];

    return words.slice(a, b).join(' ') || null;
  }

  /** Stop the sound and close its audio context; captions keep following the schedule */
  stop(): void {
    this.rx.dispose();
    this.onChange_();
  }

  repeatPassage(): void {
    this.rx.repeatPassage();
  }

  dispose(): void {
    this.disposed_ = true;
    this.onChange_ = () => undefined;
    this.offCaption_();
    this.rx.dispose();
  }

  /** The transmission's reception this tick when it is audible, else null */
  private heard_(): ReceptionResult | null {
    const id = this.transmission.emitterId;

    return this.station_.liveReception(this.deviceId).find((r) => r.audible && (r.emitterId ?? r.emissionId.split('#')[0]) === id) ?? null;
  }
}
