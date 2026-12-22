/**
 * AGC baseline trace: drives the real fixed receive chain (one UPDATE per step) through a scripted, seeded
 * scenario, with carriers and pre-AGC noise injected at the AGC boundary. The run is deterministic.
 * `AGC_TRACE_OUT=<file> npx vitest run agc-trace` also writes it as JSON for a consumer to replay.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Milliseconds } from 'ootk';
import { vi } from 'vitest';
import { AGCModuleCore } from '../../../../src/equipment/rf-front-end/agc-module/agc-module-core';
import { createRFFrontEnd } from '../../../../src/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';
import { SignalOrigin } from '../../../../src/signal-origin';
import { Rng } from '../../../../src/simulation/rng';
import { FIXED_STEP_MS, SimClock, STEPS_PER_SECOND } from '../../../../src/simulation/sim-clock';
import type { IfSignal } from '../../../../src/types';

const SEED = 1234;
/** Every step is sampled for this long after an event, every 6th step otherwise */
const DENSE_STEPS = Math.round(200 / FIXED_STEP_MS);
const SPARSE_EVERY = 6;

interface Inputs {
  carriersDbm: number[];
  noiseMw: number;
  powered: boolean;
  repositioning: boolean;
  bypass: boolean;
}

const BASE: Inputs = { carriersDbm: [-45], noiseMw: 1e-7, powered: true, repositioning: false, bypass: false };

/** [event, duration in seconds, inputs that differ from BASE] */
const SCRIPT: [string, number, Partial<Inputs>][] = [
  ['normal-levelling', 4, {}],
  ['interference-plus-40-db', 2, { carriersDbm: [-45, -5] }],
  ['interference-removed', 4, {}],
  ['fade-starts-hang', 4, { carriersDbm: [-55] }],
  ['fade-recovers', 2, {}],
  ['weak-input-max-gain-rail', 5, { carriersDbm: [-68], noiseMw: 1e-8 }],
  ['strong-input-min-gain-rail', 3, { carriersDbm: [5] }],
  ['nominal-after-rails', 4, {}],
  ['bypass-on', 2, { bypass: true }],
  ['bypass-off', 3, {}],
  ['noise-only', 4, { carriersDbm: [], noiseMw: 1e-6 }],
  ['carrier-returns', 3, {}],
  ['lnb-power-off', 3, { carriersDbm: [], noiseMw: 0, powered: false }],
  ['lnb-power-on', 3, {}],
  ['repositioning-weak', 4, { carriersDbm: [-68], noiseMw: 1e-8, repositioning: true }],
  ['repositioning-ends-weak', 2, { carriersDbm: [-68], noiseMw: 1e-8 }],
];

