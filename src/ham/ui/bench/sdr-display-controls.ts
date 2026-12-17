/**
 * @file sdr-display-controls - Trace and waterfall controls of the SDR program window
 * @description Reference level, range, auto range, waterfall contrast and speed, colour map, pause, and the trace modes
 * (live, average, max hold, min hold, clear). The settings live in `this.settings` so they survive a rebuilt window;
 * every change goes to the spectrum panel at once. Inputs being edited are not overwritten by `sync()`.
 */
import type { SpectrumPanel } from '../panels/spectrum-panel';
import {
  AVERAGE_LIMITS,
  COLOUR_MAPS,
  CONTRAST_LIMITS,
  type ColourMapId,
  clamp,
  DEFAULT_DISPLAY,
  type DisplaySettings,
  RANGE_LIMITS,
  REF_LIMITS,
  SPEED_LIMITS,
  type TraceMode,
} from '../sdr/display-controls';
import { button, h, isFocused, tid } from '../ui-kit';

const TRACE_MODES: ReadonlyArray<{ id: TraceMode; label: string }> = [
  { id: 'live', label: 'Live' },
  { id: 'average', label: 'Average' },
  { id: 'max', label: 'Max hold' },
  { id: 'min', label: 'Min hold' },
];

export class SdrDisplayControls {
  /** Kept by the owner between rebuilds of the window */
  constructor(
    private readonly id: string,
    private readonly spectrum: SpectrumPanel,
    readonly settings: DisplaySettings = { ...DEFAULT_DISPLAY }
  ) {
    spectrum.setDisplay(settings);
  }

  private readonly syncs_: Array<() => void> = [];

  /** Re-read every control from the settings (skips the one being edited) */
  sync(): void {
    for (const s of this.syncs_) {
      s();
    }
  }

  private apply_(patch: Partial<DisplaySettings>): void {
    Object.assign(this.settings, patch);
    this.spectrum.setDisplay(patch);
    this.sync();
  }

  private num_(
    key: string,
    label: string,
    unit: string,
    min: number,
    max: number,
    step: number,
    read: () => number,
    write: (v: number) => void,
    disabled?: () => boolean
  ): HTMLElement {
    const input = h('input', { type: 'number', class: 'sdr-num', min, max, step, id: tid('ham-sdr', this.id, key), 'data-testid': tid('ham-sdr', this.id, key) });
    const commit = (): void => {
      const v = Number(input.value);
      if (input.value !== '' && Number.isFinite(v)) {
        write(clamp(v, min, max));
      }
    };
    input.addEventListener('input', commit);
    input.addEventListener('change', () => {
      commit();
      input.value = String(read());
    });
    this.syncs_.push(() => {
      if (!isFocused(input)) {
        input.value = String(Math.round(read() * 100) / 100);
      }
      input.disabled = disabled?.() ?? false;
    });

    return h('label', { class: 'sdr-num-row', for: input.id }, h('span', { class: 'ham-sdr-tool-label', text: label }), input, h('span', { class: 'sdr-num-unit', text: unit }));
  }

  private slider_(key: string, label: string, min: number, max: number, step: number, read: () => number, write: (v: number) => void, fmt: (v: number) => string): HTMLElement {
    const i = h('input', {
      type: 'range',
      class: 'form-range',
      min,
      max,
      step,
      'aria-label': label,
      id: tid('ham-sdr', this.id, key),
      'data-testid': tid('ham-sdr', this.id, key),
    });
    const val = h('span', { class: 'ham-sdr-slider-val font-monospace' });
    i.addEventListener('input', () => write(Number(i.value)));
    this.syncs_.push(() => {
      if (!isFocused(i)) {
        i.value = String(read());
      }
      val.textContent = fmt(read());
    });

    return h('label', { class: 'ham-sdr-slider', for: i.id }, h('span', { class: 'ham-sdr-slider-head' }, h('span', { class: 'ham-sdr-tool-label', text: label }), val), i);
  }

