/**
 * Programme formats for the simulated broadcast stations: talk (the bulletin recording the project ships, with a
 * synthesised pad under it), hot music, soft music and classical-like music. The music is synthesised here from seeded
 * oscillators and noise (nothing recorded, nothing from a real broadcast), as stereo, then run through the broadcast
 * processor (`broadcast-processor.ts`) once, at load, to give the mid and side tracks the scene generator reads.
 *
 * Why formats: a real station's averaged spectrum is set by how its programme is processed and how dense it is. Talk
 * and classical leave gaps, so those stations legitimately look narrower than a heavily processed music station.
 */
import { stereoLoopQuantum } from '@rftk/signal-synth';
import { type CompressorSettings, type ProcessorPreset, processBroadcast } from './broadcast-processor';
import { unitHash } from './sim-programme-schedule';

export type ProgrammeFormat = 'talk' | 'music-hot' | 'music-soft' | 'classical';

export const PROGRAMME_FORMATS: readonly ProgrammeFormat[] = ['talk', 'music-hot', 'music-soft', 'classical'];

/** Mid and side parts of one station's composite audio at the track rate, a seamless loop. */
export interface StationProgramme {
  mid: Float32Array;
  side: Float32Array;
  /** A second, differently long loop (another "song"): the schedule (sim-programme-schedule.ts) switches between the two. */
  alt?: { mid: Float32Array; side: Float32Array };
  /** Mono speech for talk breaks over the music (the talk station's own loop, shared), if the format has them. */
  talk?: Float32Array;
  /** Seed of the station's schedule; the schedule is only used when this is set. */
  scheduleSeed?: number;
}

const comp = (thresholdDb: number, ratio: number, attackS: number, releaseS: number): CompressorSettings => ({ thresholdDb, ratio, kneeDb: 6, attackS, releaseS });

/** Processor settings per format (see the module comment; these set how full the modulation is). */
export const FORMAT_PRESETS: Record<ProgrammeFormat, ProcessorPreset> = {
  'music-hot': { compressor: comp(-34, 10, 0.002, 0.12), targetRms: 0.55, clipDrive: 2.6, lookaheadS: 0.0008 },
  'music-soft': { compressor: comp(-28, 4, 0.004, 0.35), targetRms: 0.45, clipDrive: 1.6, lookaheadS: 0.0008 },
  talk: { compressor: comp(-30, 6, 0.003, 0.25), targetRms: 0.38, clipDrive: 1.8, lookaheadS: 0.0008 },
  classical: { compressor: comp(-26, 3, 0.008, 1.0), targetRms: 0.4, clipDrive: 0.5, lookaheadS: 0.0008 },
};

/**
 * Residual loudness flutter per format, dB rms (see `ProcessorPreset.flutterDb`). Classical 5 (was 2): its note-to-note dynamics are
 * the widest and the music synth's own 64 ms level had lag-1 0.72; at 5 dB it is 0.58, which brings the width lag-1 of the
 * trace down toward the real 0.34 to 0.56.
 */
export const FLUTTER_DB: Record<ProgrammeFormat, number> = { 'music-hot': 2.5, 'music-soft': 2.5, talk: 2.0, classical: 5 };

/**
 * Pauses in the programme per format: [dips per second, mean length s, share of the dips that are deep]. Speech has gaps between
 * sentences, classical music between phrases and movements, soft music a little; hot music none. Blind trial 7: two of the
 * four real stations had rows with the carrier alone (centre line 12 to 35 dB over the plateau on 4 to 7 percent of rows,
 * the 20 dB mark on 2 percent); the simulated ones never fell silent.
 */
export const PAUSES: Record<ProgrammeFormat, readonly [number, number, number]> = {
  'music-hot': [0, 0, 0],
  'music-soft': [0.05, 0.2, 0.5],
  talk: [0.3, 0.25, 0.1],
  classical: [0.08, 0.25, 0.25],
};

/**
 * Residual modulation in a deep pause (linear, about -32 dB) and in a shallow one (12 to 18 dB down, drawn per pause). The real talk
 * stations' rows with the carrier standing 6 dB over the plateau were 7 to 18 percent, 12 dB over 4 to 8, 20 dB over 2: most
 * pauses are shallow, a few reach silence.
 */
const DEEP_PAUSE_GAIN = 0.025;
const SHALLOW_PAUSE_MIN_DB = 12;
const SHALLOW_PAUSE_MAX_DB = 18;

