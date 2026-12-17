/**
 * @file engine-controls - The SDR program's controls for the wideband receiver engine
 * @description Phase 51 stage 1. Runs a HackRF at 8 MS/s through the worker engine and shows what it reports: the
 * spectrum on the program's display, and a continuity read-out that says what is known about lost samples and what
 * cannot be known. The engine also plays what is tuned, and reports its audio buffer, delay and stream breaks. Receive only.
 *
 * Test ids: ham-engine, ham-engine-start, ham-engine-test, ham-engine-stop, ham-engine-status, ham-engine-verdict,
 * ham-engine-detail. The root carries data-state, data-verdict, data-fps and data-long-tasks.
 */

import { type EngineDiagnostics, type SdrEngine, webUsbAvailable } from '@app/sdr/engine/engine-client';
import type { SceneTransmitter } from '@app/sdr/engine/protocol';
import type { SdrAudioPort } from '../ui/sdr/sdr-audio-port';
import { button, h } from '../ui/ui-kit';

/** The engine as SkyWatcher's sound source: the Start audio and Stop audio button drives the engine's own output. */
export class EngineAudioPort implements SdrAudioPort {
  constructor(private readonly engine_: SdrEngine) {}

  get running(): boolean {
    return this.engine_.audioRunning;
  }

  start(): Promise<boolean> {
    return this.engine_.startAudio();
  }

  setParams(): void {
    // The engine follows the program's tuning, mode, filter and volume through SdrEngine.follow
  }

  captionAt(): string | null {
    return null;
  }

  stop(): void {
    this.engine_.stopAudio();
  }

  repeatPassage(): void {
    // Live reception has no passage to repeat
  }

  dispose(): void {
    this.engine_.stopAudio();
  }
}

export interface EngineControls {
  el: HTMLElement;
  /** Refresh the read-out (call on every view update) */
  sync(): void;
}

const VERDICT_TEXT = {
  loss: 'Samples lost',
  inconsistent: 'Counters disagree',
  'no-loss-proven': 'No loss (proven)',
  'no-loss-detected': 'No loss seen',
} as const;

const mhz = (hz: number): string => `${(hz / 1e6).toFixed(3)} MHz`;

const BREAK_NAMES: Record<string, string> = {
  'hardware-overrun': 'radio overrun',
  'application-loss': 'dropped here',
  transport: 'USB fault',
  retune: 'retune',
  'rate-change': 'rate change',
  disconnect: 'disconnect',
  'source-stall': 'test source stall',
};

function breaksText(breaks: Record<string, number>): string {
  const parts = Object.entries(BREAK_NAMES)
    .filter(([cause]) => (breaks[cause] ?? 0) > 0)
    .map(([cause, name]) => `${breaks[cause]} ${name}`);

  return parts.length ? parts.join(', ') : 'none';
}

function receiverText(d: EngineDiagnostics): string {
  const rx = d.dsp?.receiver;
  if (!rx || !d.vfo) {
    return 'not tuned yet';
  }
  if (!rx.active) {
    return rx.reason || 'off';
  }
  const level = Number.isFinite(rx.powerDbfs) ? `, ${rx.powerDbfs.toFixed(0)} dBFS in the channel` : '';

  return `${mhz(d.vfo.frequencyHz)} ${(rx.mode ?? '').toUpperCase()}, ${(rx.bandwidthHz / 1000).toFixed(1)} kHz wide${level}`;
}

function audioText(d: EngineDiagnostics): string {
  const a = d.audio;
  if (!a) {
    return 'no sound card opened';
  }
  if (a.state !== 'playing') {
    return d.audioOn ? 'waiting for audio' : 'off';
  }
  const ppm = `${a.correctionPpm >= 0 ? '+' : ''}${a.correctionPpm.toFixed(0)} ppm`;

  return `${a.occupancyMeanMs.toFixed(0)} ms buffered (target ${a.targetMs.toFixed(0)}), rate trim ${ppm}, ${a.underruns} underruns, ${a.overruns} overruns`;
}