  build(): HTMLElement {
    const s = this.settings;
    const id = this.id;

    // Trace mode buttons
    const modeBtns = TRACE_MODES.map((m) => ({
      m,
      b: button(tid('ham-sdr', id, 'trace', m.id), m.label, () => this.apply_({ traceMode: m.id }), 'ham-sdr-tool', `Trace mode: ${m.label}`),
    }));
    const modes = h('div', { class: 'ham-sdr-toolbar sdr-presets', role: 'group', 'aria-label': 'Trace mode' }, ...modeBtns.map((x) => x.b));
    const clear = button(tid('ham-sdr', id, 'trace-clear'), 'Clear', () => this.spectrum.clearTrace(), 'ham-sdr-tool', 'Clear the average and the held trace');
    const avg = this.num_(
      'avg-count',
      'Avg of',
      'frames',
      AVERAGE_LIMITS.min,
      AVERAGE_LIMITS.max,
      1,
      () => s.averageCount,
      (v) => this.apply_({ averageCount: Math.round(v) }),
      () => s.traceMode !== 'average'
    );
    this.syncs_.push(() => {
      for (const x of modeBtns) {
        x.b.classList.toggle('is-active', x.m.id === s.traceMode);
        x.b.setAttribute('aria-pressed', String(x.m.id === s.traceMode));
      }
    });

    // Scale
    const autoBox = h('input', { type: 'checkbox', class: 'sdr-check', id: tid('ham-sdr', id, 'auto-range'), 'data-testid': tid('ham-sdr', id, 'auto-range') });
    autoBox.addEventListener('change', () => {
      if (!autoBox.checked && s.autoRange) {
        // Start the manual scale where auto range had it, so the picture does not jump
        this.apply_({ autoRange: false, ...this.spectrum.autoFrame() });
      } else {
        this.apply_({ autoRange: autoBox.checked });
      }
    });
    this.syncs_.push(() => {
      autoBox.checked = s.autoRange;
    });
    const auto = h('label', { class: 'sdr-check-row', for: autoBox.id }, autoBox, h('span', { text: 'Auto range' }));
    const ref = this.num_(
      'ref-level',
      'Ref',
      'dB',
      REF_LIMITS.min,
      REF_LIMITS.max,
      5,
      () => s.refDb,
      (v) => this.apply_({ refDb: v }),
      () => s.autoRange
    );
    const range = this.num_(
      'range-db',
      'Range',
      'dB',
      RANGE_LIMITS.min,
      RANGE_LIMITS.max,
      5,
      () => s.rangeDb,
      (v) => this.apply_({ rangeDb: v }),
      () => s.autoRange
    );

    // Waterfall
    const contrast = this.slider_(
      'contrast',
      'Contrast',
      Math.round(CONTRAST_LIMITS.min * 100),
      Math.round(CONTRAST_LIMITS.max * 100),
      5,
      () => Math.round(s.contrast * 100),
      (v) => this.apply_({ contrast: v / 100 }),
      (v) => `${v} %`
    );
    const speed = this.slider_(
      'wf-speed',
      'Waterfall speed',
      Math.round(SPEED_LIMITS.min * 100),
      Math.round(SPEED_LIMITS.max * 100),
      10,
      () => Math.round(s.speed * 100),
      (v) => this.apply_({ speed: v / 100 }),
      (v) => `${v} %`
    );
    const root = h(
      'div',
      { class: 'sdr-display-controls', 'data-testid': tid('ham-sdr', id, 'display-controls') },
      h('div', { class: 'sdr-btn-row' }, modes, clear),
      avg,
      auto,
      h('div', { class: 'sdr-num-pair' }, ref, range),
      contrast,
      speed
    );
    this.sync();

    return root;
  }

  /**
   * Colour map and Pause on a strip under the waterfall, so both stay in reach at 1366 x 768 where the left column
   * (radio source, filters, display) pushes the trace section below the fold. Same test ids as before.
   */
  buildQuick(): HTMLElement {
    const id = this.id;
    const map = h('select', { class: 'sdr-select', 'aria-label': 'Colour map', id: tid('ham-sdr', id, 'colour-map'), 'data-testid': tid('ham-sdr', id, 'colour-map') });
    for (const c of COLOUR_MAPS) {
      map.append(h('option', { value: c.id, text: c.label }));
    }
    map.addEventListener('change', () => this.apply_({ colourMap: map.value as ColourMapId }));
    this.syncs_.push(() => {
      if (!isFocused(map)) {
        map.value = this.settings.colourMap;
      }
    });
    const s = this.settings;
    const pause = button(tid('ham-sdr', id, 'display-pause'), 'Pause', () => this.apply_({ paused: !s.paused }), 'ham-sdr-tool', 'Freeze the trace and the waterfall');
    this.syncs_.push(() => {
      pause.textContent = s.paused ? 'Resume' : 'Pause';
      pause.setAttribute('aria-pressed', String(s.paused));
      pause.setAttribute('aria-label', s.paused ? 'Resume the trace and waterfall' : 'Pause the trace and waterfall');
      pause.classList.toggle('is-active', s.paused);
    });
    const root = h('div', { class: 'sdr-wf-strip' }, h('label', { class: 'sdr-num-row', for: map.id }, h('span', { class: 'ham-sdr-tool-label', text: 'Colour map' }), map), pause);
    this.sync();

    return root;
  }
}