/** Multiplies mid and side by a pause envelope (seeded dips with raised-cosine edges, all inside the loop, so the join is unchanged). */
export function applyPauses(mid: Float32Array, side: Float32Array, rateHz: number, format: ProgrammeFormat, seed: number): void {
  const [perS, lenS, deep] = PAUSES[format];
  const n = mid.length;
  if (perS <= 0 || n === 0) {
    return;
  }
  const edge = Math.round(0.02 * rateHz);
  const count = Math.round(perS * (n / rateHz));
  const slot = n / Math.max(1, count);
  for (let k = 0; k < count; k++) {
    const u = (j: number): number => unitHash(seed, 70 + k, j);
    const len = Math.max(2 * edge, Math.round(lenS * rateHz * (0.4 + 1.2 * u(1))));
    const start = Math.floor(k * slot + u(2) * Math.max(0, slot - len - 2 * edge)) + edge;
    const floor = u(3) < deep ? DEEP_PAUSE_GAIN : 10 ** (-(SHALLOW_PAUSE_MIN_DB + (SHALLOW_PAUSE_MAX_DB - SHALLOW_PAUSE_MIN_DB) * u(4)) / 20);
    for (let i = 0; i < len + 2 * edge && start - edge + i < n; i++) {
      const pos = start - edge + i;
      if (pos < 0) {
        continue;
      }
      const w = i < edge ? 0.5 - 0.5 * Math.cos((Math.PI * i) / edge) : i >= len + edge ? 0.5 + 0.5 * Math.cos((Math.PI * (i - len - edge)) / edge) : 1;
      const g = 1 - w * (1 - floor);
      mid[pos] = (mid[pos] as number) * g;
      side[pos] = (side[pos] as number) * g;
    }
  }
}

/** Seeded generator (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;

  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Stereo {
  l: Float32Array;
  r: Float32Array;
}

/** Sine table (65536 entries, nearest lookup: quantisation noise about 100 dB down). */
const SIN_BITS = 16;
const SIN = new Float32Array(1 << SIN_BITS).map((_, i) => Math.sin((2 * Math.PI * i) / (1 << SIN_BITS)));

const midiHz = (n: number): number => 440 * 2 ** ((n - 69) / 12);

/** Adds `v` at sample i, wrapping (a note that rings past the end of the loop continues at the start). */
function addWrap(buf: Float32Array, i: number, v: number): void {
  const k = i % buf.length;
  buf[k] = (buf[k] as number) + v;
}

interface Voice {
  startS: number;
  durS: number;
  hz: number;
  amp: number;
  /** -1 left, +1 right. */
  pan: number;
  harmonics: number;
  attackS: number;
  /** Exponential decay time constant, s (Infinity: held to the end, released over `releaseS`). */
  decayS: number;
  releaseS?: number;
  vibratoHz?: number;
  vibratoCents?: number;
}

/** Additive saw-ish voice (harmonics 1/h), band-limited below 13 kHz, panned with a constant-power law. */
function addVoice(out: Stereo, rate: number, v: Voice): void {
  const nH = Math.max(1, Math.min(v.harmonics, Math.floor(13_000 / v.hz)));
  const first = Math.floor(v.startS * rate);
  const total = Math.floor((v.durS + (v.releaseS ?? 0.05)) * rate);
  const gl = Math.cos(((v.pan + 1) * Math.PI) / 4);
  const gr = Math.sin(((v.pan + 1) * Math.PI) / 4);
  const rel = v.releaseS ?? 0.05;
  let phase = 0;
  for (let k = 0; k < total; k++) {
    const t = k / rate;
    let env = Math.min(1, t / Math.max(1e-4, v.attackS)) * Math.exp(-t / v.decayS);
    if (t > v.durS) {
      env *= Math.max(0, 1 - (t - v.durS) / rel);
    }
    if (env <= 1e-5) continue;
    const vib = v.vibratoHz ? 2 ** (((v.vibratoCents ?? 0) * Math.sin(2 * Math.PI * v.vibratoHz * t)) / 1200) : 1;
    phase += (v.hz * vib) / rate;
    phase -= Math.floor(phase);
    let s = 0;
    for (let h = 1; h <= nH; h++) {
      const x = h * phase;
      s += (SIN[((x - Math.floor(x)) * (1 << SIN_BITS)) | 0] as number) / h;
    }
    s *= env * v.amp;
    addWrap(out.l, first + k, s * gl);
    addWrap(out.r, first + k, s * gr);
  }
}

/** A decaying noise burst (drums). `bright` differences the noise (a high-pass) that many times. */
function addNoiseHit(out: Stereo, rate: number, rand: () => number, startS: number, durS: number, amp: number, bright: number, pan: number, toneHz = 0): void {
  const first = Math.floor(startS * rate);
  const total = Math.floor(durS * rate);
  const gl = Math.cos(((pan + 1) * Math.PI) / 4);
  const gr = Math.sin(((pan + 1) * Math.PI) / 4);
  let prev = 0;
  for (let k = 0; k < total; k++) {
    const t = k / rate;
    const env = Math.exp((-5 * t) / durS);
    let x = rand() * 2 - 1;
    for (let b = 0; b < bright; b++) {
      const d = x - prev;
      prev = x;
      x = d * 0.7;
    }
    if (toneHz > 0) {
      // Kick: a sine that sweeps down
      x = Math.sin(2 * Math.PI * toneHz * (0.35 * durS * (1 - Math.exp(-t / (0.35 * durS))) + t * 0.4));
    }
    const s = x * env * amp;
    addWrap(out.l, first + k, s * gl);
    addWrap(out.r, first + k, s * gr);
  }
}

