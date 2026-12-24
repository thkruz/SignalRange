/**
 * @file engine-controls - The SDR program's controls for the wideband receiver engine
 * @description Phase 51 stage 1. Runs a HackRF at 8 MS/s through the worker engine and shows what it reports: the
 * spectrum on the program's display, and a continuity read-out that says what is known about lost samples and what
 * cannot be known. The engine also plays what is tuned, and reports its audio buffer, delay and stream breaks. Receive only.
 *
 * Test ids: ham-engine, ham-engine-start, ham-engine-sim, ham-engine-test, ham-engine-stop, ham-engine-status, ham-engine-verdict,
 * ham-engine-detail. The root carries data-state, data-verdict, data-fps (spectra drawn in the last second), data-spectra-per-s
 * (spectra delivered by the engine in the last second) and data-long-tasks.
 */

import { OVERLOAD_THRESHOLD } from '@app/ham/engine-reading';
import { decodeAudioFile } from '@app/sdr/engine/audio-decode';
import { biasTeeNote, plainStartError } from '@app/sdr/engine/bias-tee';
import { type EngineDiagnostics, type SdrEngine, webUsbAvailable } from '@app/sdr/engine/engine-client';
import { LNA_GAIN, VGA_GAIN } from '@app/sdr/engine/gains';
import { SCENE_AUDIO_RATE_HZ, type SceneTransmitter } from '@app/sdr/engine/protocol';
import { RTL_GAIN_STEPS_DB } from '@app/sdr/engine/radio-kinds';
import type { SdrAudioPort } from '../ui/sdr/sdr-audio-port';
import { button, h } from '../ui/ui-kit';

/** The engine as SignalBench's sound source: the Start audio and Stop audio button drives the engine's own output. */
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

export { OVERLOAD_THRESHOLD };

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
      return 'Wideband receiver is off. It shows a wide span of spectrum at once and plays what you tune.';
    case 'starting':
      return 'Starting the wideband receiver...';
    case 'stopping':
      return 'Stopping, and comparing what the radio sent with what arrived...';
    case 'lost':
      return `The radio stopped answering (${d.message || 'unplugged'}). Plug it back in: reception restarts by itself.`;
    case 'error':
      return plainStartError(d.message) || 'The wideband receiver stopped.';
    default: {
      const firmware = d.info?.firmware ? `, firmware ${d.info.firmware}` : '';
      // 8 MS/s for the HackRF, 2 MS/s for an RTL-SDR
      const rate = String(Number(((d.info?.sampleRateHz ?? 0) / 1e6).toFixed(3)));

      const note = biasTeeNote(d.info ? { biasTeeObserved: d.info.biasTeeObserved ?? 'unknown', biasTeeForcedOff: d.info.biasTeeForcedOff ?? 'not-checked' } : null);

      return `${d.info?.label ?? 'Radio'}${firmware}. Receiving only, uncalibrated. Centre ${mhz(d.info?.centerFrequencyHz ?? 0)}, ${rate} MS/s. ${d.audioOn ? 'Audio from this receiver.' : 'Audio off.'}${note ? ` ${note}` : ''}`;
    }
  }
}

const SIM_STATION_ID = 'sim-fm-1';
/**
 * The simulated station: a 1 kHz tone at 30 kHz deviation. With an RTL-SDR it is a signal at the antenna port
 * (SIM_STATION_LEVEL_DBM) whose stream level follows the tuner gain; elsewhere (HackRF) it sits 40 dB below full scale.
 */
const SIM_STATION_LEVEL_DBFS = -40;
/** About 30 dB below full scale at label 19.7 with rftk's measured mapping (hybrid-level.ts: P + 42.9 dBFS near 100 MHz). Was -90 dBm under the old assumed anchor, which gave the same 29 dB. */
const SIM_STATION_LEVEL_DBM = -73;
const SIM_STATION_DEVIATION_HZ = 30_000;
const SIM_STATION_TONE_HZ = 1000;

