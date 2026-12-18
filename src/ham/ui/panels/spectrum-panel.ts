/**
 * @file spectrum-panel - SDR spectrum trace and waterfall, the main workspace of the SignalBench receiver
 * @description Shows `manager.spectrum(deviceId)` (the simulated mean power per bin, one measurement per tick) the
 * way an SDR program does: a display synthesiser (sdr/spectrum-synth.ts) draws a fresh FFT power estimate about 30
 * times a second, the trace is lightly averaged, and the waterfall scrolls about 20 rows a second. Voice FM widens
 * and flickers with syllables and collapses to a carrier in pauses. Rendering runs on `Events.DRAW`, pauses with the
 * simulation and when the panel is hidden, and drops to 4 frames a second for reduced motion. The receive passband
 * is shaded around the VFO line. Direct manipulation, as in common SDR programs:
 * - click the spectrum or waterfall to tune there (snapped to the channel raster), drag the passband to move the VFO;
 * - drag a passband edge to change the receive filter width;
 * - drag the frequency scale to pan the observed range; the mouse wheel over the display tunes by one snap step.
 * Tuning stays inside the displayed span: the display centre (`RadioSettings.displayCenterHz`) stays put and the signals
 * stay still while the passband moves; tuning past an edge re-centres. Waterfall history survives tuning, filter,
 * volume and squelch changes; it shifts sideways on a pan (columns scrolling in stay blank) and clears on a span change.
 * Keyboard (canvas focused): Left/Right tune 1 kHz (Shift: 10 kHz), Up/Down widen/narrow the filter, PageUp/PageDown pan,
 * Home re-centres on the VFO.
 * Test ids: ham-spectrum-<dev>-canvas, ham-spectrum-<dev>-readout, ham-spectrum-select.
 * Canvas data: center-hz, span-hz, filter-hz, tuned-hz, rows (waterfall rows held), and once a second fps,
 * rows-per-s and frame-ms (measured display rate and paint time) and measured-peak-hz (frequency of the strongest
 * display bin while a measured source is drawn).
 * Mounted only by the SDR app (bench/sdr-app.ts).
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import type { BreakMark, MeasuredSource } from '@app/sdr/engine/engine-client';
import { type PauseReason, SimClock } from '@app/simulation/sim-clock';
import type { HamStationManager } from '../../ham-station-manager';
import type { RadioSettings } from '../../ham-types';
import { dbmToMw } from '../../radio/db-convert';
import { rxTunedHz } from '../../radio/radio-settings';
import { SPECTRUM_DEFAULT_BINS, spectrumFloorDbm, spectrumRbwHz } from '../../radio/spectrum-bins';
import {
  buildLut,
  type ColourMapId,
  DEFAULT_DISPLAY,
  type DisplaySettings,
  manualFromAuto,
  rowDebtAfter,
  SPEED_LIMITS,
  TraceModes,
  traceScale,
  waterfallWindow,
} from '../sdr/display-controls';
import {
  centreAfterTune,
  filterFromEdgeDrag,
  formatAge,
  formatCursorFrequency,
  formatFilter,
  formatMHz,
  formatSpan,
  gridStepHz,
  hitTest,
  hzToX,
  levelAt,
  passbandEdges,
  pointerHz,
  rowAgeS,
  type SdrGrab,
  type SdrView,
  type SidebandSide,
  sidebandOf,
  snapHz,
  xToHz,
} from '../sdr/sdr-math';
import {
  buildDisplayMean,
  cueSpeaking,
  DISPLAY_AVERAGING,
  DISPLAY_OVERSAMPLE,
  genericSpeaking,
  panShiftBins,
  REDUCED_MOTION_FPS,
  Rng,
  SPECTRUM_FPS,
  SpectrumSynth,
  simSignalFromRow,
  speechEnvelope,
  type VoiceSignal,
  WATERFALL_ROWS_PER_S,
} from '../sdr/spectrum-synth';
import type { VoiceTiming } from '../sdr/voice-timing';
import { WATERFALL_BLANK, WaterfallRaster, waterfallRgb } from '../sdr/waterfall-raster';
import type { PanelContext, StationPanel } from '../station-panel';
import { h, Rebuilder, select, tid } from '../ui-kit';

const LUTS = new Map<ColourMapId, Uint32Array>();
function lutFor(map: ColourMapId): Uint32Array {
  let l = LUTS.get(map);
  if (!l) {
    l = buildLut(map);
    LUTS.set(map, l);
  }

  return l;
}

/** Spacing of the dB grid lines for a trace range */
function dbGridStep(rangeDb: number): number {
  return rangeDb <= 45 ? 5 : rangeDb <= 90 ? 10 : 20;
}
const SCALE_H = 20;
/** Waterfall rows kept (one row per CSS pixel line) */
const WF_CAPACITY = 720;
/** Peak hold decay, dB per frame */
const PEAK_DECAY_DB = 0.15;
const PAUSE_REASONS: readonly PauseReason[] = ['scenario', 'quiz', 'hidden', 'loading', 'menu'];

/** Waterfall mark colour per cause of a stream break: red for loss the radio reported, amber for loss here, grey for a retune */
const BREAK_COLOURS: Record<string, string> = {
  'hardware-overrun': '#ff5a4d',
  disconnect: '#ff5a4d',
  'application-loss': '#ffb000',
  transport: '#ffb000',
  'source-stall': '#ffb000',
  retune: '#9fb1c4',
  'rate-change': '#9fb1c4',
};

/** Colour of a dBm value on the waterfall map between `lo` and `hi` */
export function spectrumColor(dbm: number, lo = -130, hi = -50): [number, number, number] {
  return waterfallRgb(dbm, lo, hi);
}

/** Snap step for click and drag tuning: the 2.5 kHz channel raster for FM and AM, 100 Hz otherwise */
export function tuneSnapHz(mode: string): number {
  return mode === 'FM' || mode === 'AM' || mode === 'PKT' ? 2500 : 100;
}

interface Drag {
  grab: SdrGrab | 'pan';
  startX: number;
  /** Hz under the pointer at the start minus the VFO (keeps the grab point under the pointer) */
  offsetHz: number;
  startCenterHz: number;
  moved: boolean;
}

/** Display state that outlives a rebuilt panel (bench round trip): synthesiser and waterfall */
interface SdrDisplay {
  deviceId: string;
  synth: SpectrumSynth;
  raster: WaterfallRaster;
  view: SdrView | null;
}

/** Display of the last disposed panel per station, so a rebuilt panel (bench round trip) keeps its waterfall */
const keptDisplay_ = new WeakMap<HamStationManager, SdrDisplay>();

function newDisplay(deviceId: string, bins: number): SdrDisplay {
  return { deviceId, synth: new SpectrumSynth(bins, (Math.random() * 0xffffffff) >>> 0), raster: new WaterfallRaster(bins, WF_CAPACITY), view: null };
}