/** Stereo room: a few short decorrelated taps per channel, so that the side signal is not empty. */
function addAmbience(out: Stereo, rate: number, rand: () => number, amount: number): void {
  const n = out.l.length;
  const dl = [Math.round(0.011 * rate), Math.round(0.023 * rate), Math.round(0.041 * rate)];
  const dr = [Math.round(0.013 * rate), Math.round(0.029 * rate), Math.round(0.047 * rate)];
  const gl = [0.5, 0.35, 0.25].map((g) => g * amount * (0.8 + 0.4 * rand()));
  const gr = [0.5, 0.35, 0.25].map((g) => g * amount * (0.8 + 0.4 * rand()));
  const l0 = out.l.slice();
  const r0 = out.r.slice();
  for (let i = 0; i < n; i++) {
    let a = 0;
    let b = 0;
    for (let t = 0; t < 3; t++) {
      // The two channels hear each other's taps with opposite sign: pure side signal
      a += (gl[t] as number) * ((l0[(i - (dl[t] as number) + n) % n] as number) - (r0[(i - (dl[t] as number) + n) % n] as number));
      b += (gr[t] as number) * ((r0[(i - (dr[t] as number) + n) % n] as number) - (l0[(i - (dr[t] as number) + n) % n] as number));
    }
    out.l[i] = (out.l[i] as number) + a;
    out.r[i] = (out.r[i] as number) + b;
  }
}

/**
 * The continuous noise-like part of a dense mix (cymbal wash, room tone, breath and sibilance, distorted guitar
 * fuzz): independent noise in each channel (so it feeds the stereo difference too), tilted towards the highs by
 * `bright` (0 flat, 1 a first difference), low-passed near 11 kHz, under a slow seeded level walk between `floor` and
 * 1 of `amount` (knots every 40 ms, the walk closes on itself so the loop joins).
 *
 * Why: frequency modulation by a few periodic voices is a line spectrum (Bessel sidebands at multiples of the note),
 * which the waterfall shows as rows of evenly spaced dots; processed broadcast music always carries noise-like content
 * that smears those lines into the filled band a real station shows.
 */
function addWash(out: Stereo, rate: number, rand: () => number, amount: number, bright: number, floor: number): void {
  const n = out.l.length;
  const knotS = Math.max(1, Math.round(0.04 * rate));
  const knots = Math.max(2, Math.ceil(n / knotS));
  const walk = new Float32Array(knots);
  let w = 0.5;
  for (let k = 0; k < knots; k++) {
    w = Math.max(0, Math.min(1, w + 0.22 * (rand() - 0.5)));
    walk[k] = w;
  }
  const a = 1 - Math.exp((-2 * Math.PI * 11_000) / rate);
  for (const ch of [out.l, out.r]) {
    let prev = 0;
    let lp = 0;
    for (let i = -64; i < n; i++) {
      const x = rand() * 2 - 1;
      const y = (1 - bright) * x + bright * (x - prev);
      prev = x;
      lp += a * (y - lp);
      if (i < 0) continue;
      const kf = i / knotS;
      const k0 = Math.floor(kf);
      const f = kf - k0;
      const e = (walk[k0 % knots] as number) * (1 - f) + (walk[(k0 + 1) % knots] as number) * f;
      ch[i] = (ch[i] as number) + amount * (floor + (1 - floor) * e) * lp;
    }
  }
}

/**
 * A small stereo hall (four feedback combs and two all-passes per channel, Schroeder's design, with different delays
 * left and right): fills the gaps between notes with the tails of earlier ones and decorrelates the channels. Run twice
 * over the loop so the tail of its end continues into its start. Adds `wet` times the reverberation to `out`.
 */
