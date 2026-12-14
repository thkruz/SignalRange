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

import type { HamStationManager } from '../../ham-station-manager';
import type { RadioSettings } from '../../ham-types';
import { rxTunedHz } from '../../radio/radio-settings';
import { profileOf } from '../../station/station-devices';
import { SpectrumPanel } from '../panels/spectrum-panel';
import { NullSdrAudioPort, type SdrAudioPort } from '../sdr/sdr-audio-port';
import { digitAt, formatFilter, formatSpan, parseTypedFrequency, stepDigit, sUnits } from '../sdr/sdr-math';
import { bestLive, liveStatus } from '../sdr/sdr-status';
import { voiceTimingOf } from '../sdr/voice-timing';
import type { PanelContext } from '../station-panel';
import { button, emitterLabel, h, isFocused, tid, transcriptList } from '../ui-kit';
import { sdrOnLaptop } from './bench-scene';

/** Receive filter presets. 500 Hz to 6 kHz and 12.5 to 25 kHz are used by Technician missions; 3 and 9 kHz added for FM experiments */
export const SDR_FILTER_PRESETS = [500, 2400, 3000, 6000, 9000, 12500, 15000, 25000];
/** Display span presets, Hz */
export const SDR_SPAN_PRESETS = [25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_000_000];
/** Digit places shown, in Hz: 100 MHz down to 100 Hz */
const PLACES = [1e8, 1e7, 1e6, 1e5, 1e4, 1e3, 1e2];

export interface SdrAppOptions {
  audioPort?: SdrAudioPort;
}

export class SdrApp {
  readonly el: HTMLElement;
  private readonly ctx_: PanelContext;
  private laptopId_ = '';
  private sdrId_: string | null = null;
  private builtFor_ = '';
  private spectrum_ = new SpectrumPanel();
  private spectrumMounted_ = false;
  private centreTuning_ = false;
  private audio_: SdrAudioPort;
  private audioNote_ = '';
  /** Start pressed and the port has not answered yet (the button already reads "Stop audio") */
  private audioStarting_ = false;
  private syncs_: ((r: RadioSettings, m: HamStationManager) => void)[] = [];

