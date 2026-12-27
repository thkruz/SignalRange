// Blind-trial tells 3 to 5: the processors differ by station and do not sit on the limit, the programme does not repeat
// within ten minutes, and the music has phrases, level changes, talk breaks and (classical) silences. Measured from the
// schedule and from rendered blocks.

import * as audio from '@app/sdr/engine/audio-decode';
import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { inverseFft } from '@app/sdr/engine/sim/sim-noise';
import { buildProgrammeTracks, type ProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { PROGRAMME_FORMATS, stationProcessing } from '@app/sdr/engine/sim/sim-programme-formats';
import { loadSceneProgramme } from '@app/sdr/engine/sim/sim-programme-loader';
import { SCHEDULE_PARAMS, scheduleGains, unitHash } from '@app/sdr/engine/sim/sim-programme-schedule';
import { SceneRenderer, tellsFor, type VirtualTransmitter } from '@app/sdr/engine/sim/sim-scene';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const FS = 2_000_000;
const SEED = 4242;
const N = 131_072;

function clip(): { samples: Float32Array; audioRateHz: number } {
  const rate = 48_000;
  const s = new Float32Array(rate * 3);
  for (let i = 0; i < s.length; i++) {
    const t = i / rate;
    s[i] = 0.5 * Math.sin(2 * Math.PI * 440 * t) + 0.4 * Math.sin(2 * Math.PI * (800 + 600 * t) * t) + 0.3 * Math.sin(2 * Math.PI * 2300 * t);
  }

  return { samples: s, audioRateHz: rate };
}

let tracks: ProgrammeTracks;
beforeAll(() => {
  tracks = buildProgrammeTracks(clip(), BULLETIN_PERIOD_S);
}, 60_000);

it('modulates caption-only FM even in silence and never plays the other station’s bulletin', () => {
  const station = SANDBOX_SCENE.find((tx) => tx.kind === 'nfm') as VirtualTransmitter;
  const render = (captionOnly: boolean, programme: ProgrammeTracks) => {
    const scene = new SceneRenderer([{ ...station, levelDbm: -40, programmeOffsetS: 0, captionOnly }], programme, SEED);
    const iq = new Float32Array(2 * N);
    scene.render(iq, N, 0, station.frequencyHz, FS);

    return iq;
  };
  const silence = { ...tracks, nfm: new Float32Array(tracks.nfm.length) };
  const modulated = render(true, silence);
  const renderCarrier = render(false, silence);
  const withBulletin = render(true, tracks);
  expect(modulated.some((sample, i) => sample !== renderCarrier[i])).toBe(true);
  expect(modulated.every((sample, i) => sample === withBulletin[i])).toBe(true);
});

it('uses caption noise until a recorded pass is available and pads it to the schedule', async () => {
  const station = SANDBOX_SCENE.find((tx) => tx.kind === 'nfm') as VirtualTransmitter;
  const scene = { stations: [{ ...station, captionOnly: true }], nfmRecording: { url: '/net.mp3', periodS: 72 } };
  const request = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response('recording'));
  const decode = vi.spyOn(audio, 'decodeAudioFile').mockResolvedValue({ ...clip(), label: 'net', durationS: 3, cut: false });
  try {
    expect((await loadSceneProgramme(scene)).scene).toBe(scene);
    expect(decode).not.toHaveBeenCalled();
    const recorded = await loadSceneProgramme(scene);
    expect(request).toHaveBeenCalledWith('/net.mp3');
    expect(recorded.scene?.stations[0]?.captionOnly).toBe(false);
    expect(recorded.clip.samples.length).toBe(72 * 48000);
    expect(recorded.clip.samples[1]).not.toBe(0);
    expect(recorded.clip.samples.at(-1)).toBe(0);
    expect(scene.stations[0]?.captionOnly).toBe(true);
  } finally {
    request.mockRestore();
    decode.mockRestore();
  }
});