/** What a simulated station carries: its clip, or the tone, with a reason when a clip was refused or cut. */
/** 312 s as "5 min 12 s"; under a minute as "45 s" */
export function formatClipLength(s: number): string {
  const whole = Math.round(s);
  if (whole < 60) {
    return `${whole} s`;
  }
  const sec = whole % 60;

  return `${Math.floor(whole / 60)} min${sec > 0 ? ` ${sec} s` : ''}`;
}

function clipText(a: { loaded: boolean; label: string; seconds: number; cut: boolean; reason: string } | null, fileS: number | null): string {
  if (!a) {
    return 'carrying a tone';
  }
  if (!a.loaded) {
    return `carrying a tone (${a.reason || 'audio not in use'})`;
  }

  // The status holds what the radio plays; the page knows how long the file was before it was cut
  const length = a.cut && fileS !== null && fileS > a.seconds ? `first ${formatClipLength(a.seconds)} of ${formatClipLength(fileS)}` : `${a.seconds.toFixed(1)} s`;

  return `carrying "${a.label}", ${length}, repeating${a.cut ? ' (cut to fit)' : ''}`;
}

/** Who is contributing to the stream, in plain words. */
function sceneText(d: EngineDiagnostics, fileS: number | null): string {
  const st = d.dsp?.scene;
  if (!st) {
    return 'no figure yet';
  }
  const radio = st.hardwareEnabled ? 'radio signal' : 'radio signal off (simulated noise in its place)';
  const model = st.levelModel;
  const sims = st.transmitters.map((t) =>
    t.rendering
      ? `simulated station at ${(t.frequencyHz / 1e6).toFixed(3)} MHz, ${
          model && t.levelDbm !== undefined ? `${t.levelDbm.toFixed(0)} dBm at the antenna, ${t.levelDbfs.toFixed(0)} dBFS now` : `${t.levelDbfs.toFixed(0)} dBFS`
        }, ${clipText(t.audio, fileS)}`
      : `simulated station not on the air: ${t.reason}`
  );
  const level = model && st.transmitters.length > 0 ? [`simulated level follows the tuner gain (${model.note})`] : [];

  const antenna = st.antennaNote ? [st.antennaNote] : [];

  return [radio, ...sims, ...level, ...antenna].join('; ');
}

export const SLOW_TEXT = 'This computer cannot keep up with the simulated receiver: the picture and sound will break up. Close other programs or browser tabs.';