function addReverb(out: Stereo, rate: number, wet: number, t60S: number): void {
  const n = out.l.length;
  const delays = [
    [0.0297, 0.0371, 0.0411, 0.0437, 0.005, 0.0017],
    [0.0313, 0.0353, 0.0427, 0.0461, 0.0057, 0.0021],
  ];
  const src = [out.l.slice(), out.r.slice()];
  const dst = [out.l, out.r];
  for (let c = 0; c < 2; c++) {
    const d = (delays[c] as number[]).map((s) => Math.max(1, Math.round(s * rate)));
    const combs = d.slice(0, 4).map((len) => ({ buf: new Float32Array(len), i: 0, g: 10 ** ((-3 * len) / rate / t60S) }));
    const aps = d.slice(4).map((len) => ({ buf: new Float32Array(len), i: 0 }));
    const x = src[c] as Float32Array;
    const y = dst[c] as Float32Array;
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0; j < n; j++) {
        const v = (x[j] as number) * 0.25;
        let acc = 0;
        for (const cb of combs) {
          const o = cb.buf[cb.i] as number;
          cb.buf[cb.i] = v + cb.g * o;
          cb.i = cb.i + 1 === cb.buf.length ? 0 : cb.i + 1;
          acc += o;
        }
        for (const ap of aps) {
          const o = ap.buf[ap.i] as number;
          const u = acc + 0.5 * o;
          ap.buf[ap.i] = u;
          ap.i = ap.i + 1 === ap.buf.length ? 0 : ap.i + 1;
          acc = o - 0.5 * u;
        }
        if (pass === 1) {
          y[j] = (y[j] as number) + wet * acc;
        }
      }
    }
  }
}

interface Density {
  /** Reverberation level and decay (T60, s). */
  wet: number;
  t60S: number;
  /** Noise-like wash: level, high tilt (0 to 1), lowest point of its level walk. */
  wash: number;
  bright: number;
  floor: number;
}

/**
 * Per music kind: how much hall and noise-like content the mix carries. Chosen with the dot measure of the third
 * realism round (isolated dots per waterfall row inside +/-60 kHz, away from carrier and pilot): the hot mix had 0.7 to
 * 1.4 there before, real stations 0 to 0.12.
 */
const DENSITY: Record<'hot' | 'soft' | 'classical' | 'pad', Density> = {
  hot: { wet: 0.35, t60S: 1.4, wash: 0.12, bright: 0.6, floor: 0.35 },
  soft: { wet: 0.4, t60S: 1.8, wash: 0.06, bright: 0.5, floor: 0.3 },
  classical: { wet: 0.5, t60S: 2.4, wash: 0.025, bright: 0.3, floor: 0.4 },
  pad: { wet: 0.3, t60S: 1.5, wash: 0.03, bright: 0.4, floor: 0.4 },
};

/** Hall and wash for one mix, each station's amounts drawn within +-20 percent from its seed (its own generator, so the notes stay as they were). */
function densify(out: Stereo, rate: number, seed: number, d: Density): void {
  const r = rng((seed ^ 0x2545f491) >>> 0);
  addReverb(out, rate, d.wet * (0.8 + 0.4 * r()), d.t60S * (0.8 + 0.4 * r()));
  addWash(out, rate, r, d.wash * (0.8 + 0.4 * r()), d.bright, d.floor);
}

const MINOR = [0, 3, 7, 10, 12, 15];
const MAJOR = [0, 4, 7, 11, 12, 14];

/**
 * Start and length of each bar, seconds: the bar length follows a seeded random walk of up to about +-6 percent around the
 * nominal four beats (tempo drift and push and pull, as played music has), scaled so the bars fill exactly bars x 4 x beat.
 */
export function barTimes(bars: number, beat: number, rand: () => number): { start: number[]; len: number[] } {
  const raw: number[] = [];
  let w = 0;
  for (let i = 0; i < bars; i++) {
    w = Math.max(-0.06, Math.min(0.06, 0.6 * w + 0.045 * (rand() - 0.5) * 2));
    raw.push(1 + w);
  }
  const k = bars / raw.reduce((a, b) => a + b, 0);
  const len = raw.map((x) => x * k * 4 * beat);
  const start: number[] = [];
  let t = 0;
  for (const l of len) {
    start.push(t);
    t += l;
  }

  return { start, len };
}

/**
 * Seeded stereo music at `rate`, `length` samples. `hot`: four on the floor with snare and hats, bass, chord stabs and a
 * lead. `soft`: bass, plucked chords and a pad with brushed hats. `classical`: slow string swells and a melody with
 * wide dynamics, nothing percussive.
 */