export class SpectrumPanel implements StationPanel {
  readonly id = 'spectrum';
  readonly title = 'Spectrum & waterfall';
  /** Keep the VFO in the middle of the display (re-centre on every retune) instead of tuning inside the span */
  centreTuning = false;
  /** Hold the highest trace level per bin (decaying) */
  peakHold = false;
  /** Scale, waterfall and trace-mode settings (the SDR program's display controls) */
  display: DisplaySettings = { ...DEFAULT_DISPLAY };
  private modes_: TraceModes | null = null;
  private lutRaster_: WaterfallRaster | null = null;
  private lutMap_: ColourMapId | null = null;
  /** Trace drawn this frame (the synthesiser's trace, or the mode-processed one) */
  private shown_: Float32Array | null = null;
  /** dB span of the trace scale in force (cursor read-out uses it) */
  private traceRange_ = 70;
  private traceAdvanced_ = false;
  /** Tuning step for click and drag snapping, Hz; null keeps the mode's own raster (`tuneSnapHz`) */
  stepHz: number | null = null;
  /** Speech timing of the voice transmission being listened to (from the audio port), when known */
  voiceSource: (() => VoiceTiming | null) | null = null;
  /**
   * A real receiver. While it has a radio attached the display draws its measured spectrum in place of the simulated
   * one, and it is kept tuned to this display. Levels are then dBFS (relative to the converter's full scale).
   */
  measured: MeasuredSource | null = null;
  /**
   * Set by a program that offers the simulated radio while no radio is running: the display then shows what SDR software
   * shows with its radio stopped (the last measured frame frozen and dimmed, or an empty graticule, and this message)
   * instead of the modelled picture. Null draws as before (a scenario without the simulated radio).
   */
  stopped: { title: string; hint: string } | null = null;
  /** The last picture the display drew was a measured one that is still held (frozen) */
  private frozen_ = false;
  private stoppedWas_ = false;
  private measuredSeq_ = -1;
  private measuredPeakHz_ = 0;
  private measuredWas_ = false;
  /** When each measured waterfall row was drawn (ms since the epoch), newest first, and the stream breaks to mark on them */
  private rowTimes_: number[] = [];
  private breakMarks_: BreakMark[] = [];
  /** Called after each draw with the time it took from the last control change, ms (latency probe) */
  onPaint: ((ms: number) => void) | null = null;
  private ctx_!: PanelContext;
  private root_: HTMLElement | null = null;
  private body_!: HTMLElement;
  private rebuild_ = new Rebuilder();
  private selected_ = '';
  private canvas_: HTMLCanvasElement | null = null;
  private readout_: HTMLElement | null = null;
  private display_: SdrDisplay | null = null;
  private drag_: Drag | null = null;
  private pending_: Partial<RadioSettings> | null = null;
  private raf_ = 0;
  private hover_: SdrGrab = 'none';
  /** Pointer position over the canvas in CSS px, null when it is not over it (no read-out then) */
  private pointer_: { x: number; y: number } | null = null;
  /** Cursor read-out values for the DOM hooks (set by drawCursor_, published by publishHooks_) */
  private cursorHz_: number | null = null;
  private cursorDb_: number | null = null;
  /** Times the held peaks were cleared; published at once as data-peak-clears for tests */
  private peakClears_ = 0;
  private hooksAt_ = 0;
  private changeAt_ = 0;
  private recentring_ = false;
  // Mean spectrum recovered from the station row
  private lastRow_: Float32Array | undefined;
  private sig_ = new Float64Array(0);
  private floorDbm_ = -140;
  private floorMw_ = 0;
  private mean_ = new Float32Array(0);
  private scratch_ = new Float32Array(0);
  private peak_ = new Float32Array(0);
  private readonly voiceRng_ = new Rng(0x51f15e);
  private readonly voices_: VoiceSignal[] = [];
  // Trace column mapping for the current canvas width
  private colW_ = -1;
  private colA_ = new Int32Array(0);
  private colB_ = new Int32Array(0);
  private colT_ = new Float32Array(0);
  // Render loop
  private subscribed_ = false;
  private dirty_ = true;
  private lastFrameAt_ = 0;
  private lastDrawEventAt_ = -1e9;
  private rowDebt_ = 0;
  /** Speed banked toward the next waterfall row of a measured picture (rows follow spectra, not the clock) */
  private measuredRowDebt_ = 0;
  private reducedMotion_: MediaQueryList | null = null;
  private statAt_ = 0;
  private statFrames_ = 0;
  private statRows_ = 0;
  private statMs_ = 0;

  constructor(private readonly deviceId_?: string) {}

  private static sdrs_(m: HamStationManager): string[] {
    return m
      .devices()
      .filter((d) => d.kind === 'sdr' && !d.removed && !d.spare && d.location === m.location)
      .map((d) => d.id);
  }

  isRelevant(m: HamStationManager): boolean {
    return SpectrumPanel.sdrs_(m).length > 0;
  }

  mount(host: HTMLElement, ctx: PanelContext): void {
    this.ctx_ = ctx;
    this.body_ = h('div', { class: 'sdr-spectrum-body' });
    this.root_ = h('div', { class: 'sdr-spectrum', 'data-testid': 'ham-spectrum-card', id: 'ham-spectrum-card' }, this.body_);
    host.append(this.root_);
    this.reducedMotion_ = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    if (!this.subscribed_) {
      EventBus.getInstance().on(Events.DRAW, this.onDraw_);
      this.subscribed_ = true;
    }
    this.update(ctx.manager);
  }

  /** The observed range for a radio: the stored display centre, or the tuned frequency when none is stored yet */
  static viewOf(r: RadioSettings): SdrView {
    return { centerHz: r.displayCenterHz ?? rxTunedHz(r), spanHz: r.spanHz };
  }

  update(m: HamStationManager): void {
    const ids = this.deviceId_ ? [this.deviceId_] : SpectrumPanel.sdrs_(m);
    this.rebuild_.run(this.body_, ids.join('|'), () => this.build_(m, ids));
    const r = this.radio_();
    if (r) {
      this.keepVfoInView_(r);
    }
    this.syncDom_(m);
    this.dirty_ = true;
    // No render loop running (no DRAW events, e.g. tests or a stopped simulation): paint the current state now
    if (performance.now() - this.lastDrawEventAt_ > 500) {
      this.paint_(false, 0);
    }
  }

  dispose(): void {
    if (this.raf_) {
      cancelAnimationFrame(this.raf_);
    }
    this.raf_ = 0;
    if (this.subscribed_) {
      EventBus.getInstance().off(Events.DRAW, this.onDraw_);
      this.subscribed_ = false;
    }
    this.root_?.remove();
    this.root_ = null;
    this.canvas_ = null;
    // The station keeps the display: a panel built again for the same station and SDR (bench round trip) continues it
    const manager = this.ctx_?.manager;
    if (manager && this.display_) {
      keptDisplay_.set(manager, this.display_);
    }
    this.display_ = null;
    this.selected_ = '';
    this.lastRow_ = undefined;
    this.rebuild_ = new Rebuilder();
  }

  // ---- tuning (also used by the SDR app's frequency display and typed entry) ----

  /** Tune the receiver to `hz` (receive frequency), keeping the display still unless the new frequency is outside it */
  tuneTo(hz: number): void {
    const r = this.radio_();
    if (!r) {
      return;
    }
    this.set_(this.tunePatch_(r, hz));
  }

  /** Apply new display settings and repaint at once (also while paused) */
  setDisplay(patch: Partial<DisplaySettings>): void {
    const was = this.display.traceMode;
    this.display = { ...this.display, ...patch };
    if (patch.traceMode !== undefined && patch.traceMode !== was) {
      this.modes_?.clear();
    }
    this.dirty_ = true;
    if (this.canvas_) {
      const ds = this.canvas_.dataset;
      ds.traceMode = this.display.traceMode;
      ds.colourMap = this.display.colourMap;
      ds.autoRange = this.display.autoRange ? 'on' : 'off';
      ds.displayPaused = this.display.paused ? 'on' : 'off';
    }
  }