function statusText(d: EngineDiagnostics): string {
  switch (d.state) {
    case 'idle':
      return 'Wideband receiver is off. It shows 8 MHz of spectrum at once and plays what you tune.';
    case 'starting':
      return 'Starting the wideband receiver...';
    case 'stopping':
      return 'Stopping, and comparing what the radio sent with what arrived...';
    case 'lost':
      return `The radio stopped answering (${d.message || 'unplugged'}). Plug it back in: reception restarts by itself.`;
    case 'error':
      return d.message || 'The wideband receiver stopped.';
    default: {
      const firmware = d.info?.firmware ? `, firmware ${d.info.firmware}` : '';
      const rate = ((d.info?.sampleRateHz ?? 0) / 1e6).toFixed(0);

      return `${d.info?.label ?? 'Radio'}${firmware}. Receiving only, uncalibrated. Centre ${mhz(d.info?.centerFrequencyHz ?? 0)}, ${rate} MS/s. ${d.audioOn ? 'Audio from this receiver.' : 'Audio off.'}`;
    }
  }
}

const SIM_STATION_ID = 'sim-fm-1';
/** The simulated station: a 1 kHz tone at 30 kHz deviation, 40 dB below full scale. */
const SIM_STATION_LEVEL_DBFS = -40;
const SIM_STATION_DEVIATION_HZ = 30_000;
const SIM_STATION_TONE_HZ = 1000;

/** Who is contributing to the stream, in plain words. */
function sceneText(d: EngineDiagnostics): string {
  const st = d.dsp?.scene;
  if (!st) {
    return 'no figure yet';
  }
  const radio = st.hardwareEnabled ? 'radio signal' : 'radio signal off (simulated noise in its place)';
  const sims = st.transmitters.map((t) =>
    t.rendering ? `simulated station at ${(t.frequencyHz / 1e6).toFixed(3)} MHz, ${t.levelDbfs.toFixed(0)} dBFS` : `simulated station not on the air: ${t.reason}`
  );

  return [radio, ...sims].join('; ');
}