function runScenario() {
  SimClock.reset();
  Rng.setSeed(SEED);
  EventBus.getInstance().clear(Events.UPDATE);
  document.body.innerHTML = '<div id="test-root"></div>';

  const fe = createRFFrontEnd('test-root');
  const agc = fe.agcModule;
  let inputs = BASE;
  let carriers: IfSignal[] = [];
  vi.spyOn(agc, 'inputSignals', 'get').mockImplementation(() => carriers);
  // As the real chain does, an unpowered LNB or filter contributes no noise
  vi.spyOn(agc as unknown as { noiseInputMw_(): number }, 'noiseInputMw_').mockImplementation(() => (agc.isInputPowered ? inputs.noiseMw : 0));

  const jitter = Rng.stream('agc-trace');
  const initialState = { ...agc.state };
  const events: { name: string; step: number }[] = [];
  const schedule: unknown[][] = [];
  const samples: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  let step = 0;

  for (const [name, seconds, override] of SCRIPT) {
    inputs = { ...BASE, ...override };
    events.push({ name, step });
    for (let offset = 0; offset < seconds * STEPS_PER_SECOND; offset++, step++) {
      // ±0.1 dB of seeded ripple, well inside the 1 dB hang threshold
      const carriersDbm = inputs.carriersDbm.map((dbm) => Math.round((dbm + jitter.uniform(-0.1, 0.1)) * 1000) / 1000);
      carriers = carriersDbm.map(
        (power, i) => ({ signalId: `c${i}`, frequency: 1500e6, bandwidth: 1e6, power, polarization: 'V', origin: SignalOrigin.NOTCH_FILTER, gainInPath: 0 }) as unknown as IfSignal
      );
      fe.lnbModule.state.isPowered = inputs.powered;
      agc.state.isBypassed = inputs.bypass;
      schedule.push([carriersDbm, inputs.noiseMw, inputs.powered, inputs.repositioning, inputs.bypass]);

      const before = { ...agc.state };
      SimClock.step();
      EventBus.getInstance().emit(Events.UPDATE, FIXED_STEP_MS as Milliseconds);

      fe.antenna = { isRepositioning: inputs.repositioning } as never;
      const status = agc.getStatus();
      const alarms = agc.getAlarms();
      fe.antenna = null;

      for (const alarm of alarms) {
        seen.add(`${name}: ${alarm.replace(/ \(.*| - .*/u, '')}`);
      }
      seen.add(`${name}: ${status}`);

      if (offset < DENSE_STEPS || offset % SPARSE_EVERY === 0) {
        samples.push({
          step,
          event: name,
          runMs: SimClock.runMs(),
          carriersDbm,
          noiseMw: inputs.noiseMw,
          powered: agc.isInputPowered,
          repositioning: inputs.repositioning,
          bypass: inputs.bypass,
          before,
          after: { ...agc.state },
          outputCarriersDbm: agc.outputSignals.map((s) => s.power),
          isNoiseOnly: agc.isNoiseOnly,
          status,
          alarms,
        });
      }
    }
  }
  vi.restoreAllMocks();

  return { seen, data: { initialState, events, schedule, samples } };
}

describe('AGC baseline trace', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    EventBus.getInstance().clear(Events.UPDATE);
    document.body.innerHTML = '';
  });

  it('is deterministic and reaches every scripted condition', () => {
    const { seen, data } = runScenario();

    expect(JSON.stringify(runScenario().data)).toBe(JSON.stringify(data));
    expect([...seen]).toEqual(
      expect.arrayContaining([
        'weak-input-max-gain-rail: at-max',
        'weak-input-max-gain-rail: AGC at max gain',
        'strong-input-min-gain-rail: at-min',
        'strong-input-min-gain-rail: AGC at min gain',
        'bypass-on: bypassed',
        'noise-only: AGC on noise only',
        'lnb-power-off: no-input',
        'repositioning-ends-weak: AGC at max gain',
      ])
    );
    expect(seen).not.toContain('repositioning-weak: AGC at max gain');

    // The fade holds the gain for HANG_MS before the release starts
    const fadeStart = data.events.find((e) => e.name === 'fade-starts-hang')?.step as number;
    const gainAt = (offsetMs: number) =>
      (data.samples.find((s) => (s.step as number) >= fadeStart + offsetMs / FIXED_STEP_MS) as { after: { currentGain: number } }).after.currentGain;
    expect(gainAt(AGCModuleCore.HANG_MS - 200)).toBeCloseTo(gainAt(0), 5);
    expect(gainAt(AGCModuleCore.HANG_MS + 1000)).toBeGreaterThan(gainAt(0) + 8);

    const out = process.env.AGC_TRACE_OUT;
    if (out) {
      const sha = (dir: string) => execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
      const meta = {
        signalRangeSha: sha('.'),
        rftkSha: sha('lib/rftk'),
        seed: SEED,
        stepMs: FIXED_STEP_MS,
        stepsPerSecond: STEPS_PER_SECOND,
        sampling: `every step for ${DENSE_STEPS} steps after each event, every ${SPARSE_EVERY}th step otherwise`,
        replay:
          'Start from initialState with no hang, not levelled and no noise-only spell. For step i apply schedule[i] (carriers, noise, LNB power, repositioning, bypass), advance run time to (i + 1) * stepMs, then update once.',
        scheduleColumns: ['carriersDbm', 'noiseMw', 'powered', 'repositioning', 'bypass'],
        hangMs: AGCModuleCore.HANG_MS,
        hangThresholdDb: AGCModuleCore.HANG_THRESHOLD_DB,
        noiseOnlyHoldMs: AGCModuleCore.NOISE_ONLY_HOLD_MS,
      };
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, JSON.stringify({ meta, ...data }));
    }
  });
});