  /** Reference level and range that frame the picture as auto range does now (switching to manual without a jump) */
  autoFrame(): { refDb: number; rangeDb: number } {
    return manualFromAuto(this.floorDbm_);
  }

  /** Restart averaging and the max and min holds, and the peak hold */
  clearTrace(): void {
    this.modes_?.clear();
    this.clearPeak();
  }

  /** Forget the held peaks; the next frames start the hold again */
  clearPeak(): void {
    this.peak_.fill(-999);
    this.modes_?.clear();
    this.dirty_ = true;
    this.peakClears_++;
    if (this.canvas_) {
      this.canvas_.dataset.peakClears = String(this.peakClears_);
      const ds = this.canvas_.dataset;
      if (ds.peakMaxDb !== '') {
        ds.peakMaxDb = '';
      }
    }
  }

  private snapStepHz_(mode: string): number {
    return this.stepHz !== null && this.stepHz > 0 ? this.stepHz : tuneSnapHz(mode);
  }

  /** Move the observed range by `deltaHz` without retuning */
  pan(deltaHz: number): void {
    const r = this.radio_();
    if (!r) {
      return;
    }
    this.set_({ displayCenterHz: Math.round(SpectrumPanel.viewOf(r).centerHz + deltaHz) });
  }

  /** Put the VFO back in the middle of the display */
  centre(): void {
    const r = this.radio_();
    if (r) {
      this.set_({ displayCenterHz: rxTunedHz(r) });
    }
  }

  /** Mark the start of a control change (for the latency probe) */
  markChange(): void {
    this.changeAt_ = performance.now();
  }

  private radio_(): RadioSettings | undefined {
    return this.selected_ ? this.ctx_.manager.radio(this.selected_) : undefined;
  }

  private tunePatch_(r: RadioSettings, hz: number): Partial<RadioSettings> {
    const target = Math.max(0, Math.round(hz));
    // vfoMHz is the dial; the receive frequency can differ (RIT, repeater reverse). Keep that difference.
    const dialHz = Math.round(r.vfoMHz * 1e6) + (target - rxTunedHz(r));
    const view = SpectrumPanel.viewOf(r);

    return { vfoMHz: dialHz / 1e6, displayCenterHz: centreAfterTune(view, target, this.centreTuning) };
  }

  /** Apply a patch now (keys, buttons) */
  private set_(patch: Partial<RadioSettings>): void {
    if (!this.selected_) {
      return;
    }
    this.markChange();
    this.ctx_.act({ type: 'radio.set', deviceId: this.selected_, patch });
  }

  /** Coalesce pointer-drag patches to one per animation frame */
  private setSoon_(patch: Partial<RadioSettings>): void {
    this.pending_ = { ...this.pending_, ...patch };
    if (this.raf_) {
      return;
    }
    this.markChange();
    this.raf_ = requestAnimationFrame(() => {
      this.raf_ = 0;
      const p = this.pending_;
      this.pending_ = null;
      if (p && this.selected_) {
        this.ctx_.act({ type: 'radio.set', deviceId: this.selected_, patch: p });
      }
    });
  }

  /** Something else retuned the receiver outside the display (a memory recall, a reset): re-centre once */
  private keepVfoInView_(r: RadioSettings): void {
    if (this.recentring_ || r.displayCenterHz === undefined || this.drag_) {
      return;
    }
    const tuned = rxTunedHz(r);
    if (Math.abs(tuned - r.displayCenterHz) <= r.spanHz / 2) {
      return;
    }
    this.recentring_ = true;
    queueMicrotask(() => {
      this.recentring_ = false;
      const cur = this.radio_();
      if (cur && cur.displayCenterHz !== undefined && Math.abs(rxTunedHz(cur) - cur.displayCenterHz) > cur.spanHz / 2) {
        this.centre();
      }
    });
  }

  // ---- building ----

  private build_(m: HamStationManager, ids: string[]): void {
    if (!ids.includes(this.selected_)) {
      this.selected_ = ids[0] ?? '';
      const kept = keptDisplay_.get(m);
      this.display_ = kept && kept.deviceId === this.selected_ ? kept : null;
      keptDisplay_.delete(m);
      this.lastRow_ = undefined;
    }
    if (ids.length > 1) {
      const sel = select(
        'ham-spectrum-select',
        'SDR to display',
        ids.map((id) => ({ value: id, label: m.device(id)?.label ?? id })),
        this.selected_
      );
      sel.classList.add('w-auto', 'mb-2');
      sel.addEventListener('change', () => {
        this.selected_ = sel.value;
        this.display_ = null;
        this.lastRow_ = undefined;
        this.build_(this.ctx_.manager, ids);
      });
      this.body_.append(sel);
    }
    if (!this.selected_) {
      return;
    }
    const id = this.selected_;
    const canvas = h('canvas', {
      width: 1024,
      height: 480,
      class: 'sdr-spectrum-canvas',
      id: tid('ham-spectrum', id, 'canvas'),
      'data-testid': tid('ham-spectrum', id, 'canvas'),
      role: 'slider',
      'aria-label': `${m.device(id)?.label ?? id} spectrum and waterfall. Click to tune, drag the passband or its edges. Left and right arrows tune, up and down change the filter, Page Up and Page Down pan.`,
      tabindex: 0,
    });
    canvas.addEventListener('pointerdown', this.onDown_);
    canvas.addEventListener('pointermove', this.onMove_);
    canvas.addEventListener('pointerup', this.onUp_);
    canvas.addEventListener('pointercancel', this.onUp_);
    canvas.addEventListener('pointerleave', () => {
      this.hover_ = 'none';
      if (this.pointer_) {
        this.pointer_ = null;
        this.dirty_ = true;
      }
    });
    canvas.addEventListener('wheel', this.onWheel_, { passive: false });
    canvas.addEventListener('keydown', this.onKey_);
    this.canvas_ = canvas;
    this.readout_ = h('div', { class: 'sdr-spectrum-readout font-monospace', 'data-testid': tid('ham-spectrum', id, 'readout'), 'aria-live': 'off' });
    this.body_.append(canvas, this.readout_);
  }

  // ---- pointer and keyboard ----

  private geom_(): { x: number; y: number; w: number } | null {
    const c = this.canvas_;
    if (!c) {
      return null;
    }
    const rect = c.getBoundingClientRect();

    return { x: rect.left, y: rect.top, w: rect.width || c.width };
  }

  private readonly onDown_ = (ev: PointerEvent): void => {
    const r = this.radio_();
    const g = this.geom_();
    if (!r || !g || ev.button !== 0) {
      return;
    }
    const x = ev.clientX - g.x;
    const y = ev.clientY - g.y;
    const view = SpectrumPanel.viewOf(r);
    const tuned = rxTunedHz(r);
    const at = xToHz(x, view, g.w);
    let grab: Drag['grab'] = y < SCALE_H ? 'pan' : this.grabAt_(x, r, view, g.w);
    let offsetHz = at - tuned;
    if (grab === 'none') {
      // Click tunes there and keeps hold of the VFO, so a press-and-drag keeps tuning
      this.set_(this.tunePatch_(r, snapHz(at, this.snapStepHz_(r.mode))));
      grab = 'vfo';
      offsetHz = 0;
    }
    this.drag_ = { grab, startX: x, offsetHz, startCenterHz: view.centerHz, moved: false };
    this.canvas_?.setPointerCapture?.(ev.pointerId);
    this.canvas_?.focus({ preventScroll: true });
    ev.preventDefault();
  };

