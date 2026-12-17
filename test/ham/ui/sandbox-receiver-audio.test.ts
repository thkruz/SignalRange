import { afterEach, describe, expect, it } from 'vitest';
import { hamSdrSandboxData } from '../../../src/campaigns/ham-sdr/sandbox';
import { rms } from '../../../src/ham/audio/fm-quality';
import { FmReceiverCore, prepareFmModulation } from '../../../src/ham/audio/fm-receiver-core';
import { deriveStationReceiverParams } from '../../../src/ham/audio/station-receiver-audio';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import { syntheticSpeech } from '../audio/synthetic-speech';
import { harness } from '../manager/harness';

/**
 * The Campaign 3 sandbox wires receiver audio through settings.hamReceiverAudio (the same StationSdrAudioPort an experiment
 * session uses). These tests run the sandbox's own station and spec through the parameter derivation and the receiver DSP
 * the audio worklet runs, so a non-silent result here means the sandbox wiring produces sound, not only that a port exists.
 */
const FS = 48000;
const spec = hamSdrSandboxData.settings.hamReceiverAudio;
const mod = prepareFmModulation(syntheticSpeech(4), 24000, FS);

function render(h: ReturnType<typeof harness>, seconds: number): Float32Array {
  if (!spec) throw new Error('sandbox has no receiver audio');
  const p = deriveStationReceiverParams(h.m, spec.deviceId, spec.transmission, null).params;
  const core = new FmReceiverCore(mod, { ...p }, { seed: 7, outputGain: 0.5 });
  const out = new Float32Array(Math.round(seconds * FS));
  for (let i = 0; i < out.length; i += 128) core.process(out.subarray(i, i + 128));

  return out;
}

afterEach(() => {
  HamStationManager.destroy();
});

describe('sandbox receiver audio', () => {
  it('declares a recorded transmission that the sandbox station actually emits', () => {
    expect(spec).toBeDefined();
    expect(spec?.transmission.recording.url).toMatch(/\.mp3$/u);
    const h = harness(hamSdrSandboxData.settings.hamStation as never);
    h.advance(2);
    expect(h.m.liveReception(spec?.deviceId ?? '').some((r) => r.emitterId === spec?.transmission.emitterId)).toBe(true);
  });

  it('tuned to the station the output is speech, not silence', () => {
    const h = harness(hamSdrSandboxData.settings.hamStation as never);
    h.advance(2);
    expect(rms(render(h, 2), 9600)).toBeGreaterThan(0.001);
  });

  it('squelched off the station the gate is closed and the output is silent', () => {
    const h = harness(hamSdrSandboxData.settings.hamStation as never);
    h.actOk({ type: 'radio.set', deviceId: spec?.deviceId ?? '', patch: { vfoMHz: 146.0, squelch: 10 } });
    h.advance(2);
    const out = render(h, 2);
    expect(rms(out.subarray(out.length - 9600), 9600)).toBeLessThan(1e-4);
  });
});