export function synthMusic(
  kind: 'hot' | 'soft' | 'classical' | 'pad',
  rate: number,
  length: number,
  seed: number,
  opts: { beatS?: number; progression?: readonly number[] } = {}
): Stereo {
  const out: Stereo = { l: new Float32Array(length), r: new Float32Array(length) };
  const rand = rng(seed);
  const seconds = length / rate;
  const beat = opts.beatS ?? 0.5;
  const scale = rand() < 0.5 ? MINOR : MAJOR;
  const root = 40 + Math.floor(rand() * 7);
  const progression = opts.progression ?? [0, 5, 3, 7];
  const bars = Math.floor(seconds / (4 * beat));
  const chordAt = (bar: number): number => root + (progression[bar % progression.length] as number);
  // Where each bar starts: the tempo drifts (a seeded walk, a few percent either way, never a click track), the bars always fill the loop
  const bt = barTimes(bars, beat, rand);
  const barStart = (bar: number): number => bt.start[bar] as number;
  const barBeat = (bar: number): number => (bt.len[bar] as number) / 4;
  // Sections: density (0 sparse, 1 full) changes every two bars, and every bar has its own level (automation, about 3 dB)
  const density = Array.from({ length: Math.ceil(bars / 2) }, () => 0.3 + 0.7 * rand() ** 0.7);
  const barGain = Array.from({ length: bars }, () => 0.7 + 0.3 * rand());
  const densityAt = (bar: number): number => density[Math.floor(bar / 2)] as number;
  if (kind === 'pad' || kind === 'soft') {
    for (let bar = 0; bar < bars; bar++) {
      const c = chordAt(bar);
      const g = barGain[bar] as number;
      for (const [i, iv] of [0, scale === MINOR ? 3 : 4, 7].entries()) {
        addVoice(out, rate, {
          startS: barStart(bar),
          durS: 4 * barBeat(bar),
          hz: midiHz(c + 24 + iv),
          amp: (kind === 'pad' ? 0.1 : 0.07) * g,
          pan: (i - 1) * 0.7,
          harmonics: 6,
          attackS: 0.4,
          decayS: 100,
          releaseS: 0.6,
        });
      }
    }
  }
  if (kind === 'pad') {
    addAmbience(out, rate, rand, 0.5);
    densify(out, rate, seed, DENSITY.pad);

    return out;
  }
  if (kind === 'soft') {
    for (let bar = 0; bar < bars; bar++) {
      const c = chordAt(bar);
      const g = barGain[bar] as number;
      const d = densityAt(bar);
      const bb = barBeat(bar);
      const t0 = barStart(bar);
      // The bass pattern changes from bar to bar: some bars rest on the second note, some add a pick-up
      if (rand() < 0.9) addVoice(out, rate, { startS: t0 + 0.012 * (rand() - 0.5), durS: 2 * bb, hz: midiHz(c), amp: 0.25 * g, pan: 0, harmonics: 5, attackS: 0.01, decayS: 0.5 });
      if (rand() < 0.4 + 0.5 * d)
        addVoice(out, rate, {
          startS: t0 + 2 * bb + 0.012 * (rand() - 0.5),
          durS: 2 * bb,
          hz: midiHz(c + (rand() < 0.5 ? 7 : 5)),
          amp: 0.2 * g,
          pan: 0,
          harmonics: 5,
          attackS: 0.01,
          decayS: 0.5,
        });
      if (rand() < 0.3) addVoice(out, rate, { startS: t0 + 3.5 * bb, durS: 0.5 * bb, hz: midiHz(c + 12), amp: 0.14 * g, pan: 0, harmonics: 5, attackS: 0.01, decayS: 0.3 });
      for (let q = 0; q < 8; q++) {
        if (rand() > 0.35 + 0.65 * d) continue;
        const note = c + 24 + (scale[Math.floor(rand() * scale.length)] as number);
        addVoice(out, rate, {
          startS: t0 + q * 0.5 * bb + 0.02 * (rand() - 0.5),
          durS: 0.15 + 0.3 * rand(),
          hz: midiHz(note),
          amp: (0.05 + 0.07 * rand()) * g,
          pan: -0.5 + rand(),
          harmonics: 4,
          attackS: 0.005,
          decayS: 0.15 + 0.2 * rand(),
        });
      }
      for (let h = 0; h < 8; h++) {
        if (rand() < 0.25 * (1 - d)) continue;
        addNoiseHit(out, rate, rand, t0 + h * bb * 0.5 + 0.01 * (rand() - 0.5), 0.05 + 0.08 * rand(), (0.025 + 0.05 * rand()) * g, 2, 0.3);
      }
    }
    addAmbience(out, rate, rand, 0.4);
    densify(out, rate, seed, DENSITY.soft);

    return out;
  }
  if (kind === 'hot') {
    // Kick patterns on sixteenth slots (four on the floor, drop-outs, syncopation, half time)
    const KICKS: readonly (readonly number[])[] = [
      [0, 4, 8, 12],
      [0, 4, 8, 12],
      [0, 4, 8, 11, 12],
      [0, 3, 8, 12],
      [0, 6, 8, 12, 14],
      [0, 8, 10],
      [0, 4, 7, 8, 12],
    ];
    for (let bar = 0; bar < bars; bar++) {
      const c = chordAt(bar);
      const g = barGain[bar] as number;
      const d = densityAt(bar);
      const bb = barBeat(bar);
      const t0 = barStart(bar);
      const sx = bb / 4;
      // A break: no drums for a bar now and then, more often in the sparse sections
      const drums = rand() > 0.28 * (1 - d);
      const kicks = KICKS[Math.floor(rand() * KICKS.length)] as readonly number[];
      for (let k = 0; k < 16; k++) {
        const slotT = t0 + k * sx + 0.016 * (rand() - 0.5);
        if (drums && kicks.includes(k) && rand() > 0.07) addNoiseHit(out, rate, rand, slotT, 0.16 + 0.1 * rand(), (0.55 + 0.45 * rand()) * g, 0, 0, 100 + 20 * rand());
        if (drums && (k === 4 || k === 12) && rand() > 0.12) addNoiseHit(out, rate, rand, slotT, 0.12 + 0.12 * rand(), (0.35 + 0.25 * rand()) * g, 1, 0.1);
        if (drums && (k === 7 || k === 15) && rand() < 0.2 * d) addNoiseHit(out, rate, rand, slotT, 0.06, 0.18 * g, 1, -0.1);
        const hatP = d > 0.65 ? 0.9 : k % 2 === 0 ? 0.8 : 0.25;
        if (drums && rand() < hatP * (0.4 + 0.6 * d)) addNoiseHit(out, rate, rand, slotT, 0.03 + 0.05 * rand(), (0.06 + 0.12 * rand()) * g, 3, 0.4);
        // Bass and chord stabs on varied slots
        if (k % 2 === 1 && rand() < 0.35 + 0.5 * d)
          addVoice(out, rate, {
            startS: slotT,
            durS: sx * (1 + rand()),
            hz: midiHz(c + (rand() < 0.75 ? 0 : 7)),
            amp: 0.4 * g,
            pan: 0,
            harmonics: 10,
            attackS: 0.005,
            decayS: 0.25 + 0.2 * rand(),
          });
        if (k % 4 === 0 && rand() < 0.3 + 0.7 * d) {
          for (const [i, iv] of [0, scale === MINOR ? 3 : 4, 7].entries()) {
            addVoice(out, rate, {
              startS: slotT,
              durS: bb * (0.4 + 0.5 * rand()),
              hz: midiHz(c + 24 + iv),
              amp: 0.13 * g,
              pan: (i - 1) * 0.9,
              harmonics: 12,
              attackS: 0.005,
              decayS: 0.4,
            });
          }
        }
      }
      // A fill in the last beat of every fourth bar (a snare roll that grows), sometimes a crash
      if (bar % 4 === 3 && rand() < 0.75) {
        for (let k = 0; k < 8; k++) addNoiseHit(out, rate, rand, t0 + 3 * bb + (k * bb) / 8, 0.08, (0.2 + 0.07 * k) * g, 1, -0.1 + 0.05 * k);
      }
      for (let q = 0; q < 8; q++) {
        if (rand() > 0.2 + 0.8 * d) continue;
        const note = c + 36 + (scale[Math.floor(rand() * scale.length)] as number);
        addVoice(out, rate, {
          startS: t0 + q * bb * 0.5 + 0.02 * (rand() - 0.5),
          durS: bb * (0.25 + 0.6 * rand()),
          hz: midiHz(note),
          amp: (0.1 + 0.1 * rand()) * g,
          pan: 0.3 * Math.sin(q),
          harmonics: 14,
          attackS: 0.01,
          decayS: 0.3 + 0.4 * rand(),
          vibratoHz: 5.5,
          vibratoCents: 20,
        });
      }
    }
    addAmbience(out, rate, rand, 0.35);
    densify(out, rate, seed, DENSITY.hot);

    return out;
  }
  // classical: string swells of irregular length (1.3 to 4 s, overlapping), not one per bar, so neither the swells nor the
  // band power keep a beat once the processor has evened the level out (a bar-long swell gave a 0.6 autocorrelation peak)
  let phraseT = 0;
  for (let k = 0; phraseT < seconds - 0.3; k++) {
    const c = chordAt(k);
    const durS = Math.min(1.3 + 2.7 * rand(), seconds - phraseT);
    // A swell of different loudness per phrase: wide dynamics before the processor
    const dyn = 0.3 + 0.7 * rand();
    for (const [i, iv] of [0, scale === MINOR ? 3 : 4, 7, 12].entries()) {
      addVoice(out, rate, {
        startS: phraseT,
        durS: durS + 0.4,
        hz: midiHz(c + 12 + iv),
        amp: 0.12 * dyn,
        pan: (i - 1.5) * 0.5,
        harmonics: 9,
        attackS: 0.5 + 0.6 * rand(),
        decayS: 100,
        releaseS: 1,
        vibratoHz: 4 + 3 * rand(),
        vibratoCents: 4,
      });
    }
    // Zero to three melody notes at free times inside the phrase
    const notes = Math.floor(rand() * 4);
    for (let m = 0; m < notes; m++) {
      const note = c + 36 + (scale[Math.floor(rand() * scale.length)] as number);
      addVoice(out, rate, {
        startS: phraseT + durS * rand(),
        durS: 0.35 + 1.4 * rand(),
        hz: midiHz(note),
        amp: 0.14 * dyn,
        pan: 0.4,
        harmonics: 7,
        attackS: 0.15 + 0.3 * rand(),
        decayS: 100,
        releaseS: 0.8,
        vibratoHz: 4.5 + 2 * rand(),
        vibratoCents: 12,
      });
    }
    phraseT += durS;
  }
  addAmbience(out, rate, rand, 0.45);
  densify(out, rate, seed, DENSITY.classical);

  return out;
}