  private readonly onMove_ = (ev: PointerEvent): void => {
    const g = this.geom_();
    const r = this.radio_();
    if (!g || !r) {
      return;
    }
    const x = ev.clientX - g.x;
    const d = this.drag_;
    // The read-out follows a mouse or pen; a finger has no hover. A moved pointer is the only reason to paint again.
    if (ev.pointerType === 'touch') {
      this.pointer_ = null;
    } else if (!this.pointer_ || this.pointer_.x !== x || this.pointer_.y !== ev.clientY - g.y) {
      this.pointer_ = { x, y: ev.clientY - g.y };
      this.dirty_ = true;
    }
    if (!d) {
      this.hover_ = ev.clientY - g.y < SCALE_H ? 'none' : this.grabAt_(x, r, SpectrumPanel.viewOf(r), g.w);
      if (this.canvas_) {
        this.canvas_.style.cursor =
          ev.clientY - g.y < SCALE_H ? 'grab' : this.hover_ === 'low-edge' || this.hover_ === 'high-edge' ? 'ew-resize' : this.hover_ === 'vfo' ? 'grab' : 'crosshair';
      }

      return;
    }
    if (Math.abs(x - d.startX) > 2) {
      d.moved = true;
    }
    if (!d.moved) {
      return;
    }
    const view = SpectrumPanel.viewOf(r);
    if (d.grab === 'pan') {
      const dHz = ((d.startX - x) / g.w) * view.spanHz;
      // Pan in whole bins so the waterfall history shifts instead of clearing
      const bin = view.spanHz / (r.spectrumBins ?? SPECTRUM_DEFAULT_BINS);
      this.setSoon_({ displayCenterHz: Math.round(d.startCenterHz + snapHz(dHz, bin)) });

      return;
    }
    const at = xToHz(x, view, g.w);
    if (d.grab === 'vfo') {
      const hz = snapHz(at - d.offsetHz, this.snapStepHz_(r.mode));
      // Dragging never re-centres mid-gesture: clamp to the visible range
      const lo = view.centerHz - view.spanHz / 2;
      const hi = view.centerHz + view.spanHz / 2;
      const target = Math.max(lo, Math.min(hi, hz));
      this.setSoon_({ vfoMHz: (Math.round(r.vfoMHz * 1e6) + (target - rxTunedHz(r))) / 1e6, displayCenterHz: this.centreTuning ? target : view.centerHz });
    } else if (d.grab === 'low-edge' || d.grab === 'high-edge') {
      this.setSoon_({ filterHz: filterFromEdgeDrag(rxTunedHz(r), at, Math.min(view.spanHz, 250_000), 100, this.sideOf_(r), this.sideOffsetHz_(r)) });
    }
  };

  private readonly onUp_ = (ev: PointerEvent): void => {
    if (!this.drag_) {
      return;
    }
    this.drag_ = null;
    this.canvas_?.releasePointerCapture?.(ev.pointerId);
  };

  private readonly onWheel_ = (ev: WheelEvent): void => {
    const r = this.radio_();
    if (!r) {
      return;
    }
    ev.preventDefault();
    const step = tuneSnapHz(r.mode);
    this.tuneTo(snapHz(rxTunedHz(r), step) + (ev.deltaY < 0 ? step : -step));
  };

  private readonly onKey_ = (ev: KeyboardEvent): void => {
    const r = this.radio_();
    if (!r) {
      return;
    }
    const tuned = rxTunedHz(r);
    const view = SpectrumPanel.viewOf(r);
    switch (ev.key) {
      case 'ArrowLeft':
      case 'ArrowRight':
        this.tuneTo(tuned + (ev.key === 'ArrowLeft' ? -1 : 1) * (ev.shiftKey ? 10_000 : 1000));
        break;
      case 'ArrowUp':
      case 'ArrowDown':
        // No effect while the receiver uses its own width (broadcast FM on a real radio): leave the narrow setting alone
        if (this.shownFilterHz(r) === r.filterHz) {
          this.set_({ filterHz: Math.max(200, r.filterHz + (ev.key === 'ArrowUp' ? 1 : -1) * (r.filterHz > 3000 ? 500 : 100)) });
        }
        break;
      case 'PageUp':
      case 'PageDown':
        this.pan((ev.key === 'PageUp' ? 1 : -1) * (view.spanHz / 4));
        break;
      case 'Home':
        this.centre();
        break;
      default:
        return;
    }
    ev.preventDefault();
  };

  // ---- display ----

  /** Noise floor per bin, dBm: from the receiver's noise density and the RBW, else from the row itself */
  private floorOf_(m: HamStationManager, r: RadioSettings, row: Float32Array): number {
    const density = m.liveReception(this.selected_).find((x) => x.noiseDensityDbmHz !== undefined)?.noiseDensityDbmHz;
    if (density !== undefined) {
      return spectrumFloorDbm({ spanHz: r.spanHz, bins: row.length, noiseDensityDbmHz: density });
    }
    const sorted = Array.from(row).sort((a, b) => a - b);

    return sorted[Math.floor(sorted.length * 0.3)] ?? -140;
  }

  /** DOM state that follows the station (not the display frame rate) */
  private syncDom_(m: HamStationManager): void {
    const canvas = this.canvas_;
    const r = this.radio_();
    if (!canvas || !r) {
      return;
    }
    const tuned = rxTunedHz(r);
    const view = SpectrumPanel.viewOf(r);
    canvas.setAttribute('aria-valuenow', String(tuned / 1e6));
    canvas.setAttribute('aria-valuetext', `${formatMHz(tuned)} MHz`);
    // Geometry for tests and probes: what the canvas shows, in Hz
    canvas.dataset.centerHz = String(view.centerHz);
    canvas.dataset.spanHz = String(view.spanHz);
    canvas.dataset.filterHz = String(r.filterHz);
    canvas.dataset.shownFilterHz = String(this.shownFilterHz(r));
    canvas.dataset.tunedHz = String(tuned);
    canvas.dataset.rows = String(this.display_?.raster.rows ?? 0);
    const row = m.spectrum(this.selected_);
    const bins = row?.length ?? r.spectrumBins ?? SPECTRUM_DEFAULT_BINS;
    const measuring = Boolean(this.measured?.radio);
    const floor = row && !measuring ? this.floorOf_(m, r, row) : this.floorDbm_;
    if (this.readout_) {
      // A real receiver's resolution is its FFT bin width times the Hann window's noise bandwidth (1.5), or the
      // display bin when that is wider. The simulated picture resolves one display bin.
      const engineBinHz = measuring ? (this.measured?.spectrumBinHz?.(view) ?? null) : null;
      const rbw = engineBinHz === null ? spectrumRbwHz({ spanHz: view.spanHz, bins }) : Math.max(1.5 * engineBinHz, view.spanHz / bins);
      const lo = view.centerHz - view.spanHz / 2;
      const hi = view.centerHz + view.spanHz / 2;
      this.readout_.textContent = `View ${formatMHz(lo, 3)} to ${formatMHz(hi, 3)} MHz | span ${formatSpan(view.spanHz)} | RBW ${Math.round(rbw)} Hz | floor ${measuring ? '(measured) ' : ''}${Math.round(floor)} ${measuring ? 'dBFS' : 'dBm'}/bin`;
    }
  }

