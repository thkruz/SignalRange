/**
 * @file sdr-app - The receiver software on the laptop screen
 * @description A USB SDR has no knobs: you run it from a program on the computer it is plugged into. This view is that
 * program, laid out like common SDR programs: the spectrum and waterfall are the workspace, receiver controls on the left,
 * reception on the right. It only finds a receiver when the SDR's USB plug is in the laptop (and the receiver is powered).
 * - Frequency: click the top or bottom half of a digit, scroll over a digit, focus a digit half and use Up/Down, or type a
 *   frequency (Enter tunes, Escape cancels). Click or drag on the spectrum (spectrum-panel.ts).
 * - Reception: "Now" is this tick's live reception and caption; "Heard earlier" is the stored best copy of each
 *   transmission, labelled as a recording so it is never read as the current state.
 * - Audio: the "Start audio" / caption / "Repeat passage" controls drive an `SdrAudioPort` (../sdr/sdr-audio-port.ts).
 *
 * Test ids: ham-sdr-app, ham-sdr-app-nodevice, ham-sdr-<dev>-freq, ham-sdr-<dev>-digit-<place>, ham-sdr-<dev>-digit-<place>-<up|down>,
 * ham-sdr-<dev>-freq-input, ham-sdr-<dev>-freq-enter, ham-sdr-<dev>-mode-<MODE>, ham-sdr-<dev>-bw-<hz>, ham-sdr-<dev>-filter,
 * ham-sdr-<dev>-span (group), ham-sdr-<dev>-span-<hz>, ham-sdr-<dev>-span-readout, ham-sdr-<dev>-pan-<down|up>, ham-sdr-<dev>-centre,
 * ham-sdr-<dev>-centre-tuning, ham-sdr-<dev>-volume, ham-sdr-<dev>-squelch, ham-sdr-<dev>-gain, ham-sdr-<dev>-level,
 * ham-sdr-<dev>-audio (live status line, element id ham-sdr-<dev>-live), ham-sdr-<dev>-caption, ham-sdr-<dev>-audio-start,
 * ham-sdr-<dev>-audio-repeat, ham-sdr-<dev>-record, ham-sdr-<dev>-heard.
 */

import { SIGNALBENCH_NAME, signalbenchAbout } from '@app/sdr/app/signalbench';
import { sdrEngine } from '@app/sdr/engine/engine-client';
import { wideSpans } from '@app/sdr/engine/engine-math';
import { DEFAULT_RECEIVE_GAINS } from '@app/sdr/engine/gains';
import { RX_CENTRE_MAX_HZ, RX_CENTRE_MIN_HZ } from '@app/sdr/engine/protocol';
import { capabilitiesFor, nearestTunerGainDb } from '@app/sdr/engine/radio-kinds';
import { loadSceneProgramme } from '@app/sdr/engine/sim/sim-programme-loader';
import type { SimRadioScene } from '@app/sdr/engine/sim/sim-scene';
import { SIM_HACKRF_LABEL } from '@app/sdr/engine/sim/simulated-hackrf';
import { SIM_RADIO_LABEL } from '@app/sdr/engine/sim/simulated-rtlsdr';
import { readingFromChannel, setEngineReadingSource, setProgramReceiver } from '../../engine-reading';
import type { HamStationManager } from '../../ham-station-manager';
import type { HamMeasurement, RadioSettings } from '../../ham-types';
import { buildEngineControls, EngineAudioPort, receiverName } from '../../hardware/engine-controls';
import { rxTunedHz } from '../../radio/radio-settings';
import type { StationGeometry } from '../../rf/station-antenna-term';
import { profileOf } from '../../station/station-devices';
import { ABOVE_NOISE } from '../../station/station-record';
import { antennaLevels } from '../../station-antenna-levels';
import { SpectrumPanel } from '../panels/spectrum-panel';
import { DEFAULT_DISPLAY, type DisplaySettings } from '../sdr/display-controls';
import { NullSdrAudioPort, type SdrAudioParams, type SdrAudioPort } from '../sdr/sdr-audio-port';
import { digitAt, formatFilter, formatSpan, stepDigit, sUnits } from '../sdr/sdr-math';
import { bestLive, engineStatus, liveStatus } from '../sdr/sdr-status';
import { voiceTimingOf } from '../sdr/voice-timing';
import type { PanelContext } from '../station-panel';
import { button, emitterLabel, h, isFocused, tid, transcriptList } from '../ui-kit';
import { sdrsOnLaptop } from './bench-model';
import { OverloadNote } from './overload-note';
import { defaultStepHz, effectiveStepHz, formatStep, parseFrequencyEntry, readEngineMeter, stepTune, TUNING_STEPS_HZ } from './sdr-app-tuning';
import { createBandRibbon } from './sdr-band-ribbon';
import { SdrDisplayControls } from './sdr-display-controls';
import { LIVE_TRACE_POINTS, LIVE_TRACE_SPAN_HZ, powerToDbfs, setLiveReadoutSource } from './sdr-live-readout';

/** Receive filter presets. 500 Hz to 6 kHz and 12.5 to 25 kHz are used by Technician missions; 3 and 9 kHz added for FM experiments */
/** The wideband receiver's sample rate: at 8 MS/s the simulation cannot keep up (measured in Node), so 4 */
const SIM_HACKRF_RATE_HZ = 4_000_000;

export const SDR_FILTER_PRESETS = [500, 2400, 3000, 6000, 9000, 12500, 15000, 25000];
/** Display span presets, Hz */
export const SDR_SPAN_PRESETS = [25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_000_000];
/** Digit places shown, in Hz: 1 GHz down to 100 Hz */
const PLACES = [1e9, 1e8, 1e7, 1e6, 1e5, 1e4, 1e3, 1e2];

/** One reading the learner took with "Record reading" (history mode 'recorded') */
export interface RecordedReading {
  n: number;
  station: string;
  tunedHz: number;
  mode: string;
  filterHz: number;
  snrDb: number | null;
  squelch: number;
  caption: string;
  /** 0..1, shown only while reception descriptions are on */
  intelligibility: number | null;
}

export interface SdrAppOptions {
  audioPort?: SdrAudioPort;
  /** Reception descriptions on or off, held by the owner (an experiment keeps it for its session). Omitted = on. */
  descriptions?: { get: () => boolean; set: (on: boolean) => void };
  /**
   * What "Heard earlier" lists. 'station' (default) is the best copy ever received, from the station log.
   * 'recorded' starts empty and lists only the readings recorded in this view with "Record reading".
   */
  history?: 'station' | 'recorded';
  /** Told after each recorded reading (running total) */
  onRecorded?: (total: number) => void;
  /**
   * The simulated RTL-SDR Blog V3 (the Campaign 3 sandbox): offered as a source, and started by itself when the program
   * opens with no radio running. Omitted = no simulated radio.
   */
  simulatedRadio?: {
    seed: number;
    /** A mission's own stations. The engine is then the station's receiver, and the captions and lists stay on. */
    scene?: SimRadioScene;
    /**
     * The bench's antenna model: the stations the antenna term is worked out for. Omitted = levels fixed.
     */
    antenna?: { stations: readonly StationGeometry[] };
  };
}

const SIM_SCALE_TEXT = 'Signal bar: -140 to -50 dBm (simulated receiver)';
/**
 * What the display says while no radio runs in a scenario that offers the simulated one (the modelled picture is not
 * drawn there): the state, and the control that starts it.
 */
function stoppedMessage(state: string, detail: string, simLabel: string): { title: string; hint: string } {
  switch (state) {
    case 'starting':
      return { title: 'Starting the radio...', hint: 'The first spectrum arrives in a moment.' };
    case 'stopping':
      return { title: 'Stopping the radio...', hint: 'The last picture is held until it has stopped.' };
    case 'error':
      return { title: 'Radio stopped (error)', hint: detail || 'Start it again under Radio source.' };
    default:
      return { title: 'Radio stopped', hint: `Press "${simLabel}" under Radio source to start it.` };
  }
}

const DBFS_SCALE_TEXT = 'Signal bar: -100 to 0 dBFS (receiver level, not calibrated)';

