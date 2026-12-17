/**
 * @file sdr-status - What the receiver is doing right now, in words (live reception, never the stored transcripts)
 * @description A muted learner follows reception from this text and the live caption alone, so it names the station,
 * how much of the speech comes through, and the reason when it does not.
 */

import type { RadioSettings, ReceptionImpairment, ReceptionResult } from '../../ham-types';
import { formatFilter } from './sdr-math';

/** How a voice sounds through the speaker, in the words a listener would use */
const SOUND: Partial<Record<ReceptionImpairment, string>> = {
  'filter-too-narrow': 'muffled and clipped',
  'weak-signal': 'noisy, words dropping out',
  'off-frequency': 'distorted, slightly off tune',
  'mode-mismatch': 'garbled noise',
  overload: 'harsh and buzzing',
  interference: 'another station underneath',
  collision: 'two stations on top of each other',
  fading: 'fading in and out',
};

/** Why, in operator terms, for the first impairment that explains it */
function reason(i: ReceptionImpairment | undefined, r: RadioSettings): string {
  switch (i) {
    case 'filter-too-narrow':
      return `the ${formatFilter(r.filterHz)} receive filter is narrower than the signal`;
    case 'off-frequency':
      return 'the receiver is tuned off the signal';
    case 'weak-signal':
      return 'the signal is weak against the noise';
    case 'mode-mismatch':
      return `${r.mode} cannot demodulate this signal`;
    case 'overload':
      return 'a strong signal is overloading the receiver';
    case 'interference':
    case 'collision':
      return 'another signal is inside the passband';
    case 'fading':
      return 'the signal is fading';
    default:
      return '';
  }
}

export type LiveTone = 'voice' | 'rough' | 'hiss' | 'silent' | 'neutral';

export interface LiveStatus {
  /** One line for the status strip */
  text: string;
  tone: LiveTone;
  /** The reception the status describes (the best audible one), if any */
  best: ReceptionResult | null;
}

/** Best reception right now: the audible one with the highest intelligibility, else the strongest by SNR */
export function bestLive(live: readonly ReceptionResult[]): ReceptionResult | null {
  const real = live.filter((x) => x.rssiDbm > -150);
  const audible = real.filter((x) => x.audible).sort((a, b) => b.intelligibility - a.intelligibility)[0];
  if (audible) return audible;

  return real.reduce<ReceptionResult | null>((a, x) => (!a || x.snrDb > a.snrDb ? x : a), null);
}

export interface LiveStatusOptions {
  /** For a recorded voice the listener judges intelligibility from the audio. */
  sourceCaptions?: boolean;
  /** The heard station is in the pause between repeats of its transmission, sending carrier only */
  betweenRepeats?: boolean;
  /**
   * false = measurements only: no "voice clear", no percent of words, no quality words, no reasons. The learner judges
   * reception from the readouts. Default true (missions keep the descriptions).
   */
  describe?: boolean;
  /** Audio state of a receiver that can play sound; omitted for a receiver with no audio, which says nothing about it */
  audio?: 'on' | 'off';
}

/** Offset of the tuning from the heard carrier, for the neutral status ("2.0 kHz above", "on the carrier") */
function offsetWords(offsetHz: number): string {
  if (Math.abs(offsetHz) < 50) return 'tuned on the carrier';
  const khz = Math.abs(offsetHz) / 1000;

  return `tuned ${khz.toFixed(khz < 10 ? 1 : 0)} kHz ${offsetHz > 0 ? 'below' : 'above'} the carrier`;
}

/** Live status line from this tick's reception */
export function liveStatus(r: RadioSettings, live: readonly ReceptionResult[], label: (emitterId: string) => string, opts: LiveStatusOptions = {}): LiveStatus {
  const status = liveStatusCore(r, live, label, opts);
  if (opts.audio !== 'off') return status;

  return { ...status, text: `Audio is off. ${status.text}` };
}

function liveStatusCore(r: RadioSettings, live: readonly ReceptionResult[], label: (emitterId: string) => string, opts: LiveStatusOptions): LiveStatus {
  const best = bestLive(live);
  const sqlOpen = live.some((x) => x.squelchOpen) || r.squelch === 0 || r.monitor;
  const heard = best?.audible ? best : null;
  const name = heard ? label(heard.emitterId ?? heard.emissionId.split('#')[0]) : '';
  const muted = r.volume <= 0 ? ' Volume is at zero, so the speaker is silent.' : '';
  if (opts.describe === false) {
    const quiet = r.volume <= 0 ? ' Volume is at zero, so the speaker is silent.' : '';
    if (heard) {
      const how = opts.betweenRepeats ? 'carrier only, between repeats' : offsetWords(heard.offsetHz);

      return { text: `Now: ${name}, ${how}.${quiet}`, tone: 'neutral', best: heard };
    }
    if (!sqlOpen) return { text: `Now: squelch closed (${r.squelch}/10), speaker silent.`, tone: 'neutral', best };

    return { text: `Now: squelch open.${quiet}`, tone: 'neutral', best };
  }
  if (heard) {
    const pct = Math.round(heard.intelligibility * 100);
    const imp = heard.impairments.find((i) => SOUND[i] !== undefined);
    const why = reason(imp, r);
    if (opts.betweenRepeats) {
      return { text: `Now: ${name}, carrier only, between repeats${pct < 95 && why ? ` (${why})` : ''}.${muted}`, tone: r.volume <= 0 ? 'silent' : 'voice', best: heard };
    }
    if (opts.sourceCaptions && why) {
      return { text: `Now: ${name}, ${why}.${muted}`, tone: r.volume <= 0 ? 'silent' : 'rough', best: heard };
    }
    if (opts.sourceCaptions || pct >= 95) return { text: `Now: ${name}, voice clear.${muted}`, tone: r.volume <= 0 ? 'silent' : 'voice', best: heard };
    if (pct < 10)
      return { text: `Now: ${name} is in the passband but no words come through${why ? `: ${why}` : ''}.${muted}`, tone: r.volume <= 0 ? 'silent' : 'rough', best: heard };

    return {
      text: `Now: ${name}, ${SOUND[imp as ReceptionImpairment] ?? 'rough'}, about ${pct}% of the words${why ? `: ${why}` : ''}.${muted}`,
      tone: r.volume <= 0 ? 'silent' : 'rough',
      best: heard,
    };
  }
  if (!sqlOpen) return { text: `Now: squelch closed (${r.squelch}/10), speaker silent.`, tone: 'silent', best };
  if (best && best.snrDb > 3) {
    const why = reason(best.impairments[0], r);

    return { text: `Now: a signal is in the passband but nothing intelligible${why ? `: ${why}` : ''}. Hiss only.${muted}`, tone: r.volume <= 0 ? 'silent' : 'hiss', best };
  }

  return { text: `Now: no signal in the passband, hiss only.${muted}`, tone: r.volume <= 0 ? 'silent' : 'hiss', best };
}