  /**
   * Cursor read-out: a thin line at the pointer, and a box in the top right of the trace (below the tuned-width tag, so it
   * never covers it) with the frequency, then the trace level over the spectrum or the age of the row over the waterfall.
   * Drawn inside the normal paint, so a still pointer costs nothing extra. Nothing when the pointer is not over the canvas.
   */
  private drawCursor_(g: CanvasRenderingContext2D, trace: Float32Array | null, view: SdrView, w: number, wfY: number, traceH: number, cssH: number, bottom: number): void {
    const p = this.pointer_;
    if (!p || p.y < SCALE_H || p.y >= cssH || p.x < 0 || p.x > w) {
      this.cursorHz_ = null;
      this.cursorDb_ = null;

      return;
    }
    const hz = pointerHz(p.x, view, w);
    this.cursorHz_ = hz;
    this.cursorDb_ = null;
    const lines = [formatCursorFrequency(hz, view.spanHz)];
    const unit = this.measured?.radio ? 'dBFS' : 'dBm';
    const x = Math.round(p.x) + 0.5;
    g.strokeStyle = 'rgba(255, 255, 255, 0.4)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x, SCALE_H);
    g.lineTo(x, cssH);
    g.stroke();
    if (p.y < wfY) {
      const v = trace ? levelAt(trace, hz, view) : null;
      if (v !== null) {
        this.cursorDb_ = v;
        lines.push(`${v.toFixed(1)} ${unit}`);
        const y = wfY - 1 - Math.max(0, Math.min(1, (v - bottom) / this.traceRange_)) * (traceH - 2);
        g.fillStyle = '#ffd84a';
        g.beginPath();
        g.arc(x, y, 3, 0, Math.PI * 2);
        g.fill();
      }
    } else if (this.measured?.radio) {
      const age = rowAgeS(this.rowTimes_, p.y - (wfY + 1), performance.timeOrigin + performance.now());
      if (age !== null) {
        lines.push(formatAge(age));
      }
    }
    g.font = '11px "Courier New", monospace';
    g.textBaseline = 'alphabetic';
    const tw = Math.max(...lines.map((t) => g.measureText(t).width));
    const bw = tw + 8;
    const bx = w - bw - 4;
    const by = SCALE_H + 21;
    g.fillStyle = 'rgba(11, 15, 20, 0.85)';
    g.fillRect(bx, by, bw, lines.length * 14 + 4);
    g.fillStyle = '#ffffff';
    lines.forEach((t, i) => g.fillText(t, bx + 4, by + 14 + i * 14));
  }

  private paused_(): boolean {
    return PAUSE_REASONS.some((p) => SimClock.isPaused(p));
  }

  /**
   * Which side of the carrier the receiver listens on. Each measured source says where its own passband sits (the
   * engine starts 300 Hz off the carrier, the prototype receiver at the carrier and hears CW as USB); the simulated
   * receiver centres its filter on the tuned frequency (reception-model.ts).
   */
  private sideOf_(r: { mode: string }): SidebandSide {
    if (!this.measured?.radio) return 'centred';

    return this.measured.passbandSide?.(r.mode).side ?? sidebandOf(r.mode);
  }

  /** Gap between the carrier and the near edge of a sideband passband, for the source drawn */
  private sideOffsetHz_(r: { mode: string }): number | undefined {
    return this.measured?.radio ? this.measured.passbandSide?.(r.mode).offsetHz : undefined;
  }

  /** The filter width to draw: a real radio's own, where it differs from the setting (broadcast FM is received wide). */
  shownFilterHz(r: { mode: string; filterHz: number } & Parameters<typeof rxTunedHz>[0]): number {
    const m = this.measured;

    return m?.radio && m.receiveFilterHz ? m.receiveFilterHz(r.mode, rxTunedHz(r), r.filterHz) : r.filterHz;
  }

  /**
   * What the pointer is over. While the receiver uses its own width the passband edges are not handles: dragging one
   * would rewrite the narrow filter setting, which is not in use and not on screen.
   */
  private grabAt_(x: number, r: Parameters<SpectrumPanel['shownFilterHz']>[0], view: { centerHz: number; spanHz: number }, widthPx: number): ReturnType<typeof hitTest> {
    const shown = this.shownFilterHz(r);

    return hitTest(x, rxTunedHz(r), shown, view, widthPx, shown === r.filterHz ? undefined : -1, this.sideOf_(r), this.sideOffsetHz_(r));
  }

  /**
   * Marks stream breaks on the measured waterfall: a tab at the left edge over the rows the break lies in, and a thin
   * line across for a break whose position is known. A radio overrun is reported up to a second late and without a
   * position, so its tab spans every row drawn in that time.
   */
  private drawBreakMarks_(g: CanvasRenderingContext2D, y: number, w: number, h: number): void {
    const times = this.rowTimes_;
    let shown = 0;
    if (this.measured?.radio && times.length > 0) {
      for (const m of this.breakMarks_) {
        // Rows are newest first: the first row no newer than the end of the interval, the last no older than its start
        let first = times.findIndex((t) => t <= m.latestMs);
        if (first < 0) {
          continue;
        }
        let last = first;
        while (last + 1 < times.length && times[last + 1] >= m.earliestMs) {
          last++;
        }
        if (m.positionKnown) {
          first = Math.max(0, first - 1);
          last = first;
        }
        if (first >= h) {
          continue;
        }
        shown++;
        const colour = BREAK_COLOURS[m.cause] ?? '#ffb000';
        g.fillStyle = colour;
        g.fillRect(0, y + first, 7, Math.max(3, last - first + 1));
        if (m.positionKnown) {
          g.globalAlpha = 0.45;
          g.fillRect(0, y + first, w, 1);
          g.globalAlpha = 1;
        }
      }
    }
    if (this.canvas_ && this.canvas_.dataset.breakMarks !== String(shown)) {
      this.canvas_.dataset.breakMarks = String(shown);
    }
  }

  /** The program's own words for a radio that is not running, on a plate over the display (engineering orange edge on neutral grey) */
  private drawStoppedPlate_(g: CanvasRenderingContext2D, msg: { title: string; hint: string }, w: number, cy: number): void {
    g.font = 'bold 16px Verdana, sans-serif';
    const tw = Math.max(g.measureText(msg.title).width, 0);
    g.font = '12px Verdana, sans-serif';
    const hw = g.measureText(msg.hint).width;
    const bw = Math.min(w - 16, Math.max(tw, hw) + 36);
    const bh = 54;
    const x = Math.round((w - bw) / 2);
    const y = Math.round(cy - bh / 2);
    g.fillStyle = 'rgba(28, 35, 44, 0.94)';
    g.fillRect(x, y, bw, bh);
    g.fillStyle = '#ba160c';
    g.fillRect(x, y, 5, bh);
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#f2f4f6';
    g.font = 'bold 16px Verdana, sans-serif';
    g.fillText(msg.title, x + 18, y + 22);
    g.fillStyle = '#d5dbe1';
    g.font = '12px Verdana, sans-serif';
    g.fillText(msg.hint, x + 18, y + 42);
  }

