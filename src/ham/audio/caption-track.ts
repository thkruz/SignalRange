/**
 * @file Time-aligned captions for a looping passage. Pure TypeScript.
 *
 * A CaptionTrack maps a playback position (seconds into the loop cycle, as
 * reported by the receiver) to the phrase being spoken. alignPhrasesToSilences
 * builds the cues from a recording by placing phrase boundaries in the longest
 * pauses, so captions follow the actual audio rather than guessed timings.
 */

export interface CaptionCue {
  startS: number;
  endS: number;
  text: string;
}

export class CaptionTrack {
  private readonly cues_: readonly CaptionCue[];

  constructor(cues: readonly CaptionCue[]) {
    this.cues_ = [...cues].sort((a, b) => a.startS - b.startS);
  }

  get cues(): readonly CaptionCue[] {
    return this.cues_;
  }

  /** Cue spoken at `positionS`, or null in a pause between phrases or repeats. */
  cueAt(positionS: number): CaptionCue | null {
    for (const cue of this.cues_) {
      if (positionS >= cue.startS && positionS < cue.endS) {
        return cue;
      }
    }

    return null;
  }

  /** Index of the cue at `positionS`, or -1. */
  indexAt(positionS: number): number {
    const cue = this.cueAt(positionS);

    return cue ? this.cues_.indexOf(cue) : -1;
  }
}

/** Splits text into phrases at sentence ends. */
export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Aligns `phrases` to a mono recording: finds pauses (20 ms frames below
 * `silenceDb` relative to the loudest frame, at least `minPauseS` long), then
 * uses the phrases.length - 1 longest pauses as boundaries. Returns cues in
 * seconds of the recording. The samples are only read.
 */
export function alignPhrasesToSilences(samples: ArrayLike<number>, sampleRate: number, phrases: readonly string[], silenceDb = -40, minPauseS = 0.12): CaptionCue[] {
  const frame = Math.max(1, Math.round(0.02 * sampleRate));
  const frames = Math.floor(samples.length / frame);
  const energy = new Float64Array(frames);
  let peak = 1e-12;
  for (let f = 0; f < frames; f++) {
    let s = 0;
    for (let i = f * frame; i < (f + 1) * frame; i++) {
      s += samples[i] * samples[i];
    }
    energy[f] = s / frame;
    peak = Math.max(peak, energy[f]);
  }
  const threshold = peak * 10 ** (silenceDb / 10);
  const voiced = Array.from(energy, (e) => e > threshold);
  const first = voiced.indexOf(true);
  const last = voiced.lastIndexOf(true);
  if (first < 0 || phrases.length === 0) {
    return [];
  }
  const pauses: { start: number; end: number }[] = [];
  let runStart = -1;
  for (let f = first; f <= last; f++) {
    if (!voiced[f] && runStart < 0) {
      runStart = f;
    }
    if (voiced[f] && runStart >= 0) {
      if ((f - runStart) * frame >= minPauseS * sampleRate) {
        pauses.push({ start: runStart, end: f });
      }
      runStart = -1;
    }
  }
  const cuts = pauses
    .sort((a, b) => b.end - b.start - (a.end - a.start))
    .slice(0, phrases.length - 1)
    .sort((a, b) => a.start - b.start);
  const toS = (f: number): number => (f * frame) / sampleRate;
  const cues: CaptionCue[] = [];
  let start = first;
  phrases.forEach((text, i) => {
    const cut = cuts[i];
    const end = cut ? cut.start : last + 1;
    cues.push({ startS: toS(start), endS: toS(end), text });
    if (cut) {
      start = cut.end;
    }
  });

  return cues;
}