/** Hann-windowed sinc low-pass taps, unity DC gain, odd length. */
function sincTaps(cutHz: number, rateHz: number, taps: number): Float64Array {
  const h = new Float64Array(taps);
  const m = (taps - 1) / 2;
  const fc = cutHz / rateHz;
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const t = i - m;
    const sinc = t === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * t) / (Math.PI * t);
    h[i] = sinc * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)));
    sum += h[i] as number;
  }
  for (let i = 0; i < taps; i++) {
    h[i] = (h[i] as number) / sum;
  }

  return h;
}

/**
 * Upsamples a loop by the integer `up` (circular, zero-phase): a polyphase Hann-windowed sinc, 15 kHz pass, 129 taps at
 * the output rate (main lobe about 6 kHz wide at 192 kHz, so the stop band starts near 21 kHz). The synthesised music has
 * nothing above 13 kHz, so its first image (at 48 - 13 = 35 kHz) sits well over 40 dB down; the shipped speech clip has
 * little above 15 kHz. (193 taps until the third realism round; 129 pays for the hall and wash of `densify`.)
 */
export function upsampleLoop(x: Float32Array, up: number, outRateHz: number): Float32Array {
  const taps = 129;
  const h = sincTaps(17_500, outRateHz, taps);
  const m = (taps - 1) / 2;
  const n = x.length;
  const out = new Float32Array(n * up);
  const per = Math.ceil(taps / up);
  // The loop with `per` samples of its own ends on each side, so that the inner loop needs no wrapping
  const pad = per + 1;
  const xp = new Float32Array(n + 2 * pad);
  for (let i = 0; i < xp.length; i++) {
    xp[i] = x[(((i - pad) % n) + n) % n] as number;
  }
  for (let i = 0; i < n * up; i++) {
    // Output i = sum over input samples j of x[j] up h[i - j up + m]; j up within m of i
    const phase = (i + m) % up;
    const jMax = Math.floor((i + m) / up);
    let acc = 0;
    for (let q = 0, k = phase, j = jMax; q < per && k < taps; q++, k += up, j--) {
      acc += (xp[j + pad] as number) * (h[k] as number);
    }
    out[i] = acc * up;
  }

  return out;
}