  /**
   * DOM hooks for tests (state otherwise only drawn on the canvas), at most four times a second and only on change:
   * data-peak-hold, data-peak-max-db (highest held level, empty when off or just cleared), data-peak-clears (count of clears, published at once), data-cursor-hz, data-cursor-db.
   */
  private publishHooks_(c: HTMLCanvasElement, now: number): void {
    if (now - this.hooksAt_ < 250) {
      return;
    }
    this.hooksAt_ = now;
    const ds = c.dataset;
    const stoppedNow = this.stopped !== null && !this.measured?.radio ? (this.frozen_ ? 'frozen' : 'empty') : '';
    if ((ds.stopped ?? '') !== stoppedNow) {
      if (stoppedNow) ds.stopped = stoppedNow;
      else delete ds.stopped;
    }
    const hold = this.peakHold ? 'on' : 'off';
    if (ds.peakHold !== hold) {
      ds.peakHold = hold;
    }
    let max = '';
    if (this.peakHold) {
      let hi = -999;
      for (let i = 0; i < this.peak_.length; i++) {
        if (this.peak_[i] > hi) {
          hi = this.peak_[i];
        }
      }
      max = hi > -900 ? (Math.round(hi * 10) / 10).toFixed(1) : '';
    }
    if (ds.peakMaxDb !== max) {
      ds.peakMaxDb = max;
    }
    if (this.cursorHz_ === null) {
      if (ds.cursorHz !== undefined) {
        delete ds.cursorHz;
      }
    } else {
      const hz = String(Math.round(this.cursorHz_));
      if (ds.cursorHz !== hz) {
        ds.cursorHz = hz;
      }
    }
    if (this.cursorDb_ === null) {
      if (ds.cursorDb !== undefined) {
        delete ds.cursorDb;
      }
    } else {
      const db = (Math.round(this.cursorDb_ * 10) / 10).toFixed(1);
      if (ds.cursorDb !== db) {
        ds.cursorDb = db;
      }
    }
  }

  /** Render loop tick (Events.DRAW, every animation frame): a new display frame at the display rate */
  private readonly onDraw_ = (): void => {
    const now = performance.now();
    this.lastDrawEventAt_ = now;
    const c = this.canvas_;
    if (!c?.isConnected || !this.selected_) {
      return;
    }
    // A hidden panel or tab paints nothing
    if (c.clientWidth === 0 || c.clientHeight === 0 || document.hidden) {
      return;
    }
    const reduced = this.reducedMotion_?.matches === true;
    const interval = 1000 / (reduced ? REDUCED_MOTION_FPS : SPECTRUM_FPS);
    if (now - this.lastFrameAt_ >= interval - 4 && !this.paused_() && !this.display.paused) {
      const dtS = Math.min(0.25, (now - this.lastFrameAt_) / 1000);
      this.lastFrameAt_ = now;
      this.rowDebt_ = rowDebtAfter(this.rowDebt_, dtS, reduced ? REDUCED_MOTION_FPS : WATERFALL_ROWS_PER_S, this.display.speed);
      const t0 = performance.now();
      this.paint_(true, dtS);
      this.statMs_ += performance.now() - t0;
      this.statFrames_++;
    } else if (this.dirty_) {
      this.paint_(false, 0);
    }
    this.publishHooks_(c, now);
    if (now - this.statAt_ >= 1000) {
      const s = (now - this.statAt_) / 1000;
      if (this.statAt_ > 0) {
        c.dataset.fps = (this.statFrames_ / s).toFixed(1);
        c.dataset.measuredPeakHz = this.measured?.radio ? String(Math.round(this.measuredPeakHz_)) : '';
        c.dataset.rowsPerS = (this.statRows_ / s).toFixed(1);
        c.dataset.frameMs = (this.statFrames_ > 0 ? this.statMs_ / this.statFrames_ : 0).toFixed(2);
        c.dataset.rows = String(this.display_?.raster.rows ?? 0);
      }
      this.statAt_ = now;
      this.statFrames_ = 0;
      this.statRows_ = 0;
      this.statMs_ = 0;
    }
  };

  /** Voice FM signals in view this frame, with their modulation envelope */
  private collectVoices_(m: HamStationManager, r: RadioSettings, view: SdrView, simBins: number): void {
    this.voices_.length = 0;
    const binHz = view.spanHz / simBins;
    const lo = view.centerHz - view.spanHz / 2;
    const vt = this.voiceSource?.() ?? null;
    if (vt) {
      const pos = vt.positionS();
      const speaking = pos !== null && cueSpeaking(pos, vt.cues);
      this.voices_.push({ carrierBin: (vt.carrierHz - lo) / binHz - 0.5, envelope: speechEnvelope(pos ?? m.nowS, speaking) });

      return;
    }
    // No speech timing (a radio without the audio seam): FM signals get a generic speech rhythm
    if (r.mode !== 'FM') {
      return;
    }
    const tuned = rxTunedHz(r);
    const live = m.liveReception(this.selected_);
    for (let i = 0; i < live.length; i++) {
      const salt = 1 + i * 7.3;
      const t = m.nowS;
      this.voices_.push({ carrierBin: (tuned + live[i].offsetHz - lo) / binHz - 0.5, envelope: speechEnvelope(t, genericSpeaking(t, salt), salt) });
    }
  }

