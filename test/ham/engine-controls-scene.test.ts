/**
 * @file engine-controls-scene - the "On the air" controls of the SDR program's wideband engine panel
 * The engine is a fake that keeps a scene like the real one does; the file decoder is faked.
 */

import { buildEngineControls } from '@app/ham/hardware/engine-controls';
import type { SdrEngine } from '@app/sdr/engine/engine-client';
import type { SceneSettings, SceneTransmitter } from '@app/sdr/engine/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const decodeMock = vi.hoisted(() => vi.fn());
vi.mock('@app/sdr/engine/audio-decode', () => ({ decodeAudioFile: decodeMock }));

const SIM = 'sim-fm-1';

class FakeEngine {
  state = 'running';
  scene: SceneSettings = { hardwareEnabled: true, transmitters: [] };
  rendering = false;
  source = 'hackrf';
  radioKind = 'hackrf';
  config = { tunerGainDb: 'auto' as number | 'auto' };
  gains = { lnaDb: 16, vgaDb: 16 };
  readonly setSceneCalls: SceneSettings[] = [];
  readonly audioCalls: { id: string; samples: Float32Array | null; rate: number; label: string }[] = [];

  setScene(s: SceneSettings): void {
    this.setSceneCalls.push(structuredClone(s));
    // Like the real client: a caller that does not mention the audio keeps what is loaded
    this.scene = {
      hardwareEnabled: s.hardwareEnabled,
      transmitters: s.transmitters.map((t) => ({ ...t, audio: t.audio === undefined ? this.scene.transmitters.find((x) => x.id === t.id)?.audio : t.audio })),
    };
  }

  setSceneAudio(id: string, samples: Float32Array | null, rate: number, label: string): void {
    this.audioCalls.push({ id, samples, rate, label });
    const audio = samples ? { label, seconds: samples.length / rate } : null;
    this.scene = { hardwareEnabled: this.scene.hardwareEnabled, transmitters: this.scene.transmitters.map((t) => (t.id === id ? { ...t, audio } : t)) };
  }

  start = vi.fn();
  stop = vi.fn();

  diagnostics(): unknown {
    const running = this.state === 'running';
    const sim = this.scene.transmitters.find((t) => t.id === SIM);

    return {
      state: this.state,
      message: '',
      info: null,
      continuity: running
        ? {
            verdict: 'no-loss-detected',
            headline: 'ok',
            lateBlocks: 0,
            breaks: {},
            applicationLoss: false,
            report: {
              elapsedNs: 1_000_000_000n,
              samplesDelivered: 8_000_000n,
              deviceOverrunEvents: 0,
              deviceLongestOverrunBytes: 0,
              deviceSentMinusHostBytes: 0,
              transportFailures: 0,
              transportShortTransfers: 0,
              ringDroppedFrames: 0,
              applicationLostSamples: 0,
              rateErrorPpm: 0,
              rateErrorUncertaintyPpm: 0,
            },
          }
        : null,
      dsp: running
        ? {
            fractionOfRealTime: 0.1,
            msMax: 1,
            receiver: { active: false, reason: 'x', powerDbfs: Number.NaN, recentres: 0 },
            scene: {
              hardwareEnabled: this.scene.hardwareEnabled,
              transmitters: sim
                ? [
                    {
                      id: SIM,
                      rendering: this.rendering,
                      reason: 'outside the band',
                      frequencyHz: sim.frequencyHz,
                      levelDbfs: sim.levelDbfs,
                      audio: sim.audio ? { loaded: true, label: sim.audio.label, seconds: sim.audio.seconds, cut: sim.audio.label === 'long', reason: '' } : null,
                    },
                  ]
                : [],
            },
          }
        : null,
      scene: this.scene,
      framesPerSecond: 30,
      longTasks: 0,
      longestTaskMs: 0,
      recoveries: 0,
      audio: null,
      audioOn: false,
      latency: null,
      vfo: null,
      gains: this.gains,
      fullScaleFraction: null,
    };
  }
}

const TUNED_HZ = 98_300_000;