export class SdrApp {
  readonly el: HTMLElement;
  private readonly ctx_: PanelContext;
  private laptopId_ = '';
  private sdrId_: string | null = null;
  /** The receiver picked in the program's device list when more than one is plugged in */
  private chosen_: string | null = null;
  private audioDevice_: string | null = null;
  private builtFor_ = '';
  private spectrum_ = new SpectrumPanel();
  private spectrumMounted_ = false;
  private centreTuning_ = false;
  private audio_: SdrAudioPort;
  private audioNote_ = '';
  /** Start pressed and the port has not answered yet (the button already reads "Stop audio") */
  private audioStarting_ = false;
  private syncs_: ((r: RadioSettings, m: HamStationManager) => void)[] = [];
  private describe_ = true;
  /** Last parameters given to the audio port, so a view with no receiver can silence it (laptop off, USB out) */
  private lastParams_: SdrAudioParams | null = null;
  private readonly opts_: SdrAppOptions;
  private readonly recorded_: RecordedReading[] = [];
  /** The simulated station's audio port, set aside while the receiver engine supplies the sound */
  private simAudio_: SdrAudioPort | null = null;
  private offEngine_: () => void = () => undefined;
  /** The simulated radio starts by itself once per program; after that only when asked (Stop is respected) */
  private simAutoTried_ = false;
  private stationGains_ = '/';
  /** Tuning step chosen by the operator, Hz; null = the default for the band and mode. Used while the receiver runs. */
  private stepHz_: number | null = null;
  /** Wheel and arrow steps go to the step grid first */
  private snap_ = false;
  /** Parts of the side column that the user folded away */
  private readonly folded_ = new Set<string>();
  private peakHold_ = false;
  /** Trace and waterfall settings, kept across rebuilds of the window */
  private display_: DisplaySettings = { ...DEFAULT_DISPLAY };

  constructor(ctx: PanelContext, opts: SdrAppOptions = {}) {
    this.ctx_ = ctx;
    this.opts_ = opts;
    this.audio_ = opts.audioPort ?? new NullSdrAudioPort();
    this.el = h('div', { class: 'ham-sdr-app', id: 'ham-sdr-app', 'data-testid': 'ham-sdr-app' });
  }

  /**
   * One receiver owns both the picture and the sound. While the receiver engine runs, sound comes from it; from the
   * station's model otherwise. The station's port is set aside and stopped, never left playing underneath.
   */
  private followEngineAudio_(): void {
    const engine = sdrEngine();
    const usingEngine = this.audio_ instanceof EngineAudioPort;
    if (engine.active && !usingEngine) {
      // Swap first: stopping the station's port can raise a station update, which comes back through here
      const previous = this.audio_;
      const wasStarting = this.audioStarting_;
      this.audio_ = new EngineAudioPort(engine);
      this.simAudio_ = previous;
      previous.stop?.();
      this.audioStarting_ = false;
      this.audioNote_ = `Sound comes from the ${receiverName(engine.source)}.`;
      // A Start audio press made just before the receiver took over still counts
      if (wasStarting) this.startAudio_();

      return;
    }
    if (!engine.active && usingEngine) {
      this.audio_ = this.simAudio_ ?? new NullSdrAudioPort();
      this.simAudio_ = null;
      this.audioStarting_ = false;
      this.audioNote_ = '';
    }
  }

  /** Which receiver model the chosen SDR is */
  private simModel_(): 'rtlsdr' | 'hackrf' {
    return profileOf(this.ctx_.manager.device(this.sdrId_ ?? ''))?.receiverModel ?? 'rtlsdr';
  }

  /** Starts the simulated RTL-SDR Blog V3 on the view of the selected receiver, once its programme audio is decoded. */
  private startSimulated_(tunedHz: number, view: { centerHz: number; spanHz: number }, gesture: boolean): void {
    const sim = this.opts_.simulatedRadio;
    if (!sim) return;
    // Opened inside the gesture when there is one; reception does not wait for it
    if (gesture) void sdrEngine().startAudio();
    const model = this.simModel_();
    const r = this.ctx_.manager.radio(this.sdrId_ ?? '');
    const gain =
      model === 'hackrf'
        ? { sampleRateHz: SIM_HACKRF_RATE_HZ, lnaGainDb: r?.lnaDb ?? DEFAULT_RECEIVE_GAINS.lnaDb, vgaGainDb: r?.vgaDb ?? DEFAULT_RECEIVE_GAINS.vgaDb }
        : sim.scene
          ? { tunerGainDb: this.missionGainDb_() }
          : {};
    loadSceneProgramme(sim.scene)
      .then(({ scene, clip }) => sdrEngine().startSimulated(sim.seed, clip, { centerFrequencyHz: tunedHz, ...gain }, view, gesture, scene, model, r?.ppm ?? 0))
      .catch((e: unknown) => this.ctx_.feedback(`The simulated radio could not start: ${e instanceof Error ? e.message : String(e)}`, 'warning'));
  }

  /** The mission receiver's tuner gain: the RF gain slider, which the station saves, at the nearest step the tuner has */
  private missionGainDb_(): number {
    return nearestTunerGainDb(this.ctx_.manager.radio(this.sdrId_ ?? '')?.rfGainDb ?? 0);
  }

  /** Plug in receiver audio (replaces and disposes the current port) */
  setAudioPort(port: SdrAudioPort): void {
    if (port === this.audio_) return;
    this.audio_.dispose();
    this.audio_ = port;
    this.audioNote_ = '';
    this.audioStarting_ = false;
    this.update(this.ctx_.manager);
  }

  /** Hand the audio port back without disposing it (its owner outlives this view); the view goes silent */
  detachAudioPort(): SdrAudioPort {
    const port = this.audio_;
    this.audio_ = new NullSdrAudioPort();

    return port;
  }

  private syncAudioButton_: () => void = () => undefined;

  /** Start or stop the receiver audio (the Start/Stop audio button) */
  private toggleAudio_(): void {
    if ((this.audio_.running || this.audioStarting_) && this.audio_.stop) {
      this.audioStarting_ = false;
      this.audio_.stop();
      this.audioNote_ = 'Audio off. The live caption and status continue.';
      this.update(this.ctx_.manager);

      return;
    }
    this.startAudio_();
  }

  private startAudio_(): void {
    const port = this.audio_;
    this.audioStarting_ = true;
    this.syncAudioButton_();
    void port.start().then((ok) => {
      if (port !== this.audio_ || !this.audioStarting_) {
        return;
      }
      this.audioStarting_ = false;
      this.audioNote_ = ok ? 'Audio on.' : 'Receiver audio is not available here. Follow the live caption and status.';
      this.update(this.ctx_.manager);
    });
  }

  /** "Heard earlier" in history mode 'recorded': the learner's own readings, newest last */
  private renderRecorded_(host: HTMLElement, describe: boolean): void {
    const sig = JSON.stringify([describe, this.recorded_]);
    if (host.dataset.sig === sig) return;
    host.dataset.sig = sig;
    host.replaceChildren();
    if (this.recorded_.length === 0) {
      host.append(h('div', { class: 'text-secondary small', text: SDR_EMPTY_RECORDED }));

      return;
    }
    for (const e of this.recorded_) {
      const pct = describe && e.intelligibility !== null ? `, ${Math.round(e.intelligibility * 100)}% readable` : '';
      const snr = e.snrDb !== null && e.snrDb > -100 ? `, SNR ${e.snrDb.toFixed(0)} dB` : '';
      host.append(
        h(
          'div',
          { class: 'small mb-1 ham-sdr-recorded', 'data-testid': `ham-sdr-recorded-${e.n}` },
          h('strong', { text: `Reading ${e.n}: ` }),
          h('span', { class: 'ham-rx-earlier', text: `${(e.tunedHz / 1e6).toFixed(3)} MHz ${e.mode}, ${formatFilter(e.filterHz)} filter${snr}${pct}` }),
          h('div', { class: 'font-monospace', text: e.caption })
        )
      );
    }
  }

  show(laptopId: string): void {
    this.laptopId_ = laptopId;
    this.update(this.ctx_.manager);
  }

  dispose(): void {
    setLiveReadoutSource(null);
    setProgramReceiver(null);
    if (this.opts_.simulatedRadio?.scene) setEngineReadingSource(null);
    this.offEngine_();
    this.spectrum_.dispose();
    this.audio_.dispose();
    this.el.remove();
  }