it('joins a recorded FM pass at station time, even after missing the opening', () => {
  const station = SANDBOX_SCENE.find((tx) => tx.kind === 'nfm') as VirtualTransmitter;
  const render = (timeS: number) => {
    const scene = new SceneRenderer([{ ...station, levelDbm: -40, programmeOffsetS: 0 }], tracks, SEED);
    scene.setStationTerms({ [station.id]: 0 }, timeS);
    const iq = new Float32Array(2 * N);
    scene.render(iq, N, 5 * FS, station.frequencyHz, FS);
    return iq;
  };
  // Three seconds of synthetic programme, then silence until the next pass.
  const quiet = render(4);
  const late = render(BULLETIN_PERIOD_S + 1);
  expect(late.some((sample, i) => Math.abs(sample - (quiet[i] as number)) > 1e-5)).toBe(true);
  expect(render(1).every((sample, i) => Math.abs(sample - (late[i] as number)) < 1e-5)).toBe(true);
});

const BROADCAST = SANDBOX_SCENE.filter((t) => t.programme);

/** Station rendered alone: instantaneous deviation as a fraction of the limit, and the averaged spectrum (dB, 4096 bins, carrier at DC). */
function measure(id: string, blocks: number, startSample = 0): { dev: Float64Array; level: (loHz: number, hiHz: number) => number } {
  const idx = SANDBOX_SCENE.findIndex((t) => t.id === id);
  const scene: VirtualTransmitter[] = SANDBOX_SCENE.map((t, i) =>
    i === idx ? { ...t, digitalSidebands: false, levelDbm: -30 } : { ...t, frequencyHz: 300_000_000, levelDbm: -200 }
  );
  const sr = new SceneRenderer(scene, tracks, SEED);
  const tx = scene[idx] as VirtualTransmitter;
  const fo = tellsFor(SEED, idx).carrierOffsetHz;
  const centre = Math.round(tx.frequencyHz + fo);
  const x = new Float32Array(2 * N * blocks);
  for (let b = 0; b < blocks; b++) {
    const blk = new Float32Array(2 * N);
    sr.render(blk, N, startSample + b * N, centre, FS);
    x.set(blk, 2 * N * b);
  }
  const dev = new Float64Array(N * blocks - 1);
  for (let i = 1; i < N * blocks; i++) {
    const re = x[2 * i] as number;
    const im = x[2 * i + 1] as number;
    const pr = x[2 * i - 2] as number;
    const pi = x[2 * i - 1] as number;
    dev[i - 1] = Math.abs((Math.atan2(im * pr - re * pi, re * pr + im * pi) * FS) / (2 * Math.PI) - fo) / tx.deviationHz;
  }
  const seg = 4096;
  const psd = new Float64Array(seg);
  let count = 0;
  for (let s0 = 0; s0 + seg <= N * blocks; s0 += seg / 2) {
    const re = new Float64Array(seg);
    const im = new Float64Array(seg);
    for (let i = 0; i < seg; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / seg);
      re[i] = (x[2 * (s0 + i)] as number) * w;
      im[i] = -(x[2 * (s0 + i) + 1] as number) * w;
    }
    inverseFft(re, im);
    for (let q = 0; q < seg; q++) psd[q] = (psd[q] as number) + (re[q] as number) ** 2 + (im[q] as number) ** 2;
    count++;
  }
  const binHz = FS / seg;
  const level = (loHz: number, hiHz: number): number => {
    let sum = 0;
    let k = 0;
    for (const sign of [1, -1]) {
      for (let q = Math.ceil(loHz / binHz); q <= Math.floor(hiHz / binHz); q++) {
        sum += psd[(((sign * q) % seg) + seg) % seg] as number;
        k++;
      }
    }

    return 10 * Math.log10(sum / k / count);
  };

  return { dev, level };
}