function setup(): { engine: FakeEngine; controls: ReturnType<typeof buildEngineControls>; q: (id: string) => HTMLElement } {
  const engine = new FakeEngine();
  const controls = buildEngineControls(engine as unknown as SdrEngine, {
    tunedHz: () => TUNED_HZ,
    view: () => ({ centerHz: TUNED_HZ, spanHz: 2e6 }),
    simulated: () => {},
    say: vi.fn(),
  });
  document.body.append(controls.el);
  const q = (id: string): HTMLElement => document.querySelector(`[data-testid="${id}"]`) as HTMLElement;

  return { engine, controls, q };
}

const sim = (e: FakeEngine): SceneTransmitter | undefined => e.scene.transmitters.find((t) => t.id === SIM);
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

describe('engine controls: on the air', () => {
  beforeEach(() => {
    decodeMock.mockReset();
  });
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('shows both switches with labels and aria-pressed from the first sync', () => {
    const { q } = setup();
    expect(q('ham-engine-scene-radio').textContent).toBe('Radio signal: on');
    expect(q('ham-engine-scene-radio').getAttribute('aria-pressed')).toBe('true');
    expect(q('ham-engine-scene-sim').textContent).toBe('Simulated station: off');
    expect(q('ham-engine-scene-sim').getAttribute('aria-pressed')).toBe('false');
    expect(q('ham-engine-scene').getAttribute('aria-label')).toBe('On the air');
  });

  it('keeps the accessible name of each switch equal to its visible state', () => {
    const { q } = setup();
    q('ham-engine-scene-radio').click();
    expect(q('ham-engine-scene-radio').textContent).toBe('Radio signal: off');
    expect(q('ham-engine-scene-radio').getAttribute('aria-label')).toBe('Radio signal: off');
    q('ham-engine-scene-sim').click();
    expect(q('ham-engine-scene-sim').getAttribute('aria-label')).toBe('Simulated station: on');
  });

  it('calls setScene once per click and leaves the other contributor alone', () => {
    const { engine, q } = setup();
    q('ham-engine-scene-radio').click();
    expect(engine.setSceneCalls).toHaveLength(1);
    expect(engine.scene.hardwareEnabled).toBe(false);
    expect(engine.scene.transmitters).toEqual([]);
    expect(q('ham-engine-scene-radio').getAttribute('aria-pressed')).toBe('false');

    q('ham-engine-scene-sim').click();
    expect(engine.setSceneCalls).toHaveLength(2);
    expect(engine.scene.hardwareEnabled).toBe(false);
    expect(sim(engine)?.enabled).toBe(true);
    expect(q('ham-engine-scene-sim').textContent).toBe('Simulated station: on');
    expect(q('ham-engine-scene-sim').getAttribute('aria-pressed')).toBe('true');

    q('ham-engine-scene-radio').click();
    expect(engine.setSceneCalls).toHaveLength(3);
    expect(engine.scene.hardwareEnabled).toBe(true);
    expect(sim(engine)?.enabled).toBe(true);

    q('ham-engine-scene-sim').click();
    expect(engine.setSceneCalls).toHaveLength(4);
    expect(sim(engine)?.enabled).toBe(false);
    expect(engine.scene.hardwareEnabled).toBe(true);
  });

  it('puts the first station 400 kHz above the tuned frequency on the 100 kHz raster', () => {
    const { engine, q } = setup();
    q('ham-engine-scene-sim').click();
    expect(sim(engine)?.frequencyHz).toBe(98_700_000);
    expect((q('ham-engine-scene-sim-freq') as HTMLInputElement).value).toBe('98.700');
    expect(q('ham-engine').dataset.sceneSimHz).toBe('98700000');
  });

  it('exposes the scene state as data attributes', () => {
    const { engine, q } = setup();
    const el = q('ham-engine');
    expect(el.dataset.sceneRadio).toBe('true');
    expect(el.dataset.sceneSim).toBe('off');
    expect(el.dataset.sceneAudio).toBe('');
    q('ham-engine-scene-sim').click();
    expect(el.dataset.sceneSim).toBe('waiting');
    engine.rendering = true;
    q('ham-engine-scene-radio').click();
    expect(el.dataset.sceneSim).toBe('rendering');
    expect(el.dataset.sceneRadio).toBe('false');
  });

  describe('frequency field', () => {
    it('applies a valid entry on change', () => {
      const { engine, q } = setup();
      const f = q('ham-engine-scene-sim-freq') as HTMLInputElement;
      f.value = '99.1';
      f.dispatchEvent(new Event('change'));
      expect(sim(engine)?.frequencyHz).toBe(99_100_000);
      expect(f.value).toBe('99.100');
    });

    it('applies a valid entry on Enter', () => {
      const { engine, q } = setup();
      const f = q('ham-engine-scene-sim-freq') as HTMLInputElement;
      f.value = '101.5';
      f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(sim(engine)?.frequencyHz).toBe(101_500_000);
      expect(engine.setSceneCalls).toHaveLength(1);
    });

    it('ignores other keys', () => {
      const { engine, q } = setup();
      const f = q('ham-engine-scene-sim-freq') as HTMLInputElement;
      f.value = '101.5';
      f.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
      expect(engine.setSceneCalls).toHaveLength(0);
    });

    it.each(['', 'abc', '0', '-5', 'Infinity', 'NaN'])('ignores the invalid entry %j', (text) => {
      const { engine, q } = setup();
      const f = q('ham-engine-scene-sim-freq') as HTMLInputElement;
      f.value = text;
      f.dispatchEvent(new Event('change'));
      f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(engine.setSceneCalls).toHaveLength(0);
      expect(engine.scene.transmitters).toEqual([]);
    });

    it('does not overwrite what is typed while the field has focus', () => {
      const { controls, q } = setup();
      q('ham-engine-scene-sim').click();
      const f = q('ham-engine-scene-sim-freq') as HTMLInputElement;
      f.focus();
      expect(document.activeElement).toBe(f);
      f.value = '97.';
      controls.sync();
      expect(f.value).toBe('97.');
      f.blur();
      controls.sync();
      expect(f.value).toBe('98.700');
    });

    it('keeps the station on and its audio when the frequency changes', () => {
      const { engine, q } = setup();
      q('ham-engine-scene-sim').click();
      engine.setSceneAudio(SIM, new Float32Array(48_000), 48_000, 'clip');
      const f = q('ham-engine-scene-sim-freq') as HTMLInputElement;
      f.value = '99.9';
      f.dispatchEvent(new Event('change'));
      expect(sim(engine)).toMatchObject({ enabled: true, frequencyHz: 99_900_000, audio: { label: 'clip' } });
    });
  });

  describe('load audio', () => {
    const pick = (q: (id: string) => HTMLElement, name = 'song.mp3'): void => {
      const input = q('ham-engine-scene-audio-file') as HTMLInputElement;
      Object.defineProperty(input, 'files', { value: [new File([new Uint8Array(4)], name)], configurable: true });
      input.dispatchEvent(new Event('change'));
    };

    it('opens the file picker from the button; the input is hidden and takes audio', () => {
      const { q } = setup();
      const input = q('ham-engine-scene-audio-file') as HTMLInputElement;
      const click = vi.spyOn(input, 'click');
      q('ham-engine-scene-audio-load').click();
      expect(click).toHaveBeenCalledOnce();
      expect(input.hidden).toBe(true);
      expect(input.accept).toBe('audio/*');
    });

    it('gives the engine the samples and shows the name and length in the On the air row', async () => {
      const { engine, q } = setup();
      engine.rendering = true;
      const samples = new Float32Array(48_000 * 3).fill(0.25);
      decodeMock.mockResolvedValue({ samples, audioRateHz: 48_000, label: 'song' });
      expect(q('ham-engine-scene-audio-clear').hidden).toBe(true);
      pick(q);
      expect(q('ham-engine-scene-audio-note').textContent).toBe('Reading audio...');
      await flush();
      expect(engine.audioCalls).toEqual([{ id: SIM, samples, rate: 48_000, label: 'song' }]);
      expect(q('ham-engine-scene-audio-note').textContent).toBe('');
      expect(q('ham-engine').dataset.sceneAudio).toBe('song');
      expect(q('ham-engine-scene-audio-clear').hidden).toBe(false);
      const text = q('ham-engine-detail').textContent ?? '';
      expect(text).toContain('On the air');
      expect(text).toContain('carrying "song", 3.0 s, repeating');
    });

    it('names the cut and the length of the whole file when the clip was cut to the cap', async () => {
      const { engine, q } = setup();
      engine.rendering = true;
      decodeMock.mockResolvedValue({ samples: new Float32Array(480_000), audioRateHz: 48_000, label: 'long', cut: true, durationS: 312 });
      pick(q);
      await flush();
      const text = q('ham-engine-detail').textContent ?? '';
      expect(text).toContain('carrying "long", first 10 s of 5 min 12 s, repeating (cut to fit)');
    });

    it('creates the station when a clip is loaded first, without switching it on', async () => {
      const { engine, q } = setup();
      decodeMock.mockResolvedValue({ samples: new Float32Array(480), audioRateHz: 48_000, label: 'x' });
      pick(q);
      await flush();
      expect(sim(engine)).toMatchObject({ id: SIM, enabled: false, audio: { label: 'x' } });
    });

    it('shows the reason when decoding fails and gives the engine nothing', async () => {
      const { engine, q } = setup();
      decodeMock.mockRejectedValue(new Error('The file could not be decoded as audio.'));
      pick(q);
      await flush();
      expect(q('ham-engine-scene-audio-note').textContent).toBe('The file could not be decoded as audio.');
      expect(engine.audioCalls).toHaveLength(0);
      expect(q('ham-engine-scene-audio-clear').hidden).toBe(true);
    });

    it('uses a generic message for a non-Error rejection', async () => {
      const { q } = setup();
      decodeMock.mockRejectedValue('boom');
      pick(q);
      await flush();
      expect(q('ham-engine-scene-audio-note').textContent).toBe('The audio could not be loaded.');
    });

    it('does nothing when the picker is cancelled', () => {
      const { q } = setup();
      const input = q('ham-engine-scene-audio-file') as HTMLInputElement;
      Object.defineProperty(input, 'files', { value: [], configurable: true });
      input.dispatchEvent(new Event('change'));
      expect(decodeMock).not.toHaveBeenCalled();
    });

    it('Back to tone removes the clip and hides itself', async () => {
      const { engine, q } = setup();
      engine.rendering = true;
      decodeMock.mockResolvedValue({ samples: new Float32Array(48_000), audioRateHz: 48_000, label: 'song' });
      pick(q);
      await flush();
      q('ham-engine-scene-audio-clear').click();
      expect(engine.audioCalls.at(-1)).toEqual({ id: SIM, samples: null, rate: 48_000, label: '' });
      expect(q('ham-engine').dataset.sceneAudio).toBe('');
      expect(q('ham-engine-scene-audio-clear').hidden).toBe(true);
      expect(q('ham-engine-detail').textContent).toContain('carrying a tone');
    });
  });

  it('hides the whole group while the engine is idle or in error, and shows it when running', () => {
    const { engine, controls, q } = setup();
    expect(q('ham-engine-scene').hidden).toBe(false);
    engine.state = 'idle';
    controls.sync();
    expect(q('ham-engine-scene').hidden).toBe(true);
    engine.state = 'error';
    controls.sync();
    expect(q('ham-engine-scene').hidden).toBe(true);
    engine.state = 'running';
    controls.sync();
    expect(q('ham-engine-scene').hidden).toBe(false);
  });

  it('says the radio is off in the On the air row', () => {
    const { q } = setup();
    expect(q('ham-engine-detail').textContent).toContain('radio signal');
    q('ham-engine-scene-radio').click();
    expect(q('ham-engine-detail').textContent).toContain('radio signal off (simulated noise in its place)');
  });
});