  update(m: HamStationManager): void {
    const laptop = m.device(this.laptopId_);
    // The program uses whichever receiver's USB is in this laptop; with two, the one picked in its device list
    const found = laptop?.powered ? sdrsOnLaptop(m, this.laptopId_) : [];
    const sdr = this.chosen_ && found.includes(this.chosen_) ? this.chosen_ : (found[0] ?? null);
    const ready = sdr !== null && m.energized(sdr) && sdr !== m.pendingDriver;
    const key = `${this.laptopId_}|${laptop?.powered}|${found.join(',')}|${sdr}|${ready}`;
    if (key !== this.builtFor_) {
      this.builtFor_ = key;
      this.sdrId_ = ready ? sdr : null;
      setProgramReceiver(this.sdrId_);
      // Receiver audio listens through the receiver the program is using
      if (ready && sdr !== this.audioDevice_) {
        this.audioDevice_ = sdr;
        this.audio_.setDevice?.(sdr);
      }
      // No receiver (laptop off, USB out, SDR unpowered): nothing reaches the speaker, so the playing audio goes quiet
      if (!ready && this.lastParams_) this.audio_.setParams({ ...this.lastParams_, signalPresent: false, squelchOpen: false, volume: 0 });
      this.build_(m, laptop?.powered ?? false, sdr, ready, found);
    }
    if (this.sdrId_) {
      const r = m.radio(this.sdrId_);
      if (r) for (const s of this.syncs_) s(r, m);
      if (this.spectrumMounted_) this.spectrum_.update(m);
    }
  }

  private channels_(id: string): HTMLElement {
    const ctx = this.ctx_;
    const list = h('div', { class: 'sdr-channel-list' });
    const status = h('span', { class: 'ham-sdr-tool-label', role: 'status' });
    const store = button(
      'ham-channel-store',
      'Store',
      () => {
        const r = ctx.manager.radio(id);
        if (!r) return;
        const slot = r.memories.find((ch) => ch.rxMHz === r.vfoMHz)?.slot ?? r.memories.length;
        ctx.act({ type: 'radio.store', deviceId: id, slot, name: `${r.vfoMHz} MHz` });
      },
      'ham-sdr-tool'
    );
    const next = button(
      'ham-channel-next',
      'Next',
      () => {
        const r = ctx.manager.radio(id);
        if (!r?.memories.length) return;
        const current = r.memories.findIndex((ch) => ch.slot === r.activeMemory);
        ctx.act({ type: 'radio.recall', deviceId: id, slot: r.memories[(current + 1) % r.memories.length].slot });
      },
      'ham-sdr-tool'
    );
    const scan = button('ham-channel-scan', 'Scan', () => ctx.act({ type: 'radio.scan', deviceId: id, on: ctx.manager.radio(id)?.scanSinceS === undefined }), 'ham-sdr-tool');
    const confirm = h('div', { class: 'sdr-presets', hidden: true, role: 'group', 'aria-label': 'Clear all saved channels?' });
    const clear = button(
      'ham-channel-clear',
      'Clear all',
      () => {
        confirm.hidden = false;
        cancel.focus();
      },
      'ham-sdr-tool'
    );
    const cancel = button(
      'ham-channel-cancel',
      'Cancel',
      () => {
        confirm.hidden = true;
        clear.focus();
      },
      'ham-sdr-tool'
    );
    const remove = button(
      'ham-channel-confirm',
      'Delete all',
      () => {
        confirm.hidden = true;
        ctx.act({ type: 'radio.set', deviceId: id, patch: { memories: [], activeMemory: null, scanSinceS: undefined } });
        store.focus();
      },
      'ham-sdr-tool'
    );
    confirm.append('Delete all saved channels?', cancel, remove);
    let last = '';
    this.syncs_.push((r, m) => {
      const active = r.scanSinceS !== undefined;
      next.disabled = clear.disabled = !r.memories.length;
      scan.disabled = r.memories.length < 2 || !r.squelch;
      const label = active ? 'Stop' : 'Scan';
      if (scan.textContent !== label) {
        scan.textContent = label;
        scan.setAttribute('aria-label', label);
      }
      const message = active
        ? m.receiveEngineReading(id)?.squelchOpen
          ? 'Holding · squelch open'
          : 'Scanning'
        : scan.disabled
          ? 'Store two channels and raise squelch.'
          : 'Ready';
      if (status.textContent !== message) status.textContent = message;
      const rows = r.memories.map((ch) => `${ch.slot === r.activeMemory ? '▶ ' : ' '}${ch.name} · ${ch.mode} · ${formatFilter(ch.filterHz ?? r.filterHz)}`).join('\n');
      if (rows !== last) {
        list.textContent = rows;
        last = rows;
      }
    });
    return h('div', {}, h('div', { class: 'sdr-presets' }, store, next, scan, clear), confirm, list, status);
  }

