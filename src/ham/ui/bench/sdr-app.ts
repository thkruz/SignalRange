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

import { sdrEngine } from '@app/sdr/engine/engine-client';
import { wideSpans } from '@app/sdr/engine/engine-math';
import type { HamStationManager } from '../../ham-station-manager';
import type { RadioSettings } from '../../ham-types';
import { buildEngineControls, EngineAudioPort } from '../../hardware/engine-controls';
import { buildRealRadioControls, RealAudioPort } from '../../hardware/real-radio-controls';
import { realReceiver } from '../../hardware/real-receiver';
import { rxTunedHz } from '../../radio/radio-settings';
import { profileOf } from '../../station/station-devices';
import { SpectrumPanel } from '../panels/spectrum-panel';
import { NullSdrAudioPort, type SdrAudioParams, type SdrAudioPort } from '../sdr/sdr-audio-port';
import { digitAt, formatFilter, formatSpan, parseTypedFrequency, stepDigit, sUnits } from '../sdr/sdr-math';
import { bestLive, liveStatus } from '../sdr/sdr-status';
import { voiceTimingOf } from '../sdr/voice-timing';
import type { PanelContext } from '../station-panel';
import { button, emitterLabel, h, isFocused, tid, transcriptList } from '../ui-kit';
import { sdrsOnLaptop } from './bench-scene';