  constructor(ctx: PanelContext, opts: SdrAppOptions = {}) {
    this.ctx_ = ctx;
    this.audio_ = opts.audioPort ?? new NullSdrAudioPort();
    this.el = h('div', { class: 'ham-sdr-app', id: 'ham-sdr-app', 'data-testid': 'ham-sdr-app' });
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

  show(laptopId: string): void {
    this.laptopId_ = laptopId;
    this.update(this.ctx_.manager);
  }

  dispose(): void {
    this.spectrum_.dispose();
    this.audio_.dispose();
    this.el.remove();
  }

  update(m: HamStationManager): void {
    const laptop = m.device(this.laptopId_);
    const sdr = laptop?.powered ? sdrOnLaptop(m, this.laptopId_) : null;
    const ready = sdr !== null && m.energized(sdr);
    const key = `${this.laptopId_}|${laptop?.powered}|${sdr}|${ready}`;
    if (key !== this.builtFor_) {
      this.builtFor_ = key;
      this.sdrId_ = ready ? sdr : null;
      this.build_(m, laptop?.powered ?? false, sdr, ready);
    }
    if (this.sdrId_) {
      const r = m.radio(this.sdrId_);
      if (r) for (const s of this.syncs_) s(r, m);
      if (this.spectrumMounted_) this.spectrum_.update(m);
    }
  }

  private build_(m: HamStationManager, laptopOn: boolean, sdr: string | null, ready: boolean): void {
    this.syncs_ = [];
    if (this.spectrumMounted_) {
      this.spectrum_.dispose();
      this.spectrumMounted_ = false;
    }
    this.el.replaceChildren();
    this.el.classList.remove('sdr-ready');
    const title = h('div', { class: 'sdr-titlebar' }, h('span', { text: 'SkyWatcher SDR v0.9.4 beta' }));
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
      for (const x of modeBtns) {
        x.b.classList.toggle('is-active', x.mode === r.mode);
        x.b.setAttribute('aria-pressed', String(x.mode === r.mode));
      }
      for (const x of bwBtns) {
        x.b.classList.toggle('is-active', x.hz === r.filterHz);
        x.b.setAttribute('aria-pressed', String(x.hz === r.filterHz));
      }
      for (const x of spanBtns) {
        x.b.classList.toggle('is-active', x.hz === r.spanHz);
        x.b.setAttribute('aria-pressed', String(x.hz === r.spanHz));
      }
      filterVal.textContent = formatFilter(r.filterHz);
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
    const caption = h('div', { class: 'sdr-caption', 'data-testid': tid('ham-sdr', id, 'caption'), 'aria-live': 'polite', 'aria-label': 'Live caption' });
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
    this.syncs_.push((r, mm) => {
      const live = mm.liveReception(id);
      const st = liveStatus(r, live, (e) => emitterLabel(mm, e), { betweenRepeats: this.audio_.betweenRepeats?.() ?? false });
      const best = bestLive(live);
      if (audio.textContent !== st.text) audio.textContent = st.text;
      audio.className = `ham-sdr-audio sdr-live-status is-${st.tone}`;
      const pct = best ? Math.max(2, Math.min(100, ((best.rssiDbm + 140) / 90) * 100)) : 2;
      levelBar.style.width = `${pct}%`;
      levelText.textContent = best ? `${sUnits(best.rssiDbm)} ${best.rssiDbm.toFixed(0)} dBm` : 'S0 noise';
      const sqlOpen = live.some((x) => x.squelchOpen) || r.squelch === 0 || r.monitor;
      numbers.textContent = `${best ? `SNR ${best.snrDb.toFixed(0)} dB in ${formatFilter(r.filterHz)}` : 'No signal'} | squelch ${sqlOpen ? 'open' : 'closed'} | volume ${r.volume}/10`;
      const heard = st.best?.audible ? st.best : null;
      const text = this.audio_.captionAt() ?? (heard?.liveText ? heard.liveText : heard ? '(no words recovered)' : sqlOpen ? '(hiss)' : '(silence)');
      if (text !== lastCaption) {
        caption.textContent = text;
        lastCaption = text;
      }
      caption.classList.toggle('is-empty', !heard?.liveText);
      if (this.audio_.running && !this.audioNote_) {
        this.audioNote_ = 'Audio on.';
      }
      audioNote.textContent = this.audioNote_;
      repeat.disabled = !this.audio_.running;
      syncAudioButton();
      this.audio_.setParams({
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
      });
    });

    const record = button(
      tid('ham-sdr', id, 'record'),
      'Record reading',
      () => {
        const best = bestLive(this.ctx_.manager.liveReception(id));
        this.ctx_.act({ type: 'rx.record', deviceId: id, emitterId: best?.emissionId.split('#')[0] });
      },
      'ham-sdr-tool',
      'Record a signal reading'
    );
    const heard = h('div', { class: 'ham-sdr-heard', 'data-testid': tid('ham-sdr', id, 'heard') });
    this.syncs_.push((_r, mm) => transcriptList(mm, heard, 'Nothing recorded yet.', { historical: true }));

    // --- Layout
    const specHost = h('div', { class: 'ham-sdr-spectrum' });
    const chip = (label: string, val: HTMLElement): HTMLElement => h('div', { class: 'sdr-chip' }, h('span', { class: 'ham-sdr-tool-label', text: label }), val);
    const section = (label: string, ...kids: HTMLElement[]): HTMLElement =>
      h('section', { class: 'sdr-section', 'aria-label': label }, h('div', { class: 'sdr-section-header', text: label }), ...kids);
    const left = h('div', { class: 'sdr-side' }, section('RECEIVE FILTER', bws), section('DISPLAY', spans, pans, centreTuning), section('AUDIO / RF', sliders));
    const right = h(
      'div',
      { class: 'sdr-rx' },
      section(
        'RECEPTION NOW',
        h('div', { class: 'sdr-live-head' }, liveTag, audio),
        numbers,
        h('div', { class: 'ham-sdr-tool-label', text: 'Live caption' }),
        caption,
        h('div', { class: 'sdr-audio-row' }, startAudio, repeat),
        audioNote
      ),
      h(
        'section',
        { class: 'sdr-section sdr-earlier', 'aria-label': 'Heard earlier' },
        h('div', { class: 'sdr-section-header', text: 'HEARD EARLIER (RECORDED)' }),
        h('div', { class: 'sdr-earlier-note', text: 'Best copy so far of each transmission. Not what the receiver hears now.' }),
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

function placeName(place: number): string {
  if (place >= 1e6) return `${place / 1e6} MHz`;
  if (place >= 1e3) return `${place / 1e3} kHz`;

  return `${place} Hz`;
}