  private build_(m: HamStationManager, laptopOn: boolean, sdr: string | null, ready: boolean, found: readonly string[] = []): void {
    this.syncs_ = [];
    if (this.spectrumMounted_) {
      this.spectrum_.dispose();
      this.spectrumMounted_ = false;
    }
    this.el.replaceChildren();
    this.el.classList.remove('sdr-ready');
    const title = h(
      'div',
      { class: 'sdr-titlebar' },
      h('span', { class: 'sdr-wordmark', 'data-testid': 'signalbench-about' }, h('b', { text: SIGNALBENCH_NAME }), signalbenchAbout().slice(SIGNALBENCH_NAME.length))
    );
    // Device list, as SDR programs have: shown when more than one receiver is plugged in
    if (found.length > 1 && sdr) {
      const pick = h('select', { class: 'sdr-device-pick', id: 'ham-sdr-app-device', 'data-testid': 'ham-sdr-app-device', 'aria-label': 'Receiver device' }) as HTMLSelectElement;
      found.forEach((id, i) => {
        const o = h('option', { value: id, text: `${i}: ${m.device(id)?.label ?? id}` }) as HTMLOptionElement;
        o.selected = id === sdr;
        pick.append(o);
      });
      pick.addEventListener('change', () => {
        this.chosen_ = pick.value;
        this.update(this.ctx_.manager);
        this.ctx_.feedback(`Receiver: ${m.device(pick.value)?.label ?? pick.value}.`, 'success');
      });
      title.append(h('label', { class: 'sdr-device-label', for: 'ham-sdr-app-device', text: 'Device' }), pick);
    }
    if (ready && sdr && m.config.driverRequired?.receiver === sdr) title.append(h('span', { role: 'status', text: 'USB SDR receiver connected' }));
    this.el.append(title);
    if (!laptopOn) {
      this.el.append(h('div', { class: 'ham-sdr-empty', 'data-testid': 'ham-sdr-app-nodevice', text: 'The laptop is off.' }));

      return;
    }
    if (!sdr || !ready) {
      this.el.append(
        h(
          'div',
          { class: 'ham-sdr-empty', 'data-testid': 'ham-sdr-app-nodevice' },
          h('div', { class: 'fw-bold', text: 'No receiver found.' }),
          h('div', { class: 'small', text: sdr ? 'A receiver is plugged in but not responding.' : 'The program is waiting for a USB receiver.' })
        )
      );

      return;
    }
    this.el.classList.add('sdr-ready');
    const id = sdr;
    const profile = profileOf(m.device(id));
    this.spectrum_ = new SpectrumPanel(id);
    this.spectrum_.centreTuning = this.centreTuning_;
    this.spectrum_.voiceSource = () => voiceTimingOf(this.audio_);
    this.spectrum_.onPaint = (ms) => {
      this.el.dataset.lastPaintMs = ms.toFixed(1);
    };
    const spectrum = this.spectrum_;
    const set = (patch: Partial<RadioSettings>): void => {
      spectrum.markChange();
      this.ctx_.act({ type: 'radio.set', deviceId: id, patch });
    };
    const tuneTo = (hz: number): void => spectrum.tuneTo(hz);
    const tunedHz = (): number => {
      const r = this.ctx_.manager.radio(id);

      return r ? rxTunedHz(r) : 0;
    };

    // --- Frequency display: click top half of a digit to raise it, bottom half to lower it; wheel or Up/Down steps it
    const freq = h('div', { class: 'ham-sdr-freq', id: tid('ham-sdr', id, 'freq'), 'data-testid': tid('ham-sdr', id, 'freq'), role: 'group', 'aria-label': 'Frequency' });
    const digits: { place: number; el: HTMLElement }[] = [];
    PLACES.forEach((place) => {
      if (place === 1e5) freq.append(h('span', { class: 'ham-sdr-dot', text: '.' }));
      const stepBy = (dir: 1 | -1): void => tuneTo(stepDigit(tunedHz(), place, dir));
      const half = (dir: 1 | -1): HTMLButtonElement => {
        const b = button(
          tid('ham-sdr', id, 'digit', place, dir > 0 ? 'up' : 'down'),
          '',
          () => stepBy(dir),
          `ham-sdr-digit-half ${dir > 0 ? 'up' : 'down'}`,
          `${dir > 0 ? 'Raise' : 'Lower'} the ${placeName(place)} digit`
        );
        b.addEventListener('keydown', (e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          stepBy(e.key === 'ArrowUp' ? 1 : -1);
        });

        return b;
      };
      const face = h('span', { class: 'ham-sdr-digit-face', text: '0' });
      const cell = h('span', { class: 'ham-sdr-digit', 'data-testid': tid('ham-sdr', id, 'digit', place), title: `Scroll to step ${placeName(place)}` }, face, half(1), half(-1));
      cell.addEventListener('wheel', (e) => {
        e.preventDefault();
        stepBy(e.deltaY < 0 ? 1 : -1);
      });
      freq.append(cell);
      // Below 1 GHz there is no leading digit
      if (place === 1e9) this.syncs_.push((r) => cell.toggleAttribute('hidden', rxTunedHz(r) < place));
      digits.push({ place, el: face });
    });
    freq.append(h('span', { class: 'ham-sdr-unit', text: 'MHz' }));
    const receiving = (): boolean => sdrEngine().active;
    const reach = (): { minHz: number; maxHz: number } =>
      sdrEngine().active && sdrEngine().radioKind === 'rtlsdr' ? capabilitiesFor('rtlsdr').tuning : { minHz: RX_CENTRE_MIN_HZ, maxHz: RX_CENTRE_MAX_HZ };
    const typed = h('input', {
      type: 'text',
      inputmode: 'decimal',
      class: 'ham-sdr-type',
      placeholder: 'Type MHz or add unit',
      autocomplete: 'off',
      'aria-label': 'Type a frequency (MHz, or add a unit: Hz, kHz, MHz, GHz). Enter tunes, Escape cancels.',
    });
    typed.id = tid('ham-sdr', id, 'freq-input');
    typed.setAttribute('data-testid', typed.id);
    const enter = button(
      tid('ham-sdr', id, 'freq-enter'),
      'Tune',
      () => {
        // A running receiver takes what its tuner covers; with none running what is typed goes to the display
        const { minHz, maxHz } = reach();
        const limits = receiving() ? { min: minHz / 1e6, max: maxHz / 1e6 } : undefined;
        const entry = parseFrequencyEntry(typed.value, limits);
        if ('hz' in entry) {
          tuneTo(entry.hz);
          typed.value = '';
        } else this.ctx_.feedback(entry.message, 'warning');
      },
      'ham-sdr-tool'
    );
    typed.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        enter.click();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        typed.value = '';
        typed.blur();
      }
    });
    this.syncs_.push((r) => {
      const hz = rxTunedHz(r);
      for (const d of digits) d.el.textContent = String(digitAt(hz, d.place));
    });

    const specHostEl = h('div', { class: 'ham-sdr-spectrum' });
    // --- Tuning step (receiver running): selector, snap, and the wheel and arrow keys of the display
    const stepSel = h('select', {
      class: 'ham-sdr-step',
      id: tid('ham-sdr', id, 'step'),
      'data-testid': tid('ham-sdr', id, 'step'),
      'aria-label': 'Tuning step',
    }) as HTMLSelectElement;
    stepSel.append(h('option', { value: 'auto', text: 'Auto' }));
    for (const hz of TUNING_STEPS_HZ) stepSel.append(h('option', { value: String(hz), text: formatStep(hz) }));
    stepSel.addEventListener('change', () => {
      this.stepHz_ = stepSel.value === 'auto' ? null : Number(stepSel.value);
      applyClickStep();
      this.update(this.ctx_.manager);
    });
    const snapBox = h('input', { type: 'checkbox', class: 'sdr-check', id: tid('ham-sdr', id, 'step-snap'), 'data-testid': tid('ham-sdr', id, 'step-snap') });
    snapBox.checked = this.snap_;
    snapBox.addEventListener('change', () => {
      this.snap_ = snapBox.checked;
      applyClickStep();
    });
    const stepNote = h('span', { class: 'ham-sdr-tool-label', 'data-testid': tid('ham-sdr', id, 'step-readout') });
    const stepRow = h(
      'div',
      { class: 'ham-sdr-type-row ham-sdr-step-row', role: 'group', 'aria-label': 'Tuning step' },
      h('span', { class: 'ham-sdr-tool-label', text: 'Step' }),
      stepSel,
      h('label', { class: 'sdr-check-row', for: snapBox.id, title: 'Wheel and arrow steps go to the step grid first' }, snapBox, h('span', { text: 'Snap' })),
      stepNote
    );
    /** True while the receiver is the picture and the sound: the step selector, peak hold and its meter apply */
    const currentStep = (): number => {
      const r = this.ctx_.manager.radio(id);

      return effectiveStepHz(this.stepHz_, r ? rxTunedHz(r) : 0, r?.mode ?? 'FM');
    };
    /** Click and drag on the display snap to the step with Snap on, to 1 Hz with it off; the simulated radio keeps its raster */
    const applyClickStep = (): void => {
      spectrum.stepHz = receiving() ? (this.snap_ ? currentStep() : 1) : null;
    };
    // Captured before the display's own handlers: with the receiver running the wheel and the left and right arrows use the step
    // (the display itself steps 2.5 kHz in FM and AM and 1 kHz on the arrows)
    const stepFromDisplay = (e: Event, dir: 1 | -1, mult: number): void => {
      e.preventDefault();
      e.stopPropagation();
      tuneTo(stepTune(tunedHz(), currentStep() * mult, dir, this.snap_));
    };
    specHostEl.addEventListener(
      'wheel',
      (e) => {
        if (receiving()) stepFromDisplay(e, e.deltaY < 0 ? 1 : -1, 1);
      },
      { capture: true, passive: false }
    );
    specHostEl.addEventListener(
      'keydown',
      (e) => {
        if (receiving() && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) stepFromDisplay(e, e.key === 'ArrowRight' ? 1 : -1, e.shiftKey ? 10 : 1);
      },
      { capture: true }
    );
    this.syncs_.push((r) => {
      const live = receiving();
      stepSel.disabled = !live;
      snapBox.disabled = !live;
      applyClickStep();
      if (!isFocused(stepSel)) stepSel.value = this.stepHz_ === null ? 'auto' : String(this.stepHz_);
      const now = effectiveStepHz(this.stepHz_, rxTunedHz(r), r.mode);
      stepNote.textContent = live ? (this.stepHz_ === null ? `Auto ${formatStep(now)}` : '') : 'Live receiver only';
      stepNote.title = `Default step by band and mode: ${formatStep(defaultStepHz(rxTunedHz(r), r.mode))}`;
    });

    // --- Mode (top bar)
    const modes = h('div', { class: 'ham-sdr-toolbar sdr-modes', role: 'group', 'aria-label': 'Mode' }, h('span', { class: 'ham-sdr-tool-label', text: 'Mode' }));
    const modeBtns = (profile?.rxModes ?? ['FM', 'AM', 'USB', 'LSB']).map((mode) => {
      const b = button(tid('ham-sdr', id, 'mode', mode), mode, () => set({ mode }), 'ham-sdr-tool');
      modes.append(b);

      return { mode, b };
    });

    // --- Filter presets
    const bws = h('div', { class: 'ham-sdr-toolbar sdr-presets', role: 'group', 'aria-label': 'Receive filter' });
    const bwBtns = SDR_FILTER_PRESETS.map((hz) => {
      const b = button(tid('ham-sdr', id, 'bw', hz), formatFilter(hz), () => set({ filterHz: hz }), 'ham-sdr-tool');
      bws.append(b);

      return { hz, b };
    });
    const filterVal = h('span', { class: 'sdr-chip-val', 'data-testid': tid('ham-sdr', id, 'filter') });

    // --- Span presets, pan and centre
    const spans = h('div', { class: 'ham-sdr-toolbar sdr-presets', role: 'group', 'aria-label': 'Display span', 'data-testid': tid('ham-sdr', id, 'span') });
    const spanBtns = SDR_SPAN_PRESETS.map((hz) => {
      const b = button(tid('ham-sdr', id, 'span', hz), formatSpan(hz), () => set({ spanHz: hz }), 'ham-sdr-tool');
      spans.append(b);

      return { hz, b };
    });
    // Wider spans exist only while the wideband engine runs: the receiver shows what it captures, the simulated one
    // stops at SDR_SPAN_PRESETS. Buttons are rebuilt when the captured band changes and removed when the engine stops.
    let wideKey = '';
    let wideBtns: { hz: number; b: HTMLButtonElement }[] = [];
    /** Rebuilds the wide buttons if the captured band changed; returns the span in force after any fall-back to 2 MHz. */
    const syncWideSpans = (r: RadioSettings): number => {
      let spanHz = r.spanHz;
      const eng = sdrEngine();
      const rate = eng.diagnostics().state === 'running' ? eng.config.sampleRateHz : 0;
      const wide = wideSpans(rate);
      const key = wide.map((w) => w.hz).join(',');
      if (key !== wideKey) {
        wideKey = key;
        for (const x of wideBtns) x.b.remove();
        wideBtns = wide.map((w) => {
          const b = button(
            tid('ham-sdr', id, 'span', w.hz),
            w.full ? 'Full' : formatSpan(w.hz),
            () => set({ spanHz: w.hz }),
            'ham-sdr-tool',
            w.full ? `Whole usable band, ${formatSpan(w.hz)}` : undefined
          );
          spans.append(b);

          return { hz: w.hz, b };
        });
        if (wide.length === 0 && r.spanHz > SDR_SPAN_PRESETS[SDR_SPAN_PRESETS.length - 1]) {
          spanHz = SDR_SPAN_PRESETS[SDR_SPAN_PRESETS.length - 1];
          set({ spanHz });
        }
      }

      return spanHz;
    };
    const spanVal = h('span', { class: 'sdr-chip-val', 'data-testid': tid('ham-sdr', id, 'span-readout') });
    const pans = h(
      'div',
      { class: 'ham-sdr-toolbar sdr-pan', role: 'group', 'aria-label': 'Move the view' },
      button(tid('ham-sdr', id, 'pan-down'), '< Pan', () => spectrum.pan(-(this.ctx_.manager.radio(id)?.spanHz ?? 0) / 4), 'ham-sdr-tool', 'Pan the view down in frequency'),
      button(tid('ham-sdr', id, 'centre'), 'Center', () => spectrum.centre(), 'ham-sdr-tool', 'Center the view on the tuned frequency'),
      button(tid('ham-sdr', id, 'pan-up'), 'Pan >', () => spectrum.pan((this.ctx_.manager.radio(id)?.spanHz ?? 0) / 4), 'ham-sdr-tool', 'Pan the view up in frequency')
    );
    const ctBox = h('input', { type: 'checkbox', class: 'sdr-check', id: tid('ham-sdr', id, 'centre-tuning'), 'data-testid': tid('ham-sdr', id, 'centre-tuning') });
    ctBox.checked = this.centreTuning_;
    ctBox.addEventListener('change', () => {
      this.centreTuning_ = ctBox.checked;
      spectrum.centreTuning = ctBox.checked;
      if (ctBox.checked) spectrum.centre();
    });
    const centreTuning = h('label', { class: 'sdr-check-row', for: ctBox.id }, ctBox, h('span', { text: 'Keep tuned frequency centered' }));
    // Peak hold: the display keeps the highest level per bin (SpectrumPanel.peakHold); "Clear" drops the held peaks.
    const peakBox = h('input', { type: 'checkbox', class: 'sdr-check', id: tid('ham-sdr', id, 'peak-hold'), 'data-testid': tid('ham-sdr', id, 'peak-hold') });
    peakBox.checked = this.peakHold_;
    spectrum.peakHold = this.peakHold_;
    peakBox.addEventListener('change', () => {
      this.peakHold_ = peakBox.checked;
      spectrum.peakHold = peakBox.checked;
    });
    const peakClear = button(tid('ham-sdr', id, 'peak-clear'), 'Clear', () => spectrum.clearPeak(), 'ham-sdr-tool', 'Clear the held peaks');
    const peakRow = h('div', { class: 'sdr-check-row' }, h('label', { class: 'sdr-check-row', for: peakBox.id }, peakBox, h('span', { text: 'Peak hold' })), peakClear);
    const displayControls = new SdrDisplayControls(id, spectrum, this.display_);
    const traceBox = displayControls.build();
    const waterfallStrip = displayControls.buildQuick();
    const ribbon = createBandRibbon(tid('ham-sdr', id, 'bands'), (to) => {
      tuneTo(to.frequencyHz);
      const mode = modeBtns.find((m) => m.mode === to.mode)?.mode;
      if (mode) set({ mode });
    });
    this.syncs_.push((r) => ribbon.show({ frequencyHz: rxTunedHz(r), mode: r.mode }, reach()));
    this.syncs_.push((r) => {
      // The picture's source decides the filter shown, so it is chosen before anything below reads it
      this.spectrum_.measured = sdrEngine().active ? sdrEngine() : null;
      // Where the simulated radio is offered, no radio running means a stopped display, never the modelled picture
      const eng = sdrEngine();
      this.spectrum_.stopped =
        this.opts_.simulatedRadio && eng.radio === null
          ? stoppedMessage(eng.state, eng.state === 'error' ? eng.diagnostics().message : '', this.simModel_() === 'hackrf' ? SIM_HACKRF_LABEL : SIM_RADIO_LABEL)
          : null;
      const shown = spectrum.shownFilterHz(r);
      for (const x of modeBtns) {
        x.b.classList.toggle('is-active', x.mode === r.mode);
        x.b.setAttribute('aria-pressed', String(x.mode === r.mode));
      }
      for (const x of bwBtns) {
        // Broadcast FM is received wide whatever the narrow filter says: no preset is the one in use
        const inUse = x.hz === r.filterHz && shown === r.filterHz;
        x.b.classList.toggle('is-active', inUse);
        x.b.setAttribute('aria-pressed', String(inUse));
        x.b.disabled = shown !== r.filterHz;
      }
      const spanHz = syncWideSpans(r);
      // A narrow radio (the USB SDR at 2 MS/s) cannot show the widest spans: switch those presets off while it runs
      const wideEngine = sdrEngine();
      const usableHz = wideEngine.active && wideEngine.radioKind ? wideEngine.config.sampleRateHz * capabilitiesFor(wideEngine.radioKind).usableFraction : Infinity;
      for (const x of [...spanBtns, ...wideBtns]) {
        x.b.classList.toggle('is-active', x.hz === spanHz);
        x.b.setAttribute('aria-pressed', String(x.hz === spanHz));
        x.b.disabled = x.hz > usableHz;
      }
      filterVal.textContent = shown === r.filterHz ? formatFilter(shown) : `${formatFilter(shown)} (broadcast FM)`;
      spanVal.textContent = formatSpan(spanHz);
    });

    const mission = this.opts_.simulatedRadio?.scene !== undefined;
    // --- Sliders (apply while dragging, so the speaker line follows the thumb)
    const slider = (key: string, label: string, min: number, max: number, read: (r: RadioSettings) => number, write: (v: number) => Partial<RadioSettings>): HTMLElement => {
      const i = h('input', { type: 'range', class: 'form-range', min, max, step: 1, 'aria-label': label });
      i.id = tid('ham-sdr', id, key);
      i.setAttribute('data-testid', i.id);
      const val = h('span', { class: 'ham-sdr-slider-val font-monospace' });
      const fmt = (v: number): string => {
        if (min < 0) return `${mission ? nearestTunerGainDb(v) : v} dB`;
        if (v >= max) return `${v} / ${max} max`;

        return v <= min ? `${v} / ${max} off` : `${v} / ${max}`;
      };
      i.addEventListener('input', () => {
        val.textContent = fmt(Number(i.value));
        set(write(Number(i.value)));
      });
      this.syncs_.push((r) => {
        if (!isFocused(i)) i.value = String(read(r));
        val.textContent = fmt(read(r));
      });

      return h('label', { class: 'ham-sdr-slider', for: i.id }, h('span', { class: 'ham-sdr-slider-head' }, h('span', { class: 'ham-sdr-tool-label', text: label }), val), i);
    };
    // Frequency correction: read a reference carrier, type the error here
    const ppm = h('input', {
      type: 'number',
      class: 'form-control',
      min: -100,
      max: 100,
      step: 0.1,
      id: tid('ham-sdr', id, 'ppm'),
      'data-testid': tid('ham-sdr', id, 'ppm'),
    }) as HTMLInputElement;
    ppm.addEventListener('change', () => {
      const v = Number(ppm.value);
      if (Number.isFinite(v)) set({ ppm: Math.max(-100, Math.min(100, v)) });
    });
    this.syncs_.push((r) => {
      if (!isFocused(ppm)) ppm.value = String(r.ppm);
    });
    const rfGain = slider(
      'gain',
      'RF gain',
      -20,
      60,
      (r) => r.rfGainDb,
      (v) => ({ rfGainDb: v })
    );
    // The wideband receiver takes its gain from the LNA and VGA sliders; this one would move nothing
    this.syncs_.push(() => {
      const wide = (engine.active && engine.source === 'hackrf') || (this.opts_.simulatedRadio !== undefined && this.simModel_() === 'hackrf');
      rfGain.style.display = wide ? 'none' : '';
    });
    const overload = new OverloadNote();
    rfGain.append(overload.atGain);
    const sliders = h(
      'div',
      { class: 'ham-sdr-sliders' },
      h('label', { class: 'ham-sdr-slider', for: ppm.id }, h('span', { class: 'ham-sdr-tool-label', text: 'Correction (ppm)' }), ppm),
      slider(
        'volume',
        'Volume',
        0,
        10,
        (r) => r.volume,
        (v) => ({ volume: v })
      ),
      slider(
        'squelch',
        'Squelch',
        0,
        10,
        (r) => r.squelch,
        (v) => ({ squelch: v })
      ),
      rfGain
    );

    // --- Signal meter (top bar)
    const levelBar = h('div', { class: 'ham-sdr-level-fill' });
    const levelTrack = h('div', { class: 'ham-sdr-level-track', title: SIM_SCALE_TEXT }, levelBar);
    const levelText = h('span', { class: 'sdr-level-text font-monospace' });
    const level = h(
      'div',
      { class: 'ham-sdr-level', 'data-testid': tid('ham-sdr', id, 'level'), 'aria-live': 'off' },
      h('span', { class: 'ham-sdr-tool-label', text: 'Signal' }),
      levelTrack,
      levelText
    );

    // --- Reception now: status, numbers, live caption, audio controls
    const audio = h('div', {
      class: 'ham-sdr-audio sdr-live-status',
      'data-testid': tid('ham-sdr', id, 'audio'),
      id: tid('ham-sdr', id, 'live'),
      role: 'status',
      'aria-live': 'polite',
    });
    const liveTag = h('span', { class: 'sdr-live-tag', text: 'SIM' });
    const numbers = h('div', { class: 'sdr-live-numbers font-monospace' });
    const sourceCaptions = this.audio_.sourceCaptions === true;
    const captionLabel = sourceCaptions ? 'Source transcript' : 'Live caption';
    const caption = h('div', { class: 'sdr-caption', 'data-testid': tid('ham-sdr', id, 'caption'), 'aria-live': 'polite', 'aria-label': captionLabel });
    const audioNote = h('div', { class: 'sdr-audio-note' });
    // One toggle: "Start audio" while silent, "Stop audio" while the port runs (a port without stop() never
    // offers Stop). The label carries the state, so the button has no aria-pressed (a pressed "Stop audio"
    // would read twice). Stopping keeps the caption and status running.
    const startAudio = button(tid('ham-sdr', id, 'audio-start'), 'Start audio', () => this.toggleAudio_(), 'ham-sdr-tool sdr-audio-btn', 'Start receiver audio');
    const syncAudioButton = (): void => {
      const on = (this.audioStarting_ || this.audio_.running) && this.audio_.stop !== undefined;
      const label = on ? 'Stop audio' : 'Start audio';
      if (startAudio.textContent !== label) {
        startAudio.textContent = label;
        startAudio.setAttribute('aria-label', on ? 'Stop receiver audio' : 'Start receiver audio');
      }
      startAudio.classList.toggle('is-on', on);
    };
    this.syncAudioButton_ = syncAudioButton;
    const repeat = button(tid('ham-sdr', id, 'audio-repeat'), 'Repeat passage', () => this.audio_.repeatPassage(), 'ham-sdr-tool sdr-audio-btn', 'Play the current passage again');
    let lastCaption = '';
    const initialDescribe = this.opts_.descriptions ? this.opts_.descriptions.get() : this.describe_;
    const audioLamp = h('span', { class: 'sdr-audio-lamp', role: 'img', 'aria-label': 'Audio state', hidden: true, text: 'AUDIO OFF' });
    const describeBox = h('input', { type: 'checkbox', class: 'sdr-check', id: tid('ham-sdr', id, 'describe'), 'data-testid': tid('ham-sdr', id, 'describe') });
    describeBox.checked = initialDescribe;
    describeBox.addEventListener('change', () => {
      this.describe_ = describeBox.checked;
      this.opts_.descriptions?.set(describeBox.checked);
      this.update(this.ctx_.manager);
    });
    const describeRow = h(
      'label',
      {
        class: 'sdr-check-row sdr-describe',
        for: describeBox.id,
        title: sourceCaptions
          ? 'Describe how the receiver settings affect the sound'
          : 'Add plain-words descriptions of reception (clear, muffled, percent of words) to the status line and the recordings',
      },
      describeBox,
      h('span', { text: 'Describe reception quality' })
    );
    this.syncs_.push((r, mm) => {
      const live = mm.liveReception(id);
      const describe = this.opts_.descriptions ? this.opts_.descriptions.get() : this.describe_;
      const canPlay = this.audio_.stop !== undefined;
      const audioOn = this.audio_.running || this.audioStarting_;
      const best = bestLive(live);
      const audioState = canPlay ? (audioOn ? 'on' : 'off') : undefined;
      const scene = this.opts_.simulatedRadio?.scene;
      // A transmission elsewhere in the band is not what this receiver is tuned to
      const elsewhere = !best || (!best.audible && Math.abs(best.offsetHz) > r.filterHz);
      const fromEngine = scene && elsewhere && sdrEngine().active ? engineStatus(r, mm.receiveEngineReading(id), scene.stations, { describe, audio: audioState }) : null;
      const st =
        fromEngine ??
        liveStatus(r, live, (e) => emitterLabel(mm, e), {
          sourceCaptions,
          betweenRepeats: this.audio_.betweenRepeats?.() ?? false,
          describe,
          audio: audioState,
        });
      if (audio.textContent !== st.text) audio.textContent = st.text;
      audio.className = `ham-sdr-audio sdr-live-status is-${st.tone}`;
      // Antenna input open: the meter shows the receiver's own noise in the filter (what the trace shows), labelled, not a signal
      const input = mm.receiverInput(id);
      const open = input !== null && !input.antennaConnected && !best;
      const level = open ? input.floorDbm : best ? (best.meterDbm ?? best.rssiDbm) : null;
      const pct = level !== null ? Math.max(2, Math.min(100, ((level + 140) / 90) * 100)) : 2;
      levelBar.style.width = `${pct}%`;
      levelTrack.title = SIM_SCALE_TEXT;
      levelText.textContent = open ? `No antenna | noise ${input.floorDbm.toFixed(0)} dBm` : level !== null ? `${sUnits(level)} ${level.toFixed(0)} dBm` : 'S0 noise';
      const sqlOpen = live.some((x) => x.squelchOpen) || r.squelch === 0 || r.monitor;
      numbers.textContent = `${best ? `SNR ${best.snrDb.toFixed(0)} dB in ${formatFilter(r.filterHz)}` : 'No signal'} | squelch ${sqlOpen ? 'open' : 'closed'} | volume ${r.volume}/10${canPlay ? ` | audio ${audioOn ? 'on' : 'off'}` : ''}`;
      const heard = st.best?.audible ? st.best : null;
      const cue = this.audio_.captionAt();
      const fallback = !sourceCaptions && heard ? heard.liveText || '(no words recovered)' : sqlOpen ? '(hiss)' : '(silence)';
      const text = cue ?? fromEngine?.caption ?? fallback;
      if (text !== lastCaption) {
        caption.textContent = text;
        lastCaption = text;
      }
      caption.classList.toggle('is-empty', !cue && !heard?.liveText);
      if (this.audio_.running && !this.audioNote_) {
        this.audioNote_ = 'Audio on.';
      }
      // A receiver that can play sound but is not playing says so beside the button, in place of any older note
      const silentCta = canPlay && !audioOn;
      audioNote.textContent = silentCta && (!this.audioNote_ || this.audioNote_ === 'Audio on.') ? 'Audio is off. Press Start audio to hear the receiver.' : this.audioNote_;
      audioNote.classList.toggle('is-cta', silentCta);
      audioLamp.hidden = !canPlay;
      audioLamp.textContent = audioOn ? 'AUDIO ON' : 'AUDIO OFF';
      audioLamp.classList.toggle('is-on', audioOn);
      startAudio.classList.toggle('is-cta', silentCta);
      if (describeBox.checked !== describe) describeBox.checked = describe;
      repeat.disabled = !this.audio_.running;
      syncAudioButton();
      const params: SdrAudioParams = {
        deviceId: id,
        emitterId: heard ? (heard.emitterId ?? heard.emissionId.split('#')[0]) : null,
        tuningOffsetHz: heard ? heard.offsetHz : 0,
        filterHz: r.filterHz,
        mode: r.mode,
        snrDb: best ? best.snrDb : null,
        cn0DbHz: best?.inFilterDbm !== undefined && best.noiseDensityDbmHz !== undefined ? best.inFilterDbm - best.noiseDensityDbmHz : null,
        squelch: r.squelch,
        squelchOpen: sqlOpen,
        volume: r.volume,
        signalPresent: live.length > 0,
      };
      this.lastParams_ = params;
      this.audio_.setParams(params);
    });

    const record = button(
      tid('ham-sdr', id, 'record'),
      'Record reading',
      () => {
        const best = bestLive(this.ctx_.manager.liveReception(id));
        const result = this.ctx_.act({ type: 'rx.record', deviceId: id, emitterId: best?.emissionId.split('#')[0] });
        if (this.opts_.history === 'recorded' && result.ok) {
          const mm = this.ctx_.manager;
          const rr = mm.radio(id);
          const heardNow = best?.audible ? best : null;
          this.recorded_.push({
            n: this.recorded_.length + 1,
            station: heardNow ? emitterLabel(mm, heardNow.emitterId ?? heardNow.emissionId.split('#')[0]) : 'no station',
            tunedHz: rr ? rxTunedHz(rr) : 0,
            mode: rr?.mode ?? '',
            filterHz: rr?.filterHz ?? 0,
            snrDb: best ? best.snrDb : null,
            squelch: rr?.squelch ?? 0,
            caption: sourceCaptions && heardNow ? `Source transcript: ${lastCaption}` : lastCaption,
            intelligibility: heardNow && !sourceCaptions ? heardNow.intelligibility : null,
          });
          this.opts_.onRecorded?.(this.recorded_.length);
          if (rr) for (const sy of this.syncs_) sy(rr, mm);
        }
        return result;
      },
      'ham-sdr-tool',
      'Record a signal reading'
    );
    const heard = h('div', { class: 'ham-sdr-heard', 'data-testid': tid('ham-sdr', id, 'heard') });
    const readings = h('ol', { class: 'ham-sdr-readings', 'data-testid': tid('ham-sdr', id, 'readings'), 'aria-label': 'Your readings', hidden: true });
    this.syncs_.push((_r, mm) => {
      renderReadings(readings, mm.measurements({ instrument: 'receiver', quantity: ABOVE_NOISE, placement: { receiver: id } }));
      const describe = this.opts_.descriptions ? this.opts_.descriptions.get() : this.describe_;
      if (this.opts_.history === 'recorded') this.renderRecorded_(heard, describe);
      else transcriptList(mm, heard, 'Nothing recorded yet.', { historical: true, percent: describe });
    });

    // --- Layout
    const specHost = specHostEl;
    const chip = (label: string, val: HTMLElement): HTMLElement => h('div', { class: 'sdr-chip' }, h('span', { class: 'ham-sdr-tool-label', text: label }), val);
    const section = (key: string, label: string, ...kids: HTMLElement[]): HTMLElement => foldingSection(key, label, this.folded_, kids);
    const earlier = section(
      'earlier',
      'Heard earlier',
      h('div', {
        class: 'sdr-earlier-note',
        text: this.opts_.history === 'recorded' ? 'Only readings you record appear here.' : 'Best copy so far of each transmission. Not what the receiver hears now.',
      }),
      heard
    );
    const engine = sdrEngine();
    this.spectrum_.measured = null;
    const engineView = (): { centerHz: number; spanHz: number } => {
      const r = this.ctx_.manager.radio(id);

      return r ? SpectrumPanel.viewOf(r) : { centerHz: tunedHz(), spanHz: 200_000 };
    };
    // The sandbox's bench laptop shows this program's trace and meter while the learner is at the bench (sdr-live-readout.ts)
    setLiveReadoutSource(
      this.opts_.simulatedRadio?.antenna
        ? () => {
            const eng = sdrEngine();
            const tunedHzNow = tunedHz();
            if (eng.state !== 'running') return { running: false, tunedMHz: tunedHzNow / 1e6, levelDbfs: null, traceDbfs: [] };
            const row = new Float32Array(LIVE_TRACE_POINTS);
            const median = eng.spectrumRow({ centerHz: tunedHzNow, spanHz: LIVE_TRACE_SPAN_HZ }, row);

            return {
              running: true,
              tunedMHz: tunedHzNow / 1e6,
              levelDbfs: readEngineMeter(eng.diagnostics()).powerDbfs,
              traceDbfs: median === null ? [] : powerToDbfs(row),
            };
          }
        : null
    );
    if (mission) {
      setEngineReadingSource((receiverId) => {
        if (receiverId !== this.sdrId_ || engine.state !== 'running' || !engine.simulated) return null;
        const d = engine.diagnostics();
        // Never attribute the last channel's signal to a new station while the worker catches up.
        const hz = tunedHz();
        if (d.dsp?.receiver.measuredHz !== hz) return null;
        const wideband = engine.source === 'hackrf';
        const gain = engine.config.tunerGainDb;

        return {
          ...readingFromChannel({
            tunedHz: hz,
            gainDb: !wideband && typeof gain === 'number' ? gain : null,
            channel: d.dsp?.receiver ?? null,
            fullScaleFraction: d.fullScaleFraction,
          }),
          audioOn: d.audioOn,
          radio: wideband ? ('hackrf' as const) : ('rtlsdr' as const),
          sampleRateHz: engine.config.sampleRateHz,
          ...(wideband ? { lnaDb: d.gains.lnaDb, vgaDb: d.gains.vgaDb } : {}),
        };
      });
    }
    const engineControls = this.opts_.simulatedRadio
      ? buildEngineControls(engine, {
          tunedHz,
          view: engineView,
          say: (msg, kind) => this.ctx_.feedback(msg, kind),
          mission,
          onGains: (g) => {
            // The simulated receiver's gains belong to the station, and survive a restart
            if (!engine.simulated) return;
            this.stationGains_ = `${g.lnaDb}/${g.vgaDb}`;
            set(g);
          },
          simulated: () => this.startSimulated_(Math.round(tunedHz()), engineView(), true),
          ...(this.simModel_() === 'hackrf' ? { simulatedName: SIM_HACKRF_LABEL } : {}),
        })
      : null;
    // A rebuild must not leave the last build's listener on the engine
    this.offEngine_();
    this.offEngine_ = engine.onChange(() => this.update(this.ctx_.manager));
    this.syncs_.push((r) => {
      // The bench's antenna, feed and connections set the level of every station: handed to the engine on every update
      // (it sends only a changed table, and ramps it), so the program follows the bench within one UI tick
      const antenna = this.opts_.simulatedRadio?.antenna;
      if (antenna) {
        const lv = antennaLevels(this.ctx_.manager, id, antenna.stations);
        engine.setAntennaLevels({ stationTermsDb: lv.stationTermsDb }, this.opts_.simulatedRadio?.scene?.nfmRecording ? this.ctx_.manager.nowS : undefined);
      }
      // The radio follows the tuning, mode and filter whether or not the program is on screen: the spectrum panel makes this
      // call on every frame it paints, and it paints nothing while the learner is at the bench, so a tune made just before
      // leaving the program (or while another tab is open) would otherwise never reach the radio.
      if (engine.active && engine.radio && (this.el.clientWidth === 0 || document.hidden)) {
        engine.follow({ tunedHz: tunedHz(), mode: r.mode, filterHz: r.filterHz, view: engineView(), volume: r.volume, squelch: r.squelch }, performance.now());
      }
      // The receiver engine, while it runs, is the picture; otherwise the station's model is
      if (this.opts_.simulatedRadio && !this.simAutoTried_ && engine.state === 'idle') {
        // No radio running: the simulated one is the sandbox's receiver
        this.simAutoTried_ = true;
        // Not a user gesture: the sound card stays closed until the learner starts audio
        this.startSimulated_(Math.round(tunedHz()), engineView(), false);
      }
      // Another receiver was picked: stop the model of the old one; the automatic start above brings up the new one
      if (this.opts_.simulatedRadio && engine.simulated && engine.state === 'running' && engine.source !== this.simModel_()) {
        engine.stop();
        this.simAutoTried_ = false;
      }
      if (engine.simulated) {
        engine.setSimPpm(r.ppm);
        // Gains set on the station (a mission action) reach the receiver once; the sliders then move it freely
        const gains = `${r.lnaDb ?? ''}/${r.vgaDb ?? ''}`;
        if (engine.source === 'hackrf' && gains !== this.stationGains_) {
          this.stationGains_ = gains;
          engine.setGains({ ...(r.lnaDb === undefined ? {} : { lnaDb: r.lnaDb }), ...(r.vgaDb === undefined ? {} : { vgaDb: r.vgaDb }) });
        }
      }
      if (mission && engine.simulated && engine.source === 'rtlsdr' && engine.config.tunerGainDb !== this.missionGainDb_()) engine.setTunerGain(this.missionGainDb_());
      engineControls?.sync();
      // Beside the gain that the running receiver uses
      const gains = engineControls && engine.active && engine.source === 'hackrf' ? engineControls.gains : rfGain;
      if (overload.atGain.parentElement !== gains) gains.append(overload.atGain);
      overload.sync(engineControls?.overloadAdvice() ?? null, engine.active);
      this.followEngineAudio_();
      const engineOn = engine.active;
      // Training aids belong to the station's model; the running receiver has none of them
      describeRow.style.display = engineOn && !mission ? 'none' : '';
      earlier.style.display = engineOn && !mission ? 'none' : '';
      if (!engineOn && this.opts_.simulatedRadio) {
        // A stopped radio shows no live values: dashes in place of the modelled meter, status line and numbers
        describeRow.style.display = 'none';
        earlier.style.display = mission ? '' : 'none';
        levelTrack.title = DBFS_SCALE_TEXT;
        levelBar.style.width = '2%';
        levelText.textContent = '-- dBFS';
        const stoppedStatus = 'Radio stopped. Start the simulated radio under Radio source to receive.';
        if (audio.textContent !== stoppedStatus) audio.textContent = stoppedStatus;
        audio.className = 'ham-sdr-audio sdr-live-status is-neutral';
        numbers.textContent = `-- dB above noise | squelch -- | volume ${r.volume}/10 | audio off`;
        const idleText = '(radio stopped: no captions)';
        if (lastCaption !== idleText) {
          caption.textContent = idleText;
          lastCaption = idleText;
        }
        caption.classList.add('is-empty');
        repeat.disabled = true;
        return;
      }
      if (!engineOn) return;
      // The receiver is the source: the meter, the status line and the numbers describe it, not the station's model
      levelTrack.title = DBFS_SCALE_TEXT;
      const filterNow = spectrum.shownFilterHz(r);
      // The engine reports the power in its receive filter and the noise figure its squelch uses; until it has measured
      // its band that figure is a default, and the meter says it is measuring
      const diag = engine.diagnostics();
      const reading = readEngineMeter(diag);
      const levelDbfs = reading.powerDbfs;
      const estimated = !reading.noiseMeasured;
      const above = levelDbfs !== null && reading.noiseDbfs !== null && reading.noiseMeasured ? Math.max(0, levelDbfs - reading.noiseDbfs) : null;
      const audioOn = diag.audioOn;
      const sqlOpen = engine.squelchOpen;
      levelBar.style.width = `${levelDbfs !== null ? Math.max(2, Math.min(100, ((levelDbfs + 100) / 100) * 100)) : 2}%`;
      levelText.textContent = levelDbfs !== null ? `${levelDbfs.toFixed(0)} dBFS` : audioOn ? 'No samples yet' : 'Start audio to measure';
      const aboveText =
        above !== null ? `${above.toFixed(0)} dB above noise in ${formatFilter(filterNow)}` : estimated && levelDbfs !== null ? 'Measuring the noise floor' : 'No signal level yet';
      numbers.textContent = `${aboveText} | squelch ${sqlOpen ? 'open' : 'closed'} | volume ${r.volume}/10 | audio ${audioOn ? 'on' : 'off'}`;
      // A mission's transmissions have a known text: its status line and captions come from the station, fed by this engine
      if (mission) return;
      const status = `${engine.source === 'rtlsdr' ? 'USB receiver' : 'Wideband receiver'}. ${audioOn ? (sqlOpen ? 'Audio on.' : 'Audio on, squelch closed.') : 'Audio is off.'}`;
      if (audio.textContent !== status) audio.textContent = status;
      audio.className = 'ham-sdr-audio sdr-live-status is-neutral';
      const text = '(simulated receiver: this signal has no captions)';
      if (lastCaption !== text) {
        caption.textContent = text;
        lastCaption = text;
      }
      caption.classList.add('is-empty');
      repeat.disabled = true;
    });
    const sources = [engineControls?.el].filter((el) => el !== undefined);
    // As in the SignalBench app: the spectrum has the width, and everything that is set stands in one column beside it
    const reception = h(
      'section',
      { class: 'sdr-section', 'data-section': 'reception', 'aria-label': 'Reception now' },
      h('div', { class: 'sdr-audio-row' }, audioLamp, startAudio, repeat),
      audioNote,
      h('div', { class: 'sdr-live-head' }, liveTag, audio),
      numbers,
      h('div', { class: 'ham-sdr-tool-label', text: captionLabel }),
      caption,
      describeRow,
      record,
      readings
    );
    const channels = m.config.channelScan?.receiver === id ? this.channels_(id) : null;
    const side = h(
      'div',
      { class: 'sdr-side' },
      reception,
      ...(channels ? [section('channels', 'Channels', channels)] : []),
      section('audio', 'Sound and gain', sliders),
      section('filter', 'Filter', bws),
      section('display', 'Display', spans, pans, centreTuning, peakRow),
      earlier,
      section('trace', 'Trace and waterfall', traceBox),
      ...(sources.length > 0 ? [section('source', 'Radio source', ...sources)] : [])
    );
    this.el.append(
      h('div', { class: 'sdr-topbar' }, freq, h('div', { class: 'ham-sdr-type-row' }, typed, enter), stepRow, modes, chip('Filter', filterVal), chip('Span', spanVal), level),
      h('div', { class: 'sdr-work' }, h('div', { class: 'sdr-main' }, specHost, overload.onSpectrum, overload.status, waterfallStrip, ribbon.el), side)
    );
    this.spectrum_.mount(specHost, this.ctx_);
    this.spectrumMounted_ = true;
    const r = m.radio(id);
    if (r) for (const s of this.syncs_) s(r, m);
  }
}