/** Receive filter presets. 500 Hz to 6 kHz and 12.5 to 25 kHz are used by Technician missions; 3 and 9 kHz added for FM experiments */
export const SDR_FILTER_PRESETS = [500, 2400, 3000, 6000, 9000, 12500, 15000, 25000];
/** Display span presets, Hz */
export const SDR_SPAN_PRESETS = [25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_000_000];
/** Digit places shown, in Hz: 100 MHz down to 100 Hz */
const PLACES = [1e8, 1e7, 1e6, 1e5, 1e4, 1e3, 1e2];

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
}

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
  /** The simulated station's audio port, set aside while a real radio supplies the sound */
  private simAudio_: SdrAudioPort | null = null;
  private readonly offReal_: () => void;
  private offEngine_: () => void = () => undefined;

  constructor(ctx: PanelContext, opts: SdrAppOptions = {}) {
    this.ctx_ = ctx;
    this.opts_ = opts;
    this.audio_ = opts.audioPort ?? new NullSdrAudioPort();
    this.el = h('div', { class: 'ham-sdr-app', id: 'ham-sdr-app', 'data-testid': 'ham-sdr-app' });
    this.offReal_ = realReceiver().onChange(() => this.update(this.ctx_.manager));
  }

  /**
   * One receiver owns both the picture and the sound. While the wideband engine runs, sound comes from it; while the
   * prototype's real radio is attached, from that; from the simulated station otherwise. The simulated port is set
   * aside and stopped, never left playing underneath.
   */
  private followRealAudio_(): void {
    const real = realReceiver();
    const engine = sdrEngine();
    const usingEngine = this.audio_ instanceof EngineAudioPort;
    const usingReal = this.audio_ instanceof RealAudioPort;
    if (engine.active && !usingEngine) {
      // Swap first: stopping the simulated port can raise a station update, which comes back through here
      const previous = this.audio_;
      this.audio_ = new EngineAudioPort(engine);
      if (usingReal) {
        previous.dispose();
      } else {
        this.simAudio_ = previous;
        previous.stop?.();
      }
      this.audioStarting_ = false;
      this.audioNote_ = 'Sound comes from the wideband receiver.';

      return;
    }
    if (engine.active) {
      return;
    }
    if (usingEngine) {
      this.audio_ = this.simAudio_ ?? new NullSdrAudioPort();
      this.simAudio_ = null;
      this.audioStarting_ = false;
      this.audioNote_ = '';

      return;
    }
    if (real.radio && !usingReal) {
      // Swap first: stopping the simulated port can raise a station update, which comes back through here
      this.simAudio_ = this.audio_;
      this.audio_ = new RealAudioPort(real);
      this.simAudio_.stop?.();
      this.audioStarting_ = false;
      this.audioNote_ = 'Real radio attached. Press Start audio to listen to it.';
    } else if (!real.radio && usingReal) {
      this.audio_ = this.simAudio_ ?? new NullSdrAudioPort();
      this.simAudio_ = null;
      this.audioStarting_ = false;
      this.audioNote_ = '';
    }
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
    this.offReal_();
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
    const ready = sdr !== null && m.energized(sdr);
    const key = `${this.laptopId_}|${laptop?.powered}|${found.join(',')}|${sdr}|${ready}`;
    if (key !== this.builtFor_) {
      this.builtFor_ = key;
      this.sdrId_ = ready ? sdr : null;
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

  private build_(m: HamStationManager, laptopOn: boolean, sdr: string | null, ready: boolean, found: readonly string[] = []): void {
    this.syncs_ = [];
    if (this.spectrumMounted_) {
      this.spectrum_.dispose();
      this.spectrumMounted_ = false;
    }
    this.el.replaceChildren();
    this.el.classList.remove('sdr-ready');
    const title = h('div', { class: 'sdr-titlebar' }, h('span', { text: 'SkyWatcher SDR v0.9.4 beta' }));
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
    PLACES.forEach((place, i) => {
      if (i === 3) freq.append(h('span', { class: 'ham-sdr-dot', text: '.' }));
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
      digits.push({ place, el: face });
    });
    freq.append(h('span', { class: 'ham-sdr-unit', text: 'MHz' }));
    const typed = h('input', {
      type: 'text',
      inputmode: 'decimal',
      class: 'ham-sdr-type',
      placeholder: 'Type MHz',
      autocomplete: 'off',
      'aria-label': 'Type a frequency (MHz, or add kHz). Enter tunes, Escape cancels.',
    });
    typed.id = tid('ham-sdr', id, 'freq-input');
    typed.setAttribute('data-testid', typed.id);
    const enter = button(
      tid('ham-sdr', id, 'freq-enter'),
      'Tune',
      () => {
        const hz = parseTypedFrequency(typed.value);
        if (hz !== null) {
          tuneTo(hz);
          typed.value = '';
        } else this.ctx_.feedback('Type a frequency in MHz, for example 146.52, or in kHz, for example 146520 kHz.', 'warning');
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
    // Wider spans exist only while the wideband engine runs: a real radio shows what it captures, the simulated one
    // stops at SDR_SPAN_PRESETS. Buttons are rebuilt when the captured band changes and removed when the engine stops.
    let wideKey = '';
    let wideBtns: { hz: number; b: HTMLButtonElement }[] = [];
    const syncWideSpans = (r: RadioSettings): void => {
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
          set({ spanHz: SDR_SPAN_PRESETS[SDR_SPAN_PRESETS.length - 1] });
        }
      }
    };
    const spanVal = h('span', { class: 'sdr-chip-val', 'data-testid': tid('ham-sdr', id, 'span-readout') });
    const pans = h(
      'div',
      { class: 'ham-sdr-toolbar sdr-pan', role: 'group', 'aria-label': 'Move the view' },
      button(tid('ham-sdr', id, 'pan-down'), '< Pan', () => spectrum.pan(-(this.ctx_.manager.radio(id)?.spanHz ?? 0) / 4), 'ham-sdr-tool', 'Pan the view down in frequency'),
      button(tid('ham-sdr', id, 'centre'), 'Centre', () => spectrum.centre(), 'ham-sdr-tool', 'Centre the view on the tuned frequency'),
      button(tid('ham-sdr', id, 'pan-up'), 'Pan >', () => spectrum.pan((this.ctx_.manager.radio(id)?.spanHz ?? 0) / 4), 'ham-sdr-tool', 'Pan the view up in frequency')
    );
    const ctBox = h('input', { type: 'checkbox', class: 'sdr-check', id: tid('ham-sdr', id, 'centre-tuning'), 'data-testid': tid('ham-sdr', id, 'centre-tuning') });
    ctBox.checked = this.centreTuning_;
    ctBox.addEventListener('change', () => {
      this.centreTuning_ = ctBox.checked;
      spectrum.centreTuning = ctBox.checked;
      if (ctBox.checked) spectrum.centre();
    });
    const centreTuning = h('label', { class: 'sdr-check-row', for: ctBox.id }, ctBox, h('span', { text: 'Keep tuned frequency centred' }));
    this.syncs_.push((r) => {
      const shown = spectrum.shownFilterHz(r);
      for (const x of modeBtns) {
        x.b.classList.toggle('is-active', x.mode === r.mode);
        x.b.setAttribute('aria-pressed', String(x.mode === r.mode));
      }
      for (const x of bwBtns) {
        // On a real radio, broadcast FM is received wide whatever the narrow filter says: no preset is the one in use
        const inUse = x.hz === r.filterHz && shown === r.filterHz;
        x.b.classList.toggle('is-active', inUse);
        x.b.setAttribute('aria-pressed', String(inUse));
        x.b.disabled = shown !== r.filterHz;
      }
      syncWideSpans(r);
      for (const x of [...spanBtns, ...wideBtns]) {
        x.b.classList.toggle('is-active', x.hz === r.spanHz);
        x.b.setAttribute('aria-pressed', String(x.hz === r.spanHz));
      }
      filterVal.textContent = shown === r.filterHz ? formatFilter(shown) : `${formatFilter(shown)} (broadcast FM)`;
      spanVal.textContent = formatSpan(r.spanHz);
    });

    // --- Sliders (apply while dragging, so the speaker line follows the thumb)
    const slider = (key: string, label: string, min: number, max: number, read: (r: RadioSettings) => number, write: (v: number) => Partial<RadioSettings>): HTMLElement => {
      const i = h('input', { type: 'range', class: 'form-range', min, max, step: 1, 'aria-label': label });
      i.id = tid('ham-sdr', id, key);
      i.setAttribute('data-testid', i.id);
      const val = h('span', { class: 'ham-sdr-slider-val font-monospace' });
      const fmt = (v: number): string => {
        if (min < 0) return `${v} dB`;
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
    const sliders = h(
      'div',
      { class: 'ham-sdr-sliders' },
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
      slider(
        'gain',
        'RF gain',
        -20,
        60,
        (r) => r.rfGainDb,
        (v) => ({ rfGainDb: v })
      )
    );

    // --- Signal meter (top bar)
    const levelBar = h('div', { class: 'ham-sdr-level-fill' });
    const levelText = h('span', { class: 'sdr-level-text font-monospace' });
    const level = h(
      'div',
      { class: 'ham-sdr-level', 'data-testid': tid('ham-sdr', id, 'level'), 'aria-live': 'off' },
      h('span', { class: 'ham-sdr-tool-label', text: 'Signal' }),
      h('div', { class: 'ham-sdr-level-track' }, levelBar),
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
    const liveTag = h('span', { class: 'sdr-live-tag', text: 'LIVE' });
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
      const st = liveStatus(r, live, (e) => emitterLabel(mm, e), {
        sourceCaptions,
        betweenRepeats: this.audio_.betweenRepeats?.() ?? false,
        describe,
        audio: canPlay ? (audioOn ? 'on' : 'off') : undefined,
      });
      const best = bestLive(live);
      if (audio.textContent !== st.text) audio.textContent = st.text;
      audio.className = `ham-sdr-audio sdr-live-status is-${st.tone}`;
      // Antenna input open: the meter shows the receiver's own noise in the filter (what the trace shows), labelled, not a signal
      const input = mm.receiverInput(id);
      const open = input !== null && !input.antennaConnected && !best;
      const level = open ? input.floorDbm : best ? (best.meterDbm ?? best.rssiDbm) : null;
      const pct = level !== null ? Math.max(2, Math.min(100, ((level + 140) / 90) * 100)) : 2;
      levelBar.style.width = `${pct}%`;
      levelText.textContent = open ? `No antenna | noise ${input.floorDbm.toFixed(0)} dBm` : level !== null ? `${sUnits(level)} ${level.toFixed(0)} dBm` : 'S0 noise';
      const sqlOpen = live.some((x) => x.squelchOpen) || r.squelch === 0 || r.monitor;
      numbers.textContent = `${best ? `SNR ${best.snrDb.toFixed(0)} dB in ${formatFilter(r.filterHz)}` : 'No signal'} | squelch ${sqlOpen ? 'open' : 'closed'} | volume ${r.volume}/10${canPlay ? ` | audio ${audioOn ? 'on' : 'off'}` : ''}`;
      const heard = st.best?.audible ? st.best : null;
      const cue = this.audio_.captionAt();
      const fallback = !sourceCaptions && heard ? heard.liveText || '(no words recovered)' : sqlOpen ? '(hiss)' : '(silence)';
      const text = cue ?? fallback;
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
    this.syncs_.push((_r, mm) => {
      const describe = this.opts_.descriptions ? this.opts_.descriptions.get() : this.describe_;
      if (this.opts_.history === 'recorded') this.renderRecorded_(heard, describe);
      else transcriptList(mm, heard, 'Nothing recorded yet.', { historical: true, percent: describe });
    });

    // --- Layout
    const specHost = h('div', { class: 'ham-sdr-spectrum' });
    const chip = (label: string, val: HTMLElement): HTMLElement => h('div', { class: 'sdr-chip' }, h('span', { class: 'ham-sdr-tool-label', text: label }), val);
    const section = (label: string, ...kids: HTMLElement[]): HTMLElement =>
      h('section', { class: 'sdr-section', 'aria-label': label }, h('div', { class: 'sdr-section-header', text: label }), ...kids);
    const real = realReceiver();
    const engine = sdrEngine();
    this.spectrum_.measured = real;
    const realRadio = buildRealRadioControls(real, { tunedHz, say: (msg, kind) => this.ctx_.feedback(msg, kind) });
    const engineControls = buildEngineControls(engine, {
      tunedHz,
      view: () => {
        const r = this.ctx_.manager.radio(id);

        return r ? SpectrumPanel.viewOf(r) : { centerHz: tunedHz(), spanHz: 200_000 };
      },
      say: (msg, kind) => this.ctx_.feedback(msg, kind),
    });
    this.offEngine_ = engine.onChange(() => this.update(this.ctx_.manager));
    this.syncs_.push((r) => {
      // The wideband engine, while it runs, is the picture; otherwise the prototype receiver (or the simulation) is
      this.spectrum_.measured = engine.active ? engine : real;
      engineControls.sync();
      this.followRealAudio_();
      realRadio.sync();
      if (!real.radio) return;
      // A real radio is attached: the meter, the status line and the numbers describe it, not the simulated station
      const lv = real.level();
      const audioOn = real.audioRunning;
      const above = lv ? lv.channelDbfs - lv.noiseDbfs : null;
      levelBar.style.width = `${lv ? Math.max(2, Math.min(100, ((lv.channelDbfs + 100) / 100) * 100)) : 2}%`;
      levelText.textContent = lv ? `${lv.channelDbfs.toFixed(0)} dBFS` : 'No samples yet';
      const status = `Real radio. ${audioOn ? (real.squelchOpen ? 'Audio on.' : 'Audio on, squelch closed.') : 'Audio is off.'}`;
      if (audio.textContent !== status) audio.textContent = status;
      audio.className = 'ham-sdr-audio sdr-live-status is-neutral';
      numbers.textContent = `${above !== null ? `${above.toFixed(0)} dB above noise in ${formatFilter(this.spectrum_.shownFilterHz(r))}` : 'No signal level yet'} | squelch ${real.squelchOpen ? 'open' : 'closed'} | volume ${r.volume}/10 | audio ${audioOn ? 'on' : 'off'}`;
      const text = '(live reception: no captions for a real radio)';
      if (lastCaption !== text) {
        caption.textContent = text;
        lastCaption = text;
      }
      caption.classList.add('is-empty');
      repeat.disabled = true;
    });
    const left = h(
      'div',
      { class: 'sdr-side' },
      section('RADIO SOURCE', realRadio.el, engineControls.el),
      section('RECEIVE FILTER', bws),
      section('DISPLAY', spans, pans, centreTuning),
      section('AUDIO / RF', sliders)
    );
    const right = h(
      'div',
      { class: 'sdr-rx' },
      section(
        'RECEPTION NOW',
        h('div', { class: 'sdr-live-head' }, liveTag, audio),
        numbers,
        h('div', { class: 'ham-sdr-tool-label', text: captionLabel }),
        caption,
        h('div', { class: 'sdr-audio-row' }, audioLamp, startAudio, repeat),
        audioNote,
        describeRow
      ),
      h(
        'section',
        { class: 'sdr-section sdr-earlier', 'aria-label': 'Heard earlier' },
        h('div', { class: 'sdr-section-header', text: 'HEARD EARLIER (RECORDED)' }),
        h('div', {
          class: 'sdr-earlier-note',
          text: this.opts_.history === 'recorded' ? 'Only readings you record appear here.' : 'Best copy so far of each transmission. Not what the receiver hears now.',
        }),
        heard,
        record
      )
    );
    this.el.append(
      h('div', { class: 'sdr-topbar' }, freq, h('div', { class: 'ham-sdr-type-row' }, typed, enter), modes, chip('Filter', filterVal), chip('Span', spanVal), level),
      h('div', { class: 'sdr-work' }, left, h('div', { class: 'sdr-main' }, specHost), right)
    );
    this.spectrum_.mount(specHost, this.ctx_);
    this.spectrumMounted_ = true;
    const r = m.radio(id);
    if (r) for (const s of this.syncs_) s(r, m);
  }
}

const SDR_EMPTY_RECORDED = 'Nothing recorded yet.';

function placeName(place: number): string {
  if (place >= 1e6) return `${place / 1e6} MHz`;
  if (place >= 1e3) return `${place / 1e3} kHz`;

  return `${place} Hz`;
}