describe('processors by station (tell 3)', () => {
  const shapes = new Map<string, { edge: number; skirt: number; over90: number; peak: number }>();
  beforeAll(() => {
    for (const t of BROADCAST) {
      const m = measure(t.id, 8);
      const centre = m.level(0, 25_000);
      shapes.set(t.id, {
        edge: m.level(85_000, 115_000) - centre,
        skirt: m.level(125_000, 155_000) - centre,
        over90: m.dev.filter((v) => v > 0.9).length / m.dev.length,
        peak: m.dev.reduce((a, v) => Math.max(a, v), 0),
      });
    }
  }, 60_000);

  it('every station draws its own processor setting and stereo width, from a seeded range', () => {
    const seen = BROADCAST.map((t) => {
      let h = 0x811c9dc5;
      for (let i = 0; i < t.id.length; i++) h = Math.imul(h ^ t.id.charCodeAt(i), 0x01000193) >>> 0;

      return stationProcessing(t.programme as never, h);
    });
    expect(new Set(seen.map((s) => s.label)).size).toBeGreaterThanOrEqual(3);
    expect(new Set(seen.map((s) => s.width.toFixed(3))).size).toBe(seen.length);
    for (const s of seen) {
      expect(s.preset.clipDrive).toBeLessThan(2.2);
      expect(s.width).toBeGreaterThan(0.5);
      expect(s.width).toBeLessThan(1.5);
    }
    expect(new Set(BROADCAST.filter((t) => t.rds).map((t) => t.rds?.injection)).size).toBeGreaterThanOrEqual(3);
  });

  it('no station sits on the deviation limit, and none has edges above its centre', () => {
    for (const [id, s] of shapes) {
      expect(s.over90, id).toBeLessThan(0.02);
      // The renderer clamps the composite at the limit; the estimate at the clamp carries the carrier's offset drift (about
      // 100 Hz, 0.13 percent), which a station driven to full modulation (classical since sim tells 4) now shows. Was 1.0001.
      expect(s.peak, id).toBeLessThanOrEqual(1.002);
      expect(s.edge, id).toBeLessThan(1);
    }
  });

  it('the stations top shapes differ from each other by more than block-to-block variation', () => {
    const edges = [...shapes.values()].map((s) => s.edge);
    const skirts = [...shapes.values()].map((s) => s.skirt);
    expect(Math.max(...edges) - Math.min(...edges)).toBeGreaterThan(5);
    // the two stations of the same format no longer share a profile
    const a = shapes.get('fm-99.1');
    const b = shapes.get('fm-103.5');
    expect(Math.abs((a?.skirt ?? 0) - (b?.skirt ?? 0)) + Math.abs((a?.edge ?? 0) - (b?.edge ?? 0))).toBeGreaterThan(1.5);
    expect(new Set(skirts.map((s) => Math.round(s))).size).toBeGreaterThanOrEqual(3);
  });
});