const SDR_EMPTY_RECORDED = 'Nothing recorded yet.';

/** Readings in view under "Record reading": enough to compare a start and a few changes */
const READINGS_SHOWN = 8;
const PLACE_WORDS: Readonly<Record<string, string>> = { bench: 'on the bench', sill: 'on the sill', mast: 'on the mast' };

/** How the antenna stood when a reading was taken, as the player set it */
function antennaWords(c: HamMeasurement['context'] = {}): string {
  const words: string[] = [];
  if (c.armACm !== undefined) words.push(c.armACm === c.armBCm ? `${c.armACm} cm arms` : `arms ${c.armACm} and ${c.armBCm} cm`);
  if (c.armACm !== undefined && c.orientation !== undefined) words.push(c.orientation === 'horizontal' ? 'level' : 'upright');
  const place = PLACE_WORDS[String(c.place)];
  if (place) words.push(place);

  return words.join(', ');
}

/** The readings the player took, newest last, so one change can be compared with the next */
function renderReadings(host: HTMLElement, taken: readonly HamMeasurement[]): void {
  const sig = `${taken.length}|${taken.at(-1)?.id ?? ''}`;
  if (host.dataset.sig === sig) return;
  host.dataset.sig = sig;
  host.hidden = taken.length === 0;
  host.replaceChildren(
    ...taken
      .slice(-READINGS_SHOWN)
      .map((x) =>
        h(
          'li',
          {},
          h('strong', { text: `${x.value} dB above noise` }),
          h('span', { text: [`${Number(x.context?.tunedMHz).toFixed(3)} MHz ${x.context?.mode}`, antennaWords(x.context)].filter(Boolean).join(' · ') })
        )
      )
  );
}

/** A part of the side column that its heading folds away; `folded` keeps the choice when the program is built again */
function foldingSection(key: string, label: string, folded: Set<string>, kids: HTMLElement[]): HTMLElement {
  const toggle = h('button', { type: 'button', 'data-testid': `sdr-fold-${key}`, text: label });
  const el = h('section', { class: 'sdr-section', 'data-section': key, 'aria-label': label }, h('div', { class: 'sdr-section-header' }, toggle), ...kids);
  const show = (): void => {
    el.classList.toggle('is-folded', folded.has(key));
    toggle.setAttribute('aria-expanded', String(!folded.has(key)));
  };
  toggle.addEventListener('click', () => {
    if (!folded.delete(key)) folded.add(key);
    show();
  });
  show();

  return el;
}

function placeName(place: number): string {
  if (place >= 1e6) return `${place / 1e6} MHz`;
  if (place >= 1e3) return `${place / 1e3} kHz`;

  return `${place} Hz`;
}