/** Fixed seeds per format, so the same build gives the same samples. */
const FORMAT_SEED: Record<ProgrammeFormat, number> = { talk: 7101, 'music-hot': 7202, 'music-soft': 7303, classical: 7404 };

const PROGRESSIONS: readonly (readonly number[])[] = [
  [0, 5, 3, 7],
  [0, 3, 5, 7],
  [0, 7, 5, 3],
  [0, 5, 7, 5],
  [0, 3, 7, 5],
];

/** How one station's processor is set: a seeded point between light and aggressive processing, and the stereo width. */
export interface StationProcessing {
  preset: ProcessorPreset;
  /** Side gain before processing, 1 = as synthesised. */
  width: number;
  /** 0 (light) to 1 (aggressive). */
  aggression: number;
  label: 'light' | 'moderate' | 'aggressive';
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Processor settings of a station from its seed: every station draws a point `aggression` in [0, 1] and from it the clipper
 * drive, loudness target, look-ahead and release. The ranges stay well under the classic "everything at the limit"
 * setting, because a modulation that sits on the limit puts its frequency histogram on the limit and the spectrum
 * grows horns at the edges; a real station's processor holds peaks, not the whole programme, there.
 */
export function stationProcessing(format: ProgrammeFormat, seed: number): StationProcessing {
  const u = (k: number): number => unitHash(seed, k, 21);
  const aggression = u(14);
  const base = FORMAT_PRESETS[format];
  const label = aggression > 0.66 ? 'aggressive' : aggression > 0.33 ? 'moderate' : 'light';
  let preset: ProcessorPreset;
  if (format === 'classical') {
    preset = { ...base, clipDrive: 1.6, hfCeiling: 0.12, targetRms: lerp(0.6, 0.66, u(2)), lookaheadS: lerp(0.002, 0.004, u(3)) };
  } else if (format === 'talk') {
    // Speech processing: fast AGC and an HF limiter, so the body of the voice reaches the deviation the music stations do
    preset = {
      compressor: { ...base.compressor, ratio: lerp(base.compressor.ratio * 0.6, base.compressor.ratio, aggression) },
      targetRms: lerp(0.6, 0.68, aggression),
      clipDrive: lerp(1.8, 2.3, aggression),
      hfCeiling: 0.14,
      lookaheadS: lerp(0.004, 0.0015, aggression),
    };
  } else {
    // Rates and drives raised and an HF limiter added (sim tells 4): the body of the music, not its treble, now drives the deviation
    const [driveLo, driveHi, rmsLo, rmsHi] = format === 'music-hot' ? [1.3, 2.1, 0.44, 0.58] : [1.3, 1.9, 0.52, 0.62];
    preset = {
      compressor: {
        ...base.compressor,
        ratio: lerp(base.compressor.ratio * 0.6, base.compressor.ratio, aggression),
        releaseS: lerp(base.compressor.releaseS * 1.6, base.compressor.releaseS, aggression),
      },
      targetRms: lerp(rmsLo, rmsHi, aggression),
      clipDrive: lerp(driveLo, driveHi, aggression),
      hfCeiling: 0.14,
      lookaheadS: lerp(0.004, 0.0015, aggression),
    };
  }

  // Music carries a real L-R: a fuller difference signal, decorrelated from the sum by the wash and the hall (stereo difference
  // energy fills the 23 to 53 kHz part of the composite, and so the shoulders of the FM spectrum). Talk stays narrow.
  const width = format === 'talk' ? lerp(0.55, 1.15, u(4)) : format === 'classical' ? lerp(0.5, 0.75, u(4)) : lerp(0.85, 1.35, u(4));

  return { preset, width, aggression, label };
}

/** Options for one build: the default (none) is the original single seeded loop of the format. */
export interface BuildOptions {
  seed?: number;
  seconds?: number;
  preset?: ProcessorPreset;
  width?: number;
  /** Music kind for a loop that is not the format's own (the music bed under a talk station). */
  musicKind?: 'hot' | 'soft' | 'classical';
}

/**
 * Builds one station's processed programme. `speech` is the shipped bulletin clip at `rate` (a whole number of pilot
 * periods long); `mono` gives a mono programme (a mono station's L and R are the same).
 */
export function buildStationProgramme(format: ProgrammeFormat, speech: Float32Array, rate: number, trackRate: number, mono: boolean, opts: BuildOptions = {}): StationProgramme {
  const q = stereoLoopQuantum(rate);
  const seed = opts.seed ?? FORMAT_SEED[format];
  let l: Float32Array;
  let r: Float32Array;
  if (format === 'talk' && !opts.musicKind) {
    const len = Math.max(q, Math.floor(speech.length / q) * q);
    const bed = synthMusic('pad', rate, len, seed);
    l = new Float32Array(len);
    r = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const v = (speech[i] ?? 0) * 0.9;
      l[i] = v + (bed.l[i] as number) * 0.5;
      r[i] = v + (bed.r[i] as number) * 0.5;
    }
  } else {
    const seconds = opts.seconds ?? 16;
    const len = Math.floor(seconds * rate) - (Math.floor(seconds * rate) % q);
    const kind = opts.musicKind ?? (format === 'music-hot' ? 'hot' : format === 'music-soft' ? 'soft' : 'classical');
    // With a seeded variant the tempo (whole bars in the loop, so the loop stays seamless) and the chord order are drawn too
    const varied = opts.seed !== undefined;
    // Whole bars at a seeded tempo of 92 to 150 beats per minute (the loop length is fixed, so the bar count follows)
    const bars = varied ? Math.max(3, Math.round(seconds / (4 * (0.4 + 0.25 * unitHash(seed, 31, 0))))) : 6;
    const beatS = varied ? (len / rate / (4 * bars)) * (1 - 1e-9) : 0.5;
    const progression = varied ? (PROGRESSIONS[Math.floor(unitHash(seed, 32, 0) * PROGRESSIONS.length)] as readonly number[]) : undefined;
    const m = synthMusic(kind, rate, len, seed, { beatS, ...(progression ? { progression } : {}) });
    l = m.l;
    r = m.r;
  }
  if (mono) {
    for (let i = 0; i < l.length; i++) {
      const v = 0.5 * ((l[i] as number) + (r[i] as number));
      l[i] = v;
      r[i] = v;
    }
  } else if (opts.width !== undefined && opts.width !== 1) {
    for (let i = 0; i < l.length; i++) {
      const a = l[i] as number;
      const b = r[i] as number;
      const mid = 0.5 * (a + b);
      const side = 0.5 * (a - b) * opts.width;
      l[i] = mid + side;
      r[i] = mid - side;
    }
  }
  const up = trackRate / rate;
  const lu = upsampleLoop(l, up, trackRate);
  const ru = mono ? lu : upsampleLoop(r, up, trackRate);

  const base = opts.preset ?? FORMAT_PRESETS[format];
  const out = processBroadcast(lu, ru, trackRate, {
    ...base,
    flutterDb: base.flutterDb ?? FLUTTER_DB[format],
    flutterSeed: base.flutterSeed ?? Math.floor(unitHash(seed, 61, 0) * 2 ** 31),
  });
  applyPauses(out.mid, out.side, trackRate, format, seed);

  return out;
}