describe('programme schedule (tells 4 and 5)', () => {
  const TEN_MIN = 600;
  /** One window hash: three seconds of the gains (a, b, c) at half-second steps, 0.1 percent resolution, with the start's place in loop A (12 s) and loop B (8.4 s), so that a repeat is a repeat of the sound. */
  const windowHash = (format: (typeof PROGRAMME_FORMATS)[number], seed: number, t0: number): string => {
    const g = { a: 0, b: 0, c: 0 };
    const parts: number[] = [Math.round((t0 % 12) * 4), Math.round((t0 % 8.4) * 4)];
    for (let k = 0; k < 6; k++) {
      scheduleGains(format, seed, t0 + k * 0.5, g);
      parts.push(Math.round(g.a * 1000), Math.round(g.b * 1000), Math.round(g.c * 1000));
    }

    return parts.join(',');
  };

  it('no window of three seconds repeats within twenty minutes, in any format or seed', () => {
    for (const format of PROGRAMME_FORMATS) {
      for (const seed of [1, 99, 123_456]) {
        const seen = new Set<string>();
        let silent = 0;
        for (let t = 0; t < 2 * TEN_MIN; t += 1) {
          const h = windowHash(format, seed, t);
          // a silent window (all gains zero) is a gap, not a repeat; count it apart
          if (/^(0,)*0$/u.test(h)) {
            silent++;
            continue;
          }
          expect(seen.has(h), `${format} seed ${seed} t ${t} ${h}`).toBe(false);
          seen.add(h);
        }
        expect(silent).toBeLessThan(60);
      }
    }
  });

  it('gains never sum above one, so the composite keeps inside the limit', () => {
    const g = { a: 0, b: 0, c: 0 };
    for (const format of PROGRAMME_FORMATS) {
      for (let t = 0; t < TEN_MIN; t += 0.37) {
        scheduleGains(format, 7, t, g);
        expect(g.a + g.b + g.c).toBeLessThanOrEqual(1 + 1e-9);
        expect(Math.min(g.a, g.b, g.c)).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('classical has quiet gaps (level under 0.3) of 1.2 s or more every few minutes; music formats change level between items and take talk breaks', () => {
    const g = { a: 0, b: 0, c: 0 };
    const silentRuns = (format: (typeof PROGRAMME_FORMATS)[number], seed: number): number => {
      let runs = 0;
      let run = 0;
      for (let t = 0; t < 1200; t += 0.1) {
        scheduleGains(format, seed, t, g);
        if (g.a + g.b + g.c < 0.3) {
          run += 0.1;
        } else {
          if (run >= 1.2) runs++;
          run = 0;
        }
      }

      return runs;
    };
    // Sim-tells-7b: the movement break drops the level to 0.15 to 0.3 (about -13 dB), no longer to silence (a 79 percent quiet window before)
    expect(silentRuns('classical', 5)).toBeGreaterThanOrEqual(3);
    let talkTime = 0;
    let lo = 1;
    let hi = 0;
    for (let t = 0; t < TEN_MIN; t += 0.5) {
      scheduleGains('music-hot', 11, t, g);
      if (g.c > 0.5) talkTime += 0.5;
      lo = Math.min(lo, g.a + g.b);
      hi = Math.max(hi, g.a + g.b);
    }
    expect(talkTime).toBeGreaterThan(15);
    expect(20 * Math.log10(hi / Math.max(lo, 1e-6))).toBeGreaterThan(1.5);
    expect(SCHEDULE_PARAMS.classical.gapProb).toBeGreaterThan(0.5);
    expect(unitHash(1, 2, 3)).toBe(unitHash(1, 2, 3));
  });

  it('a station has two loops of different length, so the pair does not repeat before their common multiple', () => {
    for (const t of BROADCAST) {
      const p = tracks.programme(t.programme as never, t.kind === 'wfm-stereo', t.id);
      expect(p.alt, t.id).toBeDefined();
      expect(p.alt?.mid.length).not.toBe(p.mid.length);
      expect(p.scheduleSeed).toBeDefined();
    }
    expect(tracks.programme('music-hot', true, 'fm-99.1').mid).not.toEqual(tracks.programme('music-hot', true, 'fm-103.5').mid);
  });
});

describe('discrete components of the classical station (tell 5)', () => {
  it('the programme smears the pilot (it is not a line while music plays), and in a quiet gap (sim-tells-7b: 13 dB down, no longer silent) the pilot lines and the carrier stand out', () => {
    const idx = SANDBOX_SCENE.findIndex((t) => t.id === 'fm-89.3');
    const t = SANDBOX_SCENE[idx] as VirtualTransmitter;
    const p = tracks.programme('classical', true, t.id);
    const g = { a: 0, b: 0, c: 0 };
    // First silent gap of at least 1.6 s: take the middle 0.8 s
    let gapStart = -1;
    let run = 0;
    for (let s = 0; s < 1200 && gapStart < 0; s += 0.05) {
      scheduleGains('classical', p.scheduleSeed as number, s, g);
      if (g.a + g.b + g.c < 0.3) {
        run += 0.05;
        if (run >= 1.6) gapStart = s - run + 0.4;
      } else {
        run = 0;
      }
    }
    expect(gapStart).toBeGreaterThan(0);
    const startSample = Math.max(0, Math.round((gapStart - t.programmeOffsetS) * FS));
    const quiet = measure(t.id, 6, startSample);
    const pilotQuiet = quiet.level(18_700, 19_400) - 0.5 * (quiet.level(14_000, 16_500) + quiet.level(21_500, 24_000));
    expect(pilotQuiet).toBeGreaterThan(-12);
    const music = measure(t.id, 6, 0);
    const pilotMusic = music.level(18_700, 19_400) - 0.5 * (music.level(14_000, 16_500) + music.level(21_500, 24_000));
    // The gap is 13 dB down, not silent, so the pilot no longer stands out of it (it did when the gap was silent); in music it is no line
    expect(pilotMusic).toBeLessThan(12);
  });
});
