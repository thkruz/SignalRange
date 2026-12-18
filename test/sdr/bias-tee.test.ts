/**
 * @file bias-tee - The RTL-SDR antenna-power (bias tee) status: carried to the app, mapped to plain words, never switched on
 * Fakes and the simulated radio only: no USB device is opened.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildEngineControls } from '@app/ham/hardware/engine-controls';
import {
  BIAS_TEE_STILL_ON_TEXT,
  BIAS_TEE_SWITCHED_OFF_NOTE,
  BIAS_TEE_UNVERIFIED_TEXT,
  biasTeeNote,
  biasTeeRefusalOf,
  biasTeeStatusOf,
  plainStartError,
} from '@app/sdr/engine/bias-tee';
import { type EngineDeps, SdrEngine } from '@app/sdr/engine/engine-client';
import type { DspEvent, IoEvent } from '@app/sdr/engine/protocol';
import { BULLETIN_PERIOD_S, SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import { buildProgrammeTracks } from '@app/sdr/engine/sim/sim-programme';
import { SimulatedRtlsdrSource } from '@app/sdr/engine/sim/simulated-rtlsdr';
import { afterEach, describe, expect, it } from 'vitest';

const STILL_ON_RAW = 'bias tee still reads on after the off write; unplug the radio and plug it in again to clear it [bias tee: observed on, off-write still-on]';
const UNREAD_RAW =
  'the bias tee state could not be read, so it cannot be shown to be off; unplug the radio and plug it in again to clear it, then retry [bias tee: observed unknown, off-write unverified]';
const READBACK_RAW =
  'the bias tee off write could not be read back, so it is not verified; unplug the radio and plug it in again to clear it, then retry [bias tee: observed on, off-write unverified]';

class FakeWorker {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  postMessage(): void {}
  terminate(): void {}
  emit(data: IoEvent | DspEvent): void {
    this.onmessage?.({ data } as MessageEvent);
  }
}

function rig() {
  const ioW = new FakeWorker();
  const dspW = new FakeWorker();
  const deps: EngineDeps = {
    createIoWorker: () => ioW,
    createDspWorker: () => dspW,
    wasmBaseUrl: 'http://x/sdr/',
    requestHackrf: async () => true,
    requestRadio: async () => ({ kind: 'rtlsdr', serialNumber: '001', productName: 'RTL-SDR', label: 'RTL-SDR' }),
    now: () => 0,
  };
  const engine = new SdrEngine(deps);
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
  };
  const start = async (): Promise<void> => {
    const p = engine.startRadio({ centerFrequencyHz: 100e6 });
    await settle();
    dspW.emit({ type: 'ready', variant: 'wasm-simd' });
    await p;
    await settle();
  };

  return { engine, ioW, start };
}

const info = (over = {}) => ({ label: 'RTL-SDR', sampleRateHz: 2e6, centerFrequencyHz: 100e6, ...over });

describe('bias tee status reaches the app', () => {
  it('keeps the driver status the worker sends on start', async () => {
    const { engine, ioW, start } = rig();
    await start();
    ioW.emit({ type: 'started', info: info({ biasTeeObserved: 'on', biasTeeForcedOff: 'verified' }) });
    const d = engine.diagnostics();
    expect(d.state).toBe('running');
    expect(d.info?.biasTeeObserved).toBe('on');
    expect(d.info?.biasTeeForcedOff).toBe('verified');
  });

  it('keeps the raw driver error for the diagnostics when a start is refused', async () => {
    const { engine, ioW, start } = rig();
    await start();
    ioW.emit({ type: 'failed', message: STILL_ON_RAW, deviceGone: false, continuity: null });
    const d = engine.diagnostics();
    expect(d.state).toBe('error');
    expect(d.message).toBe(STILL_ON_RAW);
  });

  it('reads the status from a driver info.hardware, and from nothing else', () => {
    expect(biasTeeStatusOf({ biasTeeObserved: 'on', biasTeeForcedOff: 'verified' })).toEqual({ biasTeeObserved: 'on', biasTeeForcedOff: 'verified' });
    expect(biasTeeStatusOf({ tuner: 'r820t' })).toBeNull();
    expect(biasTeeStatusOf(undefined)).toBeNull();
    // A value this program does not know is never shown as verified
    expect(biasTeeStatusOf({ biasTeeObserved: 'maybe', biasTeeForcedOff: 'fine' })).toEqual({ biasTeeObserved: 'unknown', biasTeeForcedOff: 'unverified' });
  });

  it('is reported by the simulated V3 as off, with nothing to switch', () => {
    const rate = 48_000;
    const samples = new Float32Array(rate * 3).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / rate));
    const tracks = buildProgrammeTracks({ samples, audioRateHz: rate }, BULLETIN_PERIOD_S);
    const src = new SimulatedRtlsdrSource({ centerFrequencyHz: 98.3e6, sampleRateHz: 2e6, tunerGainDb: 19.7, transferBytes: 262_144, seed: 1, scene: SANDBOX_SCENE, tracks });
    expect(biasTeeStatusOf(src.info.hardware)).toEqual({ biasTeeObserved: 'off', biasTeeForcedOff: 'not-needed' });
    expect(biasTeeNote(biasTeeStatusOf(src.info.hardware))).toBeNull();
    // Building the tracks now also builds the stations' processed programmes (a few seconds)
  }, 30_000);
});

describe('refused starts, in plain words', () => {
  it('maps a bias tee that will not switch off', () => {
    expect(biasTeeRefusalOf(STILL_ON_RAW)).toBe('still-on');
    expect(plainStartError(STILL_ON_RAW)).toBe(BIAS_TEE_STILL_ON_TEXT);
    expect(BIAS_TEE_STILL_ON_TEXT).toBe(
      "The radio's antenna power (bias tee) is on and would not switch off. Unplug the radio, wait a few seconds, plug it back in, and try again."
    );
  });

  it('maps a register that cannot be read or a switch-off that cannot be confirmed', () => {
    for (const raw of [UNREAD_RAW, READBACK_RAW]) {
      expect(biasTeeRefusalOf(raw)).toBe('unverified');
      expect(plainStartError(raw)).toBe(BIAS_TEE_UNVERIFIED_TEXT);
    }
    expect(BIAS_TEE_UNVERIFIED_TEXT).toBe("Could not confirm the radio's antenna power (bias tee) is off. Unplug the radio, plug it back in, and try again.");
  });

  it('uses no register names in the player text', () => {
    for (const t of [BIAS_TEE_STILL_ON_TEXT, BIAS_TEE_UNVERIFIED_TEXT, BIAS_TEE_SWITCHED_OFF_NOTE]) {
      expect(t).not.toMatch(/GPO|GPIO|register|0x/iu);
    }
  });

  it('leaves an unrelated start error unchanged', () => {
    for (const m of [
      'No RTL-SDR is available to this page. Connect it and allow it in the browser.',
      'unsupported tuner [bias tee: observed off, off-write not-needed]',
      'The radio stopped.',
    ]) {
      expect(biasTeeRefusalOf(m)).toBeNull();
      expect(plainStartError(m)).toBe(m);
    }
  });

  it('notes only a bias tee the driver switched off and verified', () => {
    expect(biasTeeNote({ biasTeeObserved: 'on', biasTeeForcedOff: 'verified' })).toBe('Antenna power (bias tee) was on and has been switched off.');
    for (const forced of ['not-checked', 'not-needed', 'unverified', 'still-on'] as const) {
      expect(biasTeeNote({ biasTeeObserved: 'off', biasTeeForcedOff: forced })).toBeNull();
    }
    expect(biasTeeNote(null)).toBeNull();
  });
});

describe('the wideband panel shows it', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  function panel(diag: Record<string, unknown>) {
    const said: string[] = [];
    const engine = {
      state: diag.state,
      source: 'rtlsdr',
      radioKind: 'rtlsdr',
      config: { tunerGainDb: 'auto' },
      gains: { lnaDb: 16, vgaDb: 16 },
      fullScaleFraction: null,
      scene: { hardwareEnabled: true, transmitters: [] },
      start: () => {},
      stop: () => {},
      diagnostics: () => ({
        continuity: null,
        dsp: null,
        scene: { hardwareEnabled: true, transmitters: [] },
        framesPerSecond: 0,
        longTasks: 0,
        longestTaskMs: 0,
        recoveries: 0,
        audio: null,
        audioOn: false,
        latency: null,
        vfo: null,
        gains: { lnaDb: 16, vgaDb: 16 },
        fullScaleFraction: null,
        ...diag,
      }),
    };
    const controls = buildEngineControls(engine as never, {
      tunedHz: () => 98.3e6,
      view: () => ({ centerHz: 98.3e6, spanHz: 2e6 }),
      say: (m) => void said.push(m),
    });
    document.body.append(controls.el);
    controls.sync();
    const status = document.querySelector<HTMLElement>('[data-testid="ham-engine-status"]') as HTMLElement;

    return { status, said };
  }

  it.each([
    [STILL_ON_RAW, BIAS_TEE_STILL_ON_TEXT],
    [UNREAD_RAW, BIAS_TEE_UNVERIFIED_TEXT],
  ])('shows a refusal in plain words and keeps the raw error on the element', (raw, plain) => {
    const { status, said } = panel({ state: 'error', message: raw, info: null });
    expect(status.textContent).toBe(plain);
    expect(said).toEqual([plain]);
    expect(status.dataset.rawMessage).toBe(raw);
  });

  it('shows an unrelated start error as it was', () => {
    const { status, said } = panel({ state: 'error', message: 'No RTL-SDR is available to this page.', info: null });
    expect(status.textContent).toBe('No RTL-SDR is available to this page.');
    expect(said).toEqual(['No RTL-SDR is available to this page.']);
  });

  it('adds the one-line note after a verified switch-off, and not for the simulated V3', () => {
    const on = panel({ state: 'running', message: '', info: info({ biasTeeObserved: 'on', biasTeeForcedOff: 'verified' }) });
    expect(on.status.textContent).toContain(BIAS_TEE_SWITCHED_OFF_NOTE);
    document.body.replaceChildren();
    const sim = panel({ state: 'running', message: '', info: info({ biasTeeObserved: 'off', biasTeeForcedOff: 'not-needed' }) });
    expect(sim.status.textContent).not.toContain('bias tee');
  });
});

describe('nothing in the app can turn a bias tee on', () => {
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      if (n === 'node_modules' || n === 'private') {
        return [];
      }
      if (statSync(p).isDirectory()) {
        return sources(p);
      }

      return /\.(?:ts|tsx|mts|js|mjs)$/u.test(n) ? [p] : [];
    });
  }
  const files = sources(resolve(__dirname, '../../src'));

  it('never calls setGpio or rtl_biast', () => {
    expect(files.length).toBeGreaterThan(100);
    const hits = files.filter((f) => /setGpio|rtl_biast/u.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });

  it('references no bias tee enable', () => {
    const enable = /\b(?:enable|turn[_ -]?on|switch[_ -]?on)[_ -]?bias[_ -]?t|bias[_ -]?tee[_ -]?enable|\bbiasTee\s*[:=]\s*true/iu;
    const hits = files.filter((f) => enable.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