export function buildEngineControls(
  engine: SdrEngine,
  o: {
    tunedHz: () => number;
    view: () => { centerHz: number; spanHz: number };
    say: (msg: string, kind: 'info' | 'warning') => void;
    /** Starts the simulated RTL-SDR Blog V3 (scenarios that offer it); omitted = no such button. */
    simulated?: () => void;
    /** What that button calls it (default the dongle) */
    simulatedName?: string;
    /** The player moved a receive gain slider: the values now in force, to be saved with the station. */
    onGains?: (gains: { lnaDb: number; vgaDb: number }) => void;
    /** Offer a real radio on USB. Omitted = never: no button is built and nothing asks for a USB device. */
    realRadio?: boolean;
    /** The receiver of a mission: no test signal, extra stations or second gain control. Omitted = shown. */
    mission?: boolean;
  }
): EngineControls {
  const status = h('div', { class: 'ham-real-status small', id: 'ham-engine-status', 'data-testid': 'ham-engine-status', role: 'status' });
  const verdict = h('div', { class: 'ham-engine-verdict', id: 'ham-engine-verdict', 'data-testid': 'ham-engine-verdict' });
  const detail = h('dl', { class: 'ham-engine-detail', id: 'ham-engine-detail', 'data-testid': 'ham-engine-detail' });
  const start = button(
    'ham-engine-start',
    'Wideband receiver (USB: HackRF or RTL-SDR)',
    // The browser's chooser lists every supported radio; a KerberosSDR shows its four tuners there
    () => void engine.startRadio({ centerFrequencyHz: Math.round(o.tunedHz()) }, o.view()),
    'ham-sdr-tool'
  );
  const simButton = button('ham-engine-sim', o.simulatedName ?? 'Simulated RTL-SDR Blog V3', () => o.simulated?.(), 'ham-sdr-tool');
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
      levelDbm: SIM_STATION_LEVEL_DBM,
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
  const audioNote = h('span', { class: 'ham-engine-audio-note', id: 'ham-engine-scene-audio-note', 'data-testid': 'ham-engine-scene-audio-note', role: 'status' });
  const audioFile = h('input', {
    class: 'ham-engine-audio-file',
    id: 'ham-engine-scene-audio-file',
    'data-testid': 'ham-engine-scene-audio-file',
    type: 'file',
    accept: 'audio/*',
    'aria-label': 'Audio file for the simulated station',
    hidden: true,
  }) as HTMLInputElement;
  // How long the loaded file was before it was cut to the cap (the engine only knows the part it kept)
  let clipFileS: number | null = null;
  const audioLoad = button('ham-engine-scene-audio-load', 'Load audio', () => audioFile.click(), 'ham-sdr-tool');
  const audioClear = button(
    'ham-engine-scene-audio-clear',
    'Back to tone',
    () => {
      engine.setSceneAudio(SIM_STATION_ID, null, SCENE_AUDIO_RATE_HZ, '');
      clipFileS = null;
      audioNote.textContent = '';
      sync();
    },
    'ham-sdr-tool'
  );
  audioFile.addEventListener('change', () => {
    const file = audioFile.files?.[0];
    audioFile.value = '';
    if (!file) {
      return;
    }
    audioNote.textContent = 'Reading audio...';
    decodeAudioFile(file)
      .then((clip) => {
        // The station exists before it has audio, so a clip loaded first still has somewhere to go
        setSim({});
        engine.setSceneAudio(SIM_STATION_ID, clip.samples, clip.audioRateHz, clip.label);
        clipFileS = clip.durationS ?? null;
        audioNote.textContent = '';
        sync();
      })
      .catch((e: unknown) => {
        audioNote.textContent = e instanceof Error ? e.message : 'The audio could not be loaded.';
      });
  });
  const scene = h(
    'div',
    { class: 'ham-real-buttons ham-engine-scene', id: 'ham-engine-scene', 'data-testid': 'ham-engine-scene', role: 'group', 'aria-label': 'On the air' },
    radioSwitch,
    simSwitch,
    simFreq,
    audioLoad,
    audioFile,
    audioClear,
    audioNote
  );
  // RTL-SDR tuner gain: Auto, or one of the R820T2's table steps
  const gainSelect = h('select', { class: 'form-select form-select-sm', 'aria-label': 'Tuner gain, dB' }) as HTMLSelectElement;
  gainSelect.id = 'ham-engine-tuner-gain';
  gainSelect.setAttribute('data-testid', 'ham-engine-tuner-gain');
  gainSelect.append(h('option', { value: 'auto', text: 'Auto' }));
  for (const v of RTL_GAIN_STEPS_DB) {
    gainSelect.append(h('option', { value: String(v), text: `${v} dB` }));
  }
  gainSelect.value = String(engine.config.tunerGainDb ?? 'auto');
  gainSelect.addEventListener('change', () => engine.setTunerGain(gainSelect.value === 'auto' ? 'auto' : Number(gainSelect.value)));
  const gainRow = h('label', { class: 'ham-real-gain', hidden: true }, h('span', { class: 'ham-sdr-tool-label', text: 'Tuner gain' }), gainSelect);
  const el = h(
    'div',
    { class: 'ham-real-radio ham-engine', id: 'ham-engine', 'data-testid': 'ham-engine' },
    status,
    h('div', { class: 'ham-real-buttons' }, ...(o.realRadio ? [start] : []), simButton, test, stop),
    gainRow,
    scene,
    verdict,
    detail
  );
  // Receive gains of the radio, adjustable while it runs; they take effect at once like the knobs of real SDR software
  const gainSlider = (key: 'lnaDb' | 'vgaDb', name: string, r: { min: number; max: number; step: number }) => {
    const id = `ham-engine-gain-${key === 'lnaDb' ? 'lna' : 'vga'}`;
    const input = h('input', {
      type: 'range',
      id,
      'data-testid': id,
      min: r.min,
      max: r.max,
      step: r.step,
      'aria-label': name,
      value: engine.gains[key],
    }) as HTMLInputElement;
    const value = h('span', { class: 'ham-engine-gain-value', id: `${id}-value`, 'data-testid': `${id}-value` });
    input.addEventListener('input', () => {
      engine.setGains({ [key]: Number(input.value) });
      o.onGains?.({ lnaDb: engine.gains.lnaDb, vgaDb: engine.gains.vgaDb });
      sync();
    });
    const label = h('label', { for: id, text: name });

    return { input, value, row: h('div', { class: 'ham-engine-gain-row' }, label, input, value) };
  };
  const lnaCtl = gainSlider('lnaDb', 'LNA gain', LNA_GAIN);
  const vgaCtl = gainSlider('vgaDb', 'VGA gain', VGA_GAIN);
  const gainsBox = h(
    'div',
    { class: 'ham-engine-gains', id: 'ham-engine-gains', 'data-testid': 'ham-engine-gains', role: 'group', 'aria-label': 'Receive gains', hidden: true },
    lnaCtl.row,
    vgaCtl.row,
    h('div', { class: 'ham-engine-locked small', id: 'ham-engine-amp-locked', 'data-testid': 'ham-engine-amp-locked', text: 'RF amplifier: off (locked)' }),
    h('div', { class: 'ham-engine-locked small', id: 'ham-engine-antpower-locked', 'data-testid': 'ham-engine-antpower-locked', text: 'Antenna power: off (locked)' })
  );
  if (o.realRadio || o.simulated) el.insertBefore(gainsBox, verdict);
  const slow = h('div', { class: 'ham-engine-slow small', id: 'ham-engine-slow', 'data-testid': 'ham-engine-slow', role: 'alert', hidden: true, text: SLOW_TEXT });
  el.insertBefore(slow, verdict);
  let lastDetail = '';
  let lastSaid = '';
  const row = (name: string, value: string): string => `${name}\u0001${value}`;
  const sync = (): void => {
    const d = engine.diagnostics();
    const idle = d.state === 'idle' || d.state === 'error';
    // A real radio can take over from the simulated one at any time
    start.hidden = !(idle || (engine.simulated && d.state === 'running')) || !webUsbAvailable();
    simButton.hidden = !idle || !o.simulated;
    // A stopped simulated radio: this is the obvious next step
    simButton.classList.toggle('is-start-cta', idle && Boolean(o.simulated));
    el.dataset.simulated = String(engine.simulated && !idle);
    test.hidden = !idle || o.mission === true;
    stop.hidden = idle;
    scene.hidden = idle || o.mission === true;
    const realRunning = d.state === 'running' && engine.source === 'hackrf';
    gainsBox.hidden = !realRunning;
    slow.hidden = !(d.state === 'running' && engine.simulated && d.simCost?.slow === true);
    for (const [ctl, key, unit] of [
      [lnaCtl, 'lnaDb', 'LNA gain'],
      [vgaCtl, 'vgaDb', 'VGA gain'],
    ] as const) {
      const text = `${d.gains[key]} dB`;
      if (ctl.value.textContent !== text) {
        ctl.value.textContent = text;
      }
      ctl.input.setAttribute('aria-valuetext', `${unit} ${text}`);
      if (document.activeElement !== ctl.input && ctl.input.value !== String(d.gains[key])) {
        ctl.input.value = String(d.gains[key]);
      }
    }
    el.dataset.lnaGainDb = String(d.gains.lnaDb);
    el.dataset.vgaGainDb = String(d.gains.vgaDb);
    // Both radios deliver raw 8-bit readings, so both can say when the converter sits at full scale
    const rawRunning = d.state === 'running' && (engine.source === 'hackrf' || engine.source === 'rtlsdr');
    const overloaded = rawRunning && d.fullScaleFraction !== null && d.fullScaleFraction > OVERLOAD_THRESHOLD;
    el.dataset.overload = String(overloaded);
    el.dataset.fullScalePct = d.fullScaleFraction === null ? '' : (d.fullScaleFraction * 100).toFixed(2);
    gainRow.hidden = idle || o.mission === true || engine.radioKind !== 'rtlsdr';
    // The gain in force (a start sets the RTL default after this list was built)
    const gainNow = String(engine.config.tunerGainDb ?? 'auto');
    if (document.activeElement !== gainSelect && gainSelect.value !== gainNow) {
      gainSelect.value = gainNow;
    }
    const sim = simFor();
    const simStatus = d.dsp?.scene.transmitters.find((t) => t.id === SIM_STATION_ID);
    const radioLabel = `Radio signal: ${d.scene.hardwareEnabled ? 'on' : 'off'}`;
    if (radioSwitch.textContent !== radioLabel) {
      radioSwitch.textContent = radioLabel;
      radioSwitch.setAttribute('aria-label', radioLabel);
    }
    if (radioSwitch.getAttribute('aria-pressed') !== String(d.scene.hardwareEnabled)) {
      radioSwitch.setAttribute('aria-pressed', String(d.scene.hardwareEnabled));
    }
    const simLabel = `Simulated station: ${sim?.enabled ? 'on' : 'off'}`;
    if (simSwitch.textContent !== simLabel) {
      simSwitch.textContent = simLabel;
      simSwitch.setAttribute('aria-label', simLabel);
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
    audioClear.hidden = !sim?.audio;
    el.dataset.sceneAudio = sim?.audio ? sim.audio.label : '';
    el.dataset.sceneSim = simStatus?.rendering ? 'rendering' : sim?.enabled ? 'waiting' : 'off';
    el.dataset.sceneSimHz = sim ? String(sim.frequencyHz) : '';
    el.dataset.state = d.state;
    el.dataset.verdict = d.continuity?.verdict ?? '';
    el.dataset.fps = String(d.framesPerSecond);
    el.dataset.spectraPerS = String(d.spectraPerSecond);
    el.dataset.longTasks = String(d.longTasks);
    el.dataset.recoveries = String(d.recoveries);
    if (d.state === 'error' && d.message && d.message !== lastSaid) {
      lastSaid = d.message;
      o.say(plainStartError(d.message), 'warning');
    }
    // The driver's own words stay on the element for the diagnostics and the log
    status.dataset.rawMessage = d.state === 'error' ? d.message : '';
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
      ...(overloaded
        ? [
            row(
              'Overload',
              `${((d.fullScaleFraction ?? 0) * 100).toFixed(1)}% of the 8-bit readings (I and Q) at full scale. ${engine.radioKind === 'rtlsdr' ? 'Lower the tuner gain.' : 'Lower the LNA or VGA gain.'}`
            ),
          ]
        : []),
      engine.radioKind === 'rtlsdr'
        ? row(
            'Receive gain (as sent)',
            engine.config.tunerGainDb === 'auto' || engine.config.tunerGainDb === undefined ? 'Tuner gain automatic' : `Tuner gain ${engine.config.tunerGainDb} dB`
          )
        : row('Receive gain (as sent)', `LNA ${d.gains.lnaDb} dB, VGA ${d.gains.vgaDb} dB; RF amplifier off, antenna power off`),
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
      row('On the air', sceneText(d, clipFileS)),
      row('Receiver', receiverText(d)),
      row('Audio', audioText(d)),
      ...(d.simCost
        ? [
            row(
              'Simulated radio',
              `Virtual stations through a model of the ${engine.source === 'hackrf' ? 'wideband receiver' : 'RTL-SDR Blog V3'} front end. Compute per ${d.simCost.blockMs.toFixed(1)} ms block: stations ${d.simCost.sceneMs.toFixed(1)} ms, front end ${d.simCost.frontendMs.toFixed(1)} ms`
            ),
          ]
        : []),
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
    el.dataset.simCost = d.simCost ? JSON.stringify(d.simCost) : '';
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