  /** Trace column mapping: peak of the bins under a pixel when bins outnumber pixels, else interpolation */
  private columns_(w: number, bins: number): void {
    if (this.colW_ === w && this.colA_.length === w && this.colB_.length === w && this.colT_.length === w && this.colBins_ === bins) {
      return;
    }
    this.colW_ = w;
    this.colBins_ = bins;
    this.colA_ = new Int32Array(w);
    this.colB_ = new Int32Array(w);
    this.colT_ = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      if (bins >= w) {
        const a = Math.floor((x / w) * bins);
        this.colA_[x] = a;
        this.colB_[x] = Math.min(bins, Math.max(a + 1, Math.floor(((x + 1) / w) * bins)));
      } else {
        const p = Math.max(0, Math.min(bins - 1, ((x + 0.5) / w) * bins - 0.5));
        const a = Math.min(bins - 2, Math.floor(p));
        this.colA_[x] = a;
        this.colB_[x] = -1;
        this.colT_[x] = p - a;
      }
    }
  }

  private colBins_ = 0;

  private paint_(advance: boolean, _dtS: number): void {
    const m = this.ctx_?.manager;
    const canvas = this.canvas_;
    const r = this.radio_();
    if (!m || !canvas || !r) {
      return;
    }
    this.dirty_ = false;
    const tuned = rxTunedHz(r);
    const view = SpectrumPanel.viewOf(r);
    const row = m.spectrum(this.selected_);
    const simBins = row?.length ?? r.spectrumBins ?? SPECTRUM_DEFAULT_BINS;
    const dBins = simBins * DISPLAY_OVERSAMPLE;
    if (this.sig_.length !== simBins) {
      this.sig_ = new Float64Array(simBins);
      this.lastRow_ = undefined;
    }
    if (this.mean_.length !== dBins) {
      this.mean_ = new Float32Array(dBins);
      this.scratch_ = new Float32Array(dBins);
      this.peak_ = new Float32Array(dBins).fill(-999);
    }
    if (!this.modes_ || this.modes_.bins !== dBins) {
      this.modes_ = new TraceModes(dBins);
    }
    this.traceAdvanced_ = false;
    let d = this.display_;
    if (!d || d.synth.bins !== dBins || d.deviceId !== this.selected_) {
      d = newDisplay(this.selected_, dBins);
      this.display_ = d;
    }
    if (row && row !== this.lastRow_ && !this.measured?.radio && this.stopped === null) {
      this.lastRow_ = row;
      this.floorDbm_ = this.floorOf_(m, r, row);
      this.floorMw_ = simSignalFromRow(row, this.floorDbm_, this.sig_);
    }
    // Follow the view: a pan moves the picture and its history, a span change starts over
    if (d.view && d.view.spanHz !== view.spanHz) {
      d.synth.reset();
      d.raster.clear();
      this.peak_.fill(-999);
      this.modes_?.clear();
    } else if (d.view && d.view.centerHz !== view.centerHz) {
      const s = panShiftBins(view.centerHz - d.view.centerHz, view.spanHz, dBins);
      d.synth.shift(s, this.floorMw_);
      d.raster.shift(s);
      this.peak_.fill(-999);
      this.modes_?.clear();
    }
    d.view = { centerHz: view.centerHz, spanHz: view.spanHz };
    if (this.lutRaster_ !== d.raster || this.lutMap_ !== this.display.colourMap) {
      d.raster.setLut(lutFor(this.display.colourMap));
      this.lutRaster_ = d.raster;
      this.lutMap_ = this.display.colourMap;
    }
    const real = this.measured?.radio ? this.measured : null;
    const stopped = this.stopped !== null && real === null;
    if (stopped && !this.stoppedWas_) {
      this.stoppedWas_ = true;
      // The picture held is a measured one, or nothing: a modelled frame is never frozen
      if (!this.measuredWas_) {
        d.synth.reset();
        d.raster.clear();
        this.peak_.fill(-999);
        this.modes_?.clear();
        this.lastRow_ = undefined;
        this.rowTimes_ = [];
        this.breakMarks_ = [];
      }
    } else if (!stopped && this.stoppedWas_) {
      // A radio started: its picture begins empty, whatever was frozen
      this.stoppedWas_ = false;
      this.measuredWas_ = false;
    }
    this.frozen_ = stopped && this.measuredWas_ && d.synth.primed;
    if (!stopped && (real !== null) !== this.measuredWas_) {
      // Switching between the simulated and the measured picture: the two do not share a history
      this.measuredWas_ = real !== null;
      this.measuredSeq_ = -1;
      d.synth.reset();
      d.raster.clear();
      this.peak_.fill(-999);
      this.modes_?.clear();
      this.lastRow_ = undefined;
      this.rowTimes_ = [];
      this.breakMarks_ = [];
    }
    if (real) {
      const marks = real.takeBreakMarks?.();
      if (marks?.length) {
        this.breakMarks_.push(...marks);
        // Keep the most recent: older ones have scrolled off
        this.breakMarks_.splice(0, Math.max(0, this.breakMarks_.length - 64));
      }
      real.follow({ tunedHz: tuned, mode: r.mode, filterHz: r.filterHz, view, volume: r.volume, squelch: r.squelch }, performance.now());
      const median = real.spectrumRow(view, this.mean_);
      if (median !== null && ((real.spectrumSeq !== this.measuredSeq_ && !this.display.paused) || !d.synth.primed)) {
        this.traceAdvanced_ = true;
        this.measuredSeq_ = real.spectrumSeq;
        // Ease the scale toward the measured noise floor so the trace does not jump with every spectrum
        this.floorDbm_ = d.synth.primed ? this.floorDbm_ + 0.1 * (median - this.floorDbm_) : median;
        this.floorMw_ = dbmToMw(this.floorDbm_);
        d.synth.measured(this.mean_);
        // Strongest display bin of the measured picture, for the canvas read-out below
        let peak = 0;
        for (let b = 1; b < this.mean_.length; b++) {
          if (this.mean_[b] > this.mean_[peak]) {
            peak = b;
          }
        }
        this.measuredPeakHz_ = view.centerHz - view.spanHz / 2 + ((peak + 0.5) * view.spanHz) / this.mean_.length;
        // One row per spectrum the receiver measured: the wideband engine posts fewer spectra a second than the modelled
        // display scrolls rows, and a clock-driven row would repeat the last spectrum. A speed below 100 % skips spectra
        // (never repeats one); above 100 % is not available, as a faster scroll would need rows that were never measured.
        this.measuredRowDebt_ = Math.min(this.measuredRowDebt_, 1) + Math.min(1, Math.max(SPEED_LIMITS.min, this.display.speed));
        const win = waterfallWindow(this.floorDbm_, this.display);
        if (this.measuredRowDebt_ >= 1 - 1e-9) {
          d.raster.push(d.synth.takeRow(), win.lo, win.hi);
          this.rowTimes_.unshift(performance.timeOrigin + performance.now());
          this.rowTimes_.length = Math.min(this.rowTimes_.length, WF_CAPACITY);
          this.measuredRowDebt_ -= 1;
          this.statRows_++;
        }
        if (this.peakHold) {
          for (let i = 0; i < dBins; i++) {
            this.peak_[i] = Math.max(this.peak_[i] - PEAK_DECAY_DB, d.synth.traceDb[i]);
          }
        }
      }
    }
    const wfWin = waterfallWindow(this.floorDbm_, this.display);
    if (!real && !stopped && row && ((advance && !this.display.paused) || !d.synth.primed)) {
      this.traceAdvanced_ = true;
      this.collectVoices_(m, r, view, simBins);
      buildDisplayMean(this.sig_, this.floorMw_, this.voices_, this.voiceRng_, this.mean_, this.scratch_);
      d.synth.frame(this.mean_, DISPLAY_AVERAGING);
      // After a stall, scroll at most a few rows rather than backfilling the gap
      this.rowDebt_ = Math.min(this.rowDebt_, 3);
      while (this.rowDebt_ >= 1) {
        d.raster.push(d.synth.takeRow(), wfWin.lo, wfWin.hi);
        this.rowDebt_ -= 1;
        this.statRows_++;
      }
      if (this.peakHold) {
        for (let i = 0; i < dBins; i++) {
          this.peak_[i] = Math.max(this.peak_[i] - PEAK_DECAY_DB, d.synth.traceDb[i]);
        }
      }
    }

    this.shown_ = d.synth.primed ? d.synth.traceDb : null;
    if (this.shown_ && this.modes_ && this.display.traceMode !== 'live') {
      if (this.traceAdvanced_ || this.modes_.empty) {
        this.modes_.update(d.synth.traceDb, this.display.traceMode, this.display.averageCount);
      }
      this.shown_ = this.modes_.out;
    }

    let g: CanvasRenderingContext2D | null = null;
    try {
      g = canvas.getContext('2d');
    } catch {
      g = null;
    }
    if (!g) {
      return;
    }
    // Match the backing store to the displayed size (sharp text, true pixel hit testing)
    const dpr = window.devicePixelRatio || 1;
    const cssW = Math.round(canvas.clientWidth || canvas.width);
    const cssH = Math.round(canvas.clientHeight || canvas.height);
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = cssW;
    const traceH = Math.max(90, Math.round((cssH - SCALE_H) * 0.42));
    const wfY = SCALE_H + traceH;
    const wfH = cssH - wfY;
    const stopped_ = stopped;
    const scale = traceScale(this.floorDbm_, this.display);
    const bottom = scale.bottom;
    const rangeDb = scale.range;
    this.traceRange_ = rangeDb;
    g.fillStyle = '#0b0f14';
    g.fillRect(0, 0, w, wfY);

    // Frequency scale strip (drag to pan)
    g.fillStyle = '#1c232c';
    g.fillRect(0, 0, w, SCALE_H);
    g.font = '11px "Courier New", monospace';
    g.textBaseline = 'middle';
    const step = gridStepHz(view.spanHz);
    const first = Math.ceil((view.centerHz - view.spanHz / 2) / step) * step;
    g.lineWidth = 1;
    for (let f = first; f <= view.centerHz + view.spanHz / 2; f += step) {
      const x = Math.round(hzToX(f, view, w)) + 0.5;
      g.strokeStyle = '#1f2832';
      g.beginPath();
      g.moveTo(x, SCALE_H);
      g.lineTo(x, wfY);
      g.stroke();
      g.strokeStyle = '#8b98a5';
      g.beginPath();
      g.moveTo(x, SCALE_H - 5);
      g.lineTo(x, SCALE_H);
      g.stroke();
      g.fillStyle = '#c9d1d9';
      const label = formatMHz(f, step >= 1000 ? 3 : 4);
      const tw = g.measureText(label).width;
      if (x - tw / 2 > 2 && x + tw / 2 < w - 2) {
        g.fillText(label, x - tw / 2, SCALE_H / 2 - 1);
      }
    }

    // dB grid
    g.textBaseline = 'alphabetic';
    const dbStep = dbGridStep(rangeDb);
    for (let db = Math.ceil((bottom + 1) / dbStep) * dbStep; db < bottom + rangeDb; db += dbStep) {
      const y = Math.round(wfY - ((db - bottom) / rangeDb) * traceH) + 0.5;
      g.strokeStyle = '#1f2832';
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
      g.fillStyle = '#7d8a98';
      if (y > SCALE_H + 28 && (!stopped_ || this.frozen_)) {
        g.fillText(`${db}`, 4, y - 2);
      }
    }
    g.fillStyle = '#7d8a98';
    if (!stopped_ || this.frozen_) {
      g.fillText(this.measured?.radio || stopped_ ? 'dBFS' : 'dBm', 4, SCALE_H + 12);
    }

    // Trace: averaged FFT estimate, line with a soft fill
    if (stopped_ ? this.frozen_ : row && d.synth.primed) {
      this.columns_(w, dBins);
      const tr = this.shown_ ?? d.synth.traceDb;
      const yOf = (v: number): number => wfY - 1 - Math.max(0, Math.min(1, (v - bottom) / rangeDb)) * (traceH - 2);
      const level = (src: Float32Array, x: number): number => {
        const a = this.colA_[x];
        const b = this.colB_[x];
        if (b < 0) {
          return src[a] + (src[a + 1] - src[a]) * this.colT_[x];
        }
        let v = -999;
        for (let i = a; i < b; i++) {
          if (src[i] > v) {
            v = src[i];
          }
        }

        return v;
      };
      g.beginPath();
      g.moveTo(0, wfY);
      for (let x = 0; x < w; x++) {
        g.lineTo(x + 0.5, yOf(level(tr, x)));
      }
      g.lineTo(w, wfY);
      g.closePath();
      g.fillStyle = 'rgba(60, 130, 255, 0.22)';
      g.fill();
      g.strokeStyle = '#dceaff';
      g.stroke();
      if (this.peakHold) {
        g.beginPath();
        for (let x = 0; x < w; x++) {
          g.lineTo(x + 0.5, yOf(level(this.peak_, x)));
        }
        g.strokeStyle = 'rgba(255, 200, 60, 0.7)';
        g.stroke();
      }
    }

    // Waterfall: one row per CSS pixel line, newest at the top
    g.fillStyle = WATERFALL_BLANK;
    g.fillRect(0, wfY, w, wfH);
    d.raster.draw(g, 0, wfY + 1, w, wfH - 1, Math.min(WF_CAPACITY, Math.max(1, Math.round(wfH - 1))));
    this.drawBreakMarks_(g, wfY + 1, w, wfH - 1);
    if (stopped_) {
      // A stopped radio: whatever is held is dimmed, so it cannot be taken for a live picture
      g.fillStyle = this.frozen_ ? 'rgba(11, 15, 20, 0.62)' : 'rgba(11, 15, 20, 0.2)';
      g.fillRect(0, SCALE_H, w, cssH - SCALE_H);
    }
    g.strokeStyle = '#3a4654';
    g.beginPath();
    g.moveTo(0, wfY + 0.5);
    g.lineTo(w, wfY + 0.5);
    g.stroke();

    // Passband: shaded, edges as handles, VFO line
    const shownFilterHz = this.shownFilterHz(r);
    const side = this.sideOf_(r);
    const [plo, phi] = passbandEdges(tuned, shownFilterHz, side, this.sideOffsetHz_(r));
    const xl = hzToX(plo, view, w);
    const xh = hzToX(phi, view, w);
    const xv = hzToX(tuned, view, w);
    const dragging = this.drag_?.grab;
    g.fillStyle = 'rgba(255, 255, 255, 0.11)';
    g.fillRect(xl, SCALE_H, Math.max(1, xh - xl), traceH);
    g.fillStyle = 'rgba(255, 255, 255, 0.05)';
    g.fillRect(xl, wfY, Math.max(1, xh - xl), wfH);
    const edgeHot = (e: SdrGrab): boolean => dragging === e || (!dragging && this.hover_ === e);
    for (const [x, e] of [
      [xl, 'low-edge'],
      [xh, 'high-edge'],
    ] as const) {
      // In a sideband mode the edge next to the carrier is fixed: drawn, but not a handle
      const handle = side === 'centred' || (side === 'upper' ? e === 'high-edge' : e === 'low-edge');
      g.strokeStyle = handle && edgeHot(e) ? '#ffd84a' : 'rgba(255, 255, 255, 0.55)';
      g.lineWidth = handle && edgeHot(e) ? 2 : 1;
      g.beginPath();
      g.moveTo(Math.round(x) + 0.5, SCALE_H);
      g.lineTo(Math.round(x) + 0.5, cssH);
      g.stroke();
    }
    g.lineWidth = 1;
    g.strokeStyle = '#ff4d4d';
    g.beginPath();
    g.moveTo(Math.round(xv) + 0.5, SCALE_H);
    g.lineTo(Math.round(xv) + 0.5, cssH);
    g.stroke();
    // VFO flag on the scale
    if (xv >= 0 && xv <= w) {
      g.fillStyle = '#ff4d4d';
      g.beginPath();
      g.moveTo(xv - 5, SCALE_H - 6);
      g.lineTo(xv + 5, SCALE_H - 6);
      g.lineTo(xv, SCALE_H);
      g.closePath();
      g.fill();
      const tag = formatFilter(shownFilterHz);
      g.font = '11px Verdana, sans-serif';
      const tw = g.measureText(tag).width;
      const tx = Math.max(2, Math.min(w - tw - 6, xv - tw / 2 - 3));
      g.fillStyle = 'rgba(11, 15, 20, 0.8)';
      g.fillRect(tx, SCALE_H + 3, tw + 6, 15);
      g.fillStyle = '#ffffff';
      g.fillText(tag, tx + 3, SCALE_H + 14);
    } else {
      g.fillStyle = '#ff4d4d';
      g.font = '11px Verdana, sans-serif';
      g.fillText(xv < 0 ? '< VFO' : 'VFO >', xv < 0 ? 4 : w - 44, SCALE_H + 14);
    }
    if (stopped_ && this.stopped) {
      this.drawStoppedPlate_(g, this.stopped, w, SCALE_H + traceH / 2);
    }
    this.drawCursor_(g, d.synth.primed && !stopped_ ? (this.shown_ ?? d.synth.traceDb) : null, view, w, wfY, traceH, cssH, bottom);
    if (this.changeAt_ > 0) {
      this.onPaint?.(performance.now() - this.changeAt_);
      this.changeAt_ = 0;
    }
  }
}