export function buildEngineControls(
  engine: SdrEngine,
  o: { tunedHz: () => number; view: () => { centerHz: number; spanHz: number }; say: (msg: string, kind: 'info' | 'warning') => void }
): EngineControls {
  const status = h('div', { class: 'ham-real-status small', id: 'ham-engine-status', 'data-testid': 'ham-engine-status', role: 'status' });
  const verdict = h('div', { class: 'ham-engine-verdict', id: 'ham-engine-verdict', 'data-testid': 'ham-engine-verdict' });
  const detail = h('dl', { class: 'ham-engine-detail', id: 'ham-engine-detail', 'data-testid': 'ham-engine-detail' });
  const start = button(
    'ham-engine-start',
    'Wideband receiver, 8 MS/s (USB)',
    () => void engine.start('hackrf', { centerFrequencyHz: Math.round(o.tunedHz()) }, o.view()),
    'ham-sdr-tool'
  );
  const test = button('ham-engine-test', 'Wideband test signal', () => void engine.start('test-signal', { centerFrequencyHz: Math.round(o.tunedHz()) }, o.view()), 'ham-sdr-tool');
  const stop = button('ham-engine-stop', 'Stop wideband receiver', () => engine.stop(), 'ham-sdr-tool');
  // What is on the air: the radio's own signal and one simulated station, each switched alone while the receiver runs
  const simFor = (): SceneTransmitter | undefined => engine.scene.transmitters.find((t) => t.id === SIM_STATION_ID);
  const setSim = (change: Partial<SceneTransmitter>): void => {
    const have = simFor() ?? {
      id: SIM_STATION_ID,
      enabled: false,
      // First use: 400 kHz above the tuned frequency, on the 100 kHz raster, so it is in view and off the tuned station
      frequencyHz: Math.round((o.tunedHz() + 400_000) / 100_000) * 100_000,
      levelDbfs: SIM_STATION_LEVEL_DBFS,
      deviationHz: SIM_STATION_DEVIATION_HZ,
      toneHz: SIM_STATION_TONE_HZ,
    };
    engine.setScene({ hardwareEnabled: engine.scene.hardwareEnabled, transmitters: [{ ...have, ...change }] });
    sync();
  };
  const radioSwitch = button(
    'ham-engine-scene-radio',
    'Radio signal: on',
    () => {
      engine.setScene({ hardwareEnabled: !engine.scene.hardwareEnabled, transmitters: engine.scene.transmitters });
      sync();
    },
    'ham-sdr-tool'
  );
  const simSwitch = button('ham-engine-scene-sim', 'Simulated station: off', () => setSim({ enabled: !(simFor()?.enabled ?? false) }), 'ham-sdr-tool');
  const simFreq = h('input', {
    class: 'ham-engine-sim-freq',
    id: 'ham-engine-scene-sim-freq',
    'data-testid': 'ham-engine-scene-sim-freq',
    type: 'text',
    inputmode: 'decimal',
    'aria-label': 'Simulated station frequency, MHz',
    placeholder: 'MHz',
    size: '8',
  }) as HTMLInputElement;
  const applySimFreq = (): void => {
    const mhz = Number(simFreq.value);
    if (Number.isFinite(mhz) && mhz > 0) {
      setSim({ frequencyHz: Math.round(mhz * 1e6) });
    }
  };
  simFreq.addEventListener('change', applySimFreq);
  simFreq.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      applySimFreq();
    }
  });
  const scene = h(
    'div',
    { class: 'ham-real-buttons ham-engine-scene', id: 'ham-engine-scene', 'data-testid': 'ham-engine-scene', role: 'group', 'aria-label': 'On the air' },
    radioSwitch,
    simSwitch,
    simFreq
  );
  const el = h(
    'div',
    { class: 'ham-real-radio ham-engine', id: 'ham-engine', 'data-testid': 'ham-engine' },
    status,
    h('div', { class: 'ham-real-buttons' }, start, test, stop),
    scene,
    verdict,
    detail
  );
  let lastDetail = '';
  let lastSaid = '';
  const row = (name: string, value: string): string => `${name}\u0001${value}`;
  const sync = (): void => {
    const d = engine.diagnostics();
    const idle = d.state === 'idle' || d.state === 'error';
    start.hidden = !idle || !webUsbAvailable();
    test.hidden = !idle;
    stop.hidden = idle;
    scene.hidden = idle;
    const sim = simFor();
    const simStatus = d.dsp?.scene.transmitters.find((t) => t.id === SIM_STATION_ID);
    const radioLabel = `Radio signal: ${d.scene.hardwareEnabled ? 'on' : 'off'}`;
    if (radioSwitch.textContent !== radioLabel) {
      radioSwitch.textContent = radioLabel;
    }
    if (radioSwitch.getAttribute('aria-pressed') !== String(d.scene.hardwareEnabled)) {
      radioSwitch.setAttribute('aria-pressed', String(d.scene.hardwareEnabled));
    }
    const simLabel = `Simulated station: ${sim?.enabled ? 'on' : 'off'}`;
    if (simSwitch.textContent !== simLabel) {
      simSwitch.textContent = simLabel;
    }
    if (simSwitch.getAttribute('aria-pressed') !== String(Boolean(sim?.enabled))) {
      simSwitch.setAttribute('aria-pressed', String(Boolean(sim?.enabled)));
    }
    if (sim && document.activeElement !== simFreq) {
      const shown = (sim.frequencyHz / 1e6).toFixed(3);
      if (simFreq.value !== shown) {
        simFreq.value = shown;
      }
    }
    el.dataset.sceneRadio = String(d.dsp?.scene.hardwareEnabled ?? d.scene.hardwareEnabled);
    el.dataset.sceneSim = simStatus?.rendering ? 'rendering' : sim?.enabled ? 'waiting' : 'off';
    el.dataset.sceneSimHz = sim ? String(sim.frequencyHz) : '';
    el.dataset.state = d.state;
    el.dataset.verdict = d.continuity?.verdict ?? '';
    el.dataset.fps = String(d.framesPerSecond);
    el.dataset.longTasks = String(d.longTasks);
    el.dataset.recoveries = String(d.recoveries);
    if (d.state === 'error' && d.message && d.message !== lastSaid) {
      lastSaid = d.message;
      o.say(d.message, 'warning');
    }
    const text = statusText(d);
    if (status.textContent !== text) {
      status.textContent = text;
    }
    const c = d.continuity;
    verdict.hidden = !c;
    detail.hidden = !c;
    if (!c) {
      return;
    }
    const v = `${VERDICT_TEXT[c.verdict]}. ${c.headline}`;
    if (verdict.textContent !== v) {
      verdict.textContent = v;
      verdict.dataset.verdict = c.verdict;
    }
    const r = c.report;
    const unknown = 'cannot be read';
    const seconds = Number(r.elapsedNs) / 1e9;
    const whenNull = d.state === 'running' ? 'known when stopped' : unknown;
    const sentMinusReceived = r.deviceSentMinusHostBytes === null ? whenNull : `${r.deviceSentMinusHostBytes} bytes`;
    const rows = [
      row('Samples received', `${(Number(r.samplesDelivered) / 1e6).toFixed(1)} million in ${seconds.toFixed(0)} s`),
      row('Radio overruns', r.deviceOverrunEvents === null ? unknown : `${r.deviceOverrunEvents}${r.deviceOverrunEvents ? ` (longest ${r.deviceLongestOverrunBytes} bytes)` : ''}`),
      row('Radio sent minus received', sentMinusReceived),
      row('USB transfers failed or short', `${r.transportFailures + r.transportShortTransfers}`),
      row('Refused, processing behind', `${r.ringDroppedFrames} blocks (${r.applicationLostSamples} samples)`),
      row('Before the radio (antenna to converter)', 'cannot be observed'),
      row(
        'Sample rate against this clock',
        seconds > 5 ? `${r.rateErrorPpm >= 0 ? '+' : ''}${r.rateErrorPpm.toFixed(0)} ppm, give or take ${r.rateErrorUncertaintyPpm.toFixed(0)}` : 'measuring'
      ),
      row(
        'Processing load',
        d.dsp ? `${(d.dsp.fractionOfRealTime * 100).toFixed(0)}% of real time, worst block ${d.dsp.msMax.toFixed(1)} ms, ${c.lateBlocks} late` : 'no figure yet'
      ),
      row('Display', `${d.framesPerSecond} frames/s, ${d.longTasks} long tasks${d.longTasks ? ` (longest ${d.longestTaskMs.toFixed(0)} ms)` : ''}`),
      row('Stream breaks', `${breaksText(c.breaks)}${d.recoveries ? `; recovered ${d.recoveries} time${d.recoveries === 1 ? '' : 's'}` : ''}`),
      row('Loss by this software', c.applicationLoss ? 'YES: samples were dropped here' : 'none'),
      row('On the air', sceneText(d)),
      row('Receiver', receiverText(d)),
      row('Audio', audioText(d)),
      row('Audio delay', d.latency ? `${d.latency.antennaToSpeakerMs.toFixed(0)} ms antenna to speaker (${d.latency.hostMs.toFixed(0)} ms inside this computer)` : 'no figure yet'),
    ];
    const a = d.audio;
    el.dataset.audioState = a?.state ?? 'none';
    el.dataset.audioUnderruns = String(a?.underruns ?? 0);
    el.dataset.audioOverruns = String(a?.overruns ?? 0);
    el.dataset.audioOccupancyMs = a ? a.occupancyMeanMs.toFixed(1) : '';
    el.dataset.audioFrames = String(a?.framesPlayed ?? 0);
    el.dataset.audioSilentFrames = String(a?.framesSilent ?? 0);
    el.dataset.audioOccMinMs = a ? a.occupancyMinMs.toFixed(1) : '';
    el.dataset.audioOccMaxMs = a ? a.occupancyMaxMs.toFixed(1) : '';
    el.dataset.audioPpm = a ? a.correctionPpm.toFixed(1) : '';
    el.dataset.audioSourceGapMs = a ? a.sourceGapMaxMs.toFixed(1) : '';
    el.dataset.audioArrivalGapMs = a ? a.arrivalGapMaxMs.toFixed(1) : '';
    el.dataset.audioDropped = String(a?.droppedSamples ?? 0);
    el.dataset.hostLatencyMs = d.latency ? d.latency.hostMs.toFixed(1) : '';
    el.dataset.channelDbfs = d.dsp && Number.isFinite(d.dsp.receiver.powerDbfs) ? d.dsp.receiver.powerDbfs.toFixed(1) : '';
    el.dataset.cost = d.dsp
      ? JSON.stringify({
          blockMs: d.dsp.blockSignalMs,
          total: d.dsp.total,
          compose: d.dsp.compose,
          spectrum: d.dsp.spectrum,
          channel: d.dsp.channel,
          demod: d.dsp.demod,
          late: d.dsp.lateBlocks,
        })
      : '';
    el.dataset.breaks = JSON.stringify(c.breaks);
    el.dataset.latencyMs = d.latency ? d.latency.antennaToSpeakerMs.toFixed(1) : '';
    el.dataset.applicationLoss = String(c.applicationLoss);
    el.dataset.hardwareOverruns = String(c.breaks['hardware-overrun']);
    el.dataset.retunes = String(c.breaks.retune);
    el.dataset.channel = d.dsp?.receiver.active ? `${d.dsp.receiver.mode}` : '';
    el.dataset.recentres = String(d.dsp?.receiver.recentres ?? 0);
    const key = rows.join('\u0002');
    if (key !== lastDetail) {
      lastDetail = key;
      detail.replaceChildren(
        ...rows.flatMap((x) => {
          const [name, value] = x.split('\u0001');

          return [h('dt', { text: name }), h('dd', { text: value })];
        })
      );
    }
  };
  sync();

  return { el, sync };
}
