import { qs } from '@app/engine/utils/query-selector';
import { IQSignalInfo, Receiver } from '@app/equipment/receiver/receiver';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { Rng } from '@app/simulation/rng';
import { ModulationType } from '@app/types';
import { constellationNoiseSigmaPerAxisFromDb, esN0DbFromCnDb } from '@rftk';

/** Seeded draws for this module (see simulation/rng.ts). */
const random = (): number => Rng.stream('display:iq-constellation').next();

/** Asking the page costs a new layout, so not for each picture */
const SEEN_CHECK_MS = 200;

/**
 * IQConstellationAdapter - Displays I&Q constellation diagram for receiver signals
 *
 * Realistic simulation features:
 * - Shows actual signal constellation even when modem config doesn't match
 * - C/N-based noise scaling (higher C/N = tighter clusters)
 * - Carrier recovery rotation when modulation is mismatched
 * - Phase rotation from frequency offset
 * - Pure noise display when no carrier present
 */
export class IQConstellationAdapter {
  private readonly receiver_: Receiver;
  private readonly canvas_: HTMLCanvasElement;
  private readonly ctx_: CanvasRenderingContext2D;
  private drawHandler_: (() => void) | null = null;
  private animationFrameId_: number | null = null;
  private seenAtMs_ = Number.NEGATIVE_INFINITY;
  private wasSeen_ = true;
  private background_: HTMLCanvasElement | null = null;
  private isNoPowerFontSet_ = false;
  private readonly width_ = 200;
  private readonly height_ = 200;

  // Status indicator DOM elements (using generic type due to jQuery type pollution)
  private statusContainer_: { remove(): void } | null = null;
  private cnIndicator_: { textContent: string | null; className: string } | null = null;
  private lockIndicator_: { textContent: string | null; className: string } | null = null;

  // Carrier recovery simulation
  private carrierRotationPhase_ = 0;
  private readonly MISMATCH_ROTATION_RATE_ = 0.7; // rad/sec - configurable

  constructor(receiver: Receiver, container: HTMLElement) {
    this.receiver_ = receiver;

    const canvasContainer = qs('#iq-constellation-container', container);
    if (!canvasContainer) return;

    // Create status indicators (DOM elements outside canvas)
    this.createStatusElements_(canvasContainer);

    // Create canvas
    this.canvas_ = document.createElement('canvas');
    this.canvas_.width = this.width_;
    this.canvas_.height = this.height_;
    this.canvas_.className = 'iq-constellation-canvas';
    canvasContainer.appendChild(this.canvas_);

    this.ctx_ = this.canvas_.getContext('2d')!;

    // Start rendering
    this.startRendering_();

    // Once for each picture. A slow page runs many simulation steps for one picture and must not draw for each of them.
    this.drawHandler_ = () => {
      if (this.isSeen_()) this.render_();
    };
    EventBus.getInstance().on(Events.DRAW, this.drawHandler_);
  }

  private createStatusElements_(container: Element): void {
    const statusDiv = document.createElement('div');
    statusDiv.className = 'iq-status-container';

    const cnSpan = document.createElement('span');
    cnSpan.className = 'iq-status-cn font-monospace';

    const lockSpan = document.createElement('span');
    lockSpan.className = 'iq-status-lock font-monospace';

    statusDiv.append(cnSpan, lockSpan);
    container.appendChild(statusDiv);

    // Store references with minimal interface to avoid jQuery type conflicts
    this.statusContainer_ = { remove: () => statusDiv.remove() };
    this.cnIndicator_ = cnSpan;
    this.lockIndicator_ = lockSpan;
  }

  /** The header is fed the modem readouts' samples (showHeaderSample), not this adapter's own per-frame reads */
  private hasExternalHeader_ = false;

  /**
   * Show the header C/N and lock from the sample the modem readouts were drawn
   * from (ReceiverAdapter.setSignalSampleListener), so the header and the
   * modem's Effective C/N are the same number at the same moment (phase 29 D4,
   * nats-r3-s06-F3). Null: modem off.
   */
  public showHeaderSample(state: IQSignalInfo | null): void {
    this.hasExternalHeader_ = true;
    this.updateStatusIndicators_(state);
  }

  private startRendering_(): void {
    this.render_();
  }

  /** False on another tab, and while the player stands in the 3D room */
  private isSeen_(): boolean {
    const now = performance.now();
    if (now - this.seenAtMs_ < SEEN_CHECK_MS) return this.wasSeen_;
    this.seenAtMs_ = now;
    this.wasSeen_ = !this.canvas_.isConnected || (this.canvas_.checkVisibility?.({ visibilityProperty: true }) ?? true);

    return this.wasSeen_;
  }

  private render_(): void {
    const ctx = this.ctx_;
    const w = this.width_;
    const h = this.height_;
    const centerX = w / 2;
    const centerY = h / 2;
    const scale = 0.35 * Math.min(w, h);

    this.background_ ??= this.drawBackground_(centerX, centerY, scale);
    ctx.drawImage(this.background_, 0, 0);

    // Get current modem state
    const activeModem = this.receiver_.state.modems[this.receiver_.state.activeModem - 1];
    if (!activeModem?.isPowered) {
      this.drawNoPower_(ctx, centerX, centerY);
      if (!this.hasExternalHeader_) this.updateStatusIndicators_(null);
      return;
    }

    // Get signal info using relaxed filtering (for IQ display)
    const signalState = this.receiver_.getSignalsInBandwidth(activeModem);
    if (!this.hasExternalHeader_) this.updateStatusIndicators_(signalState);

    if (!signalState.hasCarrier) {
      // No carrier - show pure noise
      this.drawNoiseOnly_(ctx, centerX, centerY, scale);
      return;
    }

    // Get constellation based on ACTUAL modulation (not configured)
    const modulation = signalState.actualModulation ?? signalState.configuredModulation;
    let points = this.getConstellationPoints_(modulation);

    // When locked, carrier recovery compensates for frequency offset - constellation is stable
    // When not locked, apply rotation effects to simulate carrier hunting
    if (signalState.hasLock) {
      this.carrierRotationPhase_ = 0;
    } else {
      points = this.applyCarrierRecoveryError_(points, signalState);
      points = this.applyFrequencyOffset_(points, signalState.frequencyOffset_Hz);
    }

    // Apply ADC clipping compression effect
    if (signalState.adcDegradation?.clipPenalty_dB && signalState.adcDegradation.clipPenalty_dB > 0) {
      points = this.applyClippingEffect_(points, signalState.adcDegradation.clipPenalty_dB);
    }

    // Draw constellation with C/N-based noise (uses effective C/N if available)
    this.drawConstellationRealistic_(ctx, points, centerX, centerY, scale, signalState);
  }

  private updateStatusIndicators_(state: IQSignalInfo | null): void {
    if (!this.cnIndicator_ || !this.lockIndicator_) return;

    if (!state) {
      this.cnIndicator_.textContent = 'Eff C/N: ---';
      this.cnIndicator_.className = 'iq-status-cn font-monospace text-muted';
      this.lockIndicator_.textContent = 'OFF';
      this.lockIndicator_.className = 'iq-status-lock font-monospace text-muted';
      return;
    }

    // Use effective C/N (with ADC penalty) for display
    const displayCn = state.effectiveCnRatio_dB ?? state.cnRatio_dB;
    // Labelled as the modem's readout it equals ("Effective C/N")
    const cnText = state.hasCarrier && displayCn > -50 ? `Eff C/N: ${displayCn.toFixed(1)} dB` : 'Eff C/N: ---';

    // Color based on effective C/N AND ADC status
    let cnClass: string;
    const adcStatus = state.adcDegradation?.status;
    if (adcStatus === 'clipping' || adcStatus === 'severe-clipping') {
      cnClass = 'text-danger'; // Red for clipping
    } else if (adcStatus === 'low-level' || adcStatus === 'severe-low') {
      cnClass = 'text-info'; // Blue for low level
    } else if (displayCn >= 8) {
      cnClass = 'text-success';
    } else if (displayCn >= 5) {
      cnClass = 'text-warning';
    } else {
      cnClass = 'text-danger';
    }
    this.cnIndicator_.textContent = cnText;
    this.cnIndicator_.className = `iq-status-cn font-monospace ${cnClass}`;

    // Lock indicator: the receiver's lock tracker (MODCOD threshold with
    // hysteresis and acquisition time) is the only judge of lock
    const effectiveCn = state.effectiveCnRatio_dB ?? state.cnRatio_dB;
    const hasUsableCarrier = state.hasCarrier && effectiveCn >= 0;
    const isActuallyLocked = state.hasLock;
    let lockText: string;
    if (isActuallyLocked) {
      lockText = 'LOCKED';
    } else if (state.lockState === 'acquiring') {
      lockText = 'ACQUIRING';
    } else if (hasUsableCarrier) {
      lockText = 'CARRIER';
    } else {
      lockText = 'NO LOCK';
    }
    if (adcStatus === 'clipping' || adcStatus === 'severe-clipping') {
      lockText += ' (CLIP)';
    } else if (adcStatus === 'low-level' || adcStatus === 'severe-low') {
      lockText += ' (LOW)';
    } else if (state.symbolRateMismatch || state.isBandwidthClipped) {
      lockText += ' (BW)';
    }
    let lockClass: string;
    if (isActuallyLocked) {
      lockClass = 'text-success';
    } else if (hasUsableCarrier) {
      lockClass = 'text-warning';
    } else {
      lockClass = 'text-danger';
    }
    this.lockIndicator_.textContent = lockText;
    this.lockIndicator_.className = `iq-status-lock font-monospace ${lockClass}`;
  }

  /**
   * The empty plot, drawn once. Setting a font on a canvas makes the browser style the whole page first: for each
   * picture that took more than half of the time the station page had.
   */
  private drawBackground_(cx: number, cy: number, scale: number): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = this.width_;
    canvas.height = this.height_;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#1a1a1a';
    ctx.fillRect(0, 0, this.width_, this.height_);
    this.drawGrid_(ctx, cx, cy, scale);

    return canvas;
  }

  private drawGrid_(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale: number): void {
    ctx.strokeStyle = '#333';
    ctx.lineWidth = 1;

    // Draw axes
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(this.width_, cy);
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, this.height_);
    ctx.stroke();

    // Draw unit circle (reference)
    ctx.strokeStyle = '#444';
    ctx.beginPath();
    ctx.arc(cx, cy, scale, 0, Math.PI * 2);
    ctx.stroke();

    // Draw grid lines
    ctx.strokeStyle = '#222';
    ctx.setLineDash([2, 4]);
    for (let i = -1; i <= 1; i += 0.5) {
      if (i === 0) continue;
      ctx.beginPath();
      ctx.moveTo(cx + i * scale, 0);
      ctx.lineTo(cx + i * scale, this.height_);
      ctx.moveTo(0, cy + i * scale);
      ctx.lineTo(this.width_, cy + i * scale);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Draw labels
    ctx.fillStyle = '#666';
    ctx.font = '10px JetBrains Mono, monospace';
    ctx.fillText('I', this.width_ - 12, cy - 5);
    ctx.fillText('Q', cx + 5, 12);
  }

  private drawNoPower_(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    ctx.fillStyle = '#444';
    // Nothing else sets a font on this canvas, so it stays (see drawBackground_)
    if (!this.isNoPowerFontSet_) {
      ctx.font = '12px JetBrains Mono, monospace';
      this.isNoPowerFontSet_ = true;
    }
    ctx.textAlign = 'center';
    ctx.fillText('MODEM OFF', cx, cy);
    ctx.textAlign = 'left';
  }

  private drawNoiseOnly_(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale: number): void {
    // Pure Gaussian noise across IQ plane - no text overlay
    ctx.fillStyle = 'rgba(128, 128, 128, 0.3)';
    for (let i = 0; i < 200; i++) {
      const { z0, z1 } = this.boxMullerGaussian_();
      ctx.beginPath();
      ctx.arc(cx + z0 * scale * 0.8, cy + z1 * scale * 0.8, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * Box-Muller transform for proper Gaussian distribution
   */
  private boxMullerGaussian_(): { z0: number; z1: number } {
    let u1: number, u2: number;
    do {
      u1 = random();
      u2 = random();
    } while (u1 <= Number.EPSILON);

    const mag = Math.sqrt(-2.0 * Math.log(u1));
    return {
      z0: mag * Math.cos(2 * Math.PI * u2),
      z1: mag * Math.sin(2 * Math.PI * u2),
    };
  }

  /**
   * Per-axis noise standard deviation of a symbol of unit average energy at
   * a given Es/N0: complex AWGN with N0 split over I and Q, so
   * sigma = 1 / sqrt(2 Es/N0). 10 dB: 0.22; 0 dB: 0.71.
   */
  static noiseSpreadForEsN0(esN0_dB: number): number {
    if (!Number.isFinite(esN0_dB)) return esN0_dB > 0 ? 0 : 1;
    const linear = 10 ** (esN0_dB / 10);
    // rftk throws outside (0, Infinity); keep the local limit values for dB so extreme they overflow
    if (!(linear > 0) || !Number.isFinite(linear)) return 1 / Math.sqrt(2 * linear);
    return constellationNoiseSigmaPerAxisFromDb(esN0_dB);
  }

  /** The Es/N0 to draw: the receiver's effective value, else C/N in the carrier's bandwidth + 0.8 dB (roll-off 0.2). */
  private static esN0Of_(state: IQSignalInfo): number {
    if (state.effectiveEsN0_dB !== undefined) return state.effectiveEsN0_dB;
    const cnDb = state.effectiveCnRatio_dB ?? state.cnRatio_dB;
    // rftk throws on non-finite C/N; the plain sum passed NaN and +-Infinity through
    if (!Number.isFinite(cnDb)) return cnDb + 10 * Math.log10(1.2);
    return esN0DbFromCnDb({ cnDb, noiseBandwidthHz: 1.2, symbolRateHz: 1 });
  }

  /**
   * Apply ADC clipping effect to constellation points.
   * Compresses points toward origin when clipping occurs.
   */
  private applyClippingEffect_(points: { i: number; q: number }[], clipPenalty_dB: number): { i: number; q: number }[] {
    if (clipPenalty_dB <= 0) return points;

    // Compression factor: severe clipping pushes symbols toward origin
    // clipPenalty of 10 dB = ~50% compression
    const compressionFactor = 1 / (1 + clipPenalty_dB / 10);

    return points.map((p) => ({
      i: p.i * compressionFactor,
      q: p.q * compressionFactor,
    }));
  }

  /**
   * Apply carrier recovery error when modulation is mismatched.
   * Simulates carrier loop hunting - constellation rotates slowly.
   */
  private applyCarrierRecoveryError_(points: { i: number; q: number }[], state: IQSignalInfo): { i: number; q: number }[] {
    if (!state.modulationMismatch) {
      this.carrierRotationPhase_ = 0;
      return points;
    }

    // Apply base rotation rate, scaled by modulation order difference
    const orderScale = this.getMismatchOrderScale_(state.actualModulation, state.configuredModulation);
    this.carrierRotationPhase_ += this.MISMATCH_ROTATION_RATE_ * orderScale * 0.033; // ~30fps

    const cos = Math.cos(this.carrierRotationPhase_);
    const sin = Math.sin(this.carrierRotationPhase_);

    return points.map((p) => ({
      i: p.i * cos - p.q * sin,
      q: p.i * sin + p.q * cos,
    }));
  }

  private getMismatchOrderScale_(actual: ModulationType | null, configured: ModulationType): number {
    const order: Record<string, number> = { BPSK: 2, QPSK: 4, '8QAM': 8, '16QAM': 16 };
    const actualOrder = order[actual ?? 'QPSK'] ?? 4;
    const configuredOrder = order[configured] ?? 4;
    const ratio = actualOrder / configuredOrder;
    return ratio > 1 ? 1 + 0.2 * Math.log2(ratio) : 0.8;
  }

  /**
   * Apply phase rotation from frequency offset.
   * Offset causes constellation to rotate continuously.
   */
  private applyFrequencyOffset_(points: { i: number; q: number }[], frequencyOffset_Hz: number): { i: number; q: number }[] {
    // Scale down frequency offset for visible rotation (avoid spinning too fast)
    const scaledOffset = frequencyOffset_Hz / 1000; // kHz scale
    const phase = 2 * Math.PI * scaledOffset * (Date.now() / 1000);
    const cos = Math.cos(phase);
    const sin = Math.sin(phase);

    return points.map((p) => ({
      i: p.i * cos - p.q * sin,
      q: p.i * sin + p.q * cos,
    }));
  }

  private getConstellationPoints_(modulation: ModulationType | string): { i: number; q: number }[] {
    switch (modulation) {
      case 'BPSK':
        return [
          { i: -1, q: 0 },
          { i: 1, q: 0 },
        ];
      case 'QPSK': {
        const qpskVal = 0.707;
        return [
          { i: qpskVal, q: qpskVal },
          { i: -qpskVal, q: qpskVal },
          { i: -qpskVal, q: -qpskVal },
          { i: qpskVal, q: -qpskVal },
        ];
      }
      case '8QAM':
        return [
          { i: 1, q: 0 },
          { i: 0.707, q: 0.707 },
          { i: 0, q: 1 },
          { i: -0.707, q: 0.707 },
          { i: -1, q: 0 },
          { i: -0.707, q: -0.707 },
          { i: 0, q: -1 },
          { i: 0.707, q: -0.707 },
        ];
      case '16QAM': {
        // Unit average energy: levels +-1/sqrt(10), +-3/sqrt(10) (Proakis, E_avg = 10 d^2), matching the noise sigma
        const v = 1 / Math.sqrt(10);
        const points: { i: number; q: number }[] = [];
        for (let ii = -1.5; ii <= 1.5; ii++) {
          for (let qq = -1.5; qq <= 1.5; qq++) {
            points.push({ i: ii * v * 2, q: qq * v * 2 });
          }
        }
        return points;
      }
      default:
        return [
          { i: 0.707, q: 0.707 },
          { i: -0.707, q: 0.707 },
          { i: -0.707, q: -0.707 },
          { i: 0.707, q: -0.707 },
        ];
    }
  }

  private drawConstellationRealistic_(ctx: CanvasRenderingContext2D, points: { i: number; q: number }[], cx: number, cy: number, scale: number, state: IQSignalInfo): void {
    // Symbol scatter from the effective Es/N0 (thermal + interference + the
    // ADC's quantization and clipping noise, all already in it)
    const effectiveCn = state.effectiveCnRatio_dB ?? state.cnRatio_dB;
    const totalNoiseSpread = IQConstellationAdapter.noiseSpreadForEsN0(IQConstellationAdapter.esN0Of_(state));

    const samplesPerPoint = this.getSamplesPerPoint_(effectiveCn);

    // Determine color based on lock state AND ADC status
    const color = this.getConstellationColor_(state);

    ctx.fillStyle = color;

    // Draw noisy samples with combined noise spread
    for (const point of points) {
      for (let s = 0; s < samplesPerPoint; s++) {
        const { z0, z1 } = this.boxMullerGaussian_();
        const noiseI = z0 * totalNoiseSpread;
        const noiseQ = z1 * totalNoiseSpread;

        const x = cx + (point.i + noiseI) * scale;
        const y = cy - (point.q + noiseQ) * scale;

        ctx.beginPath();
        ctx.arc(x, y, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Draw ideal constellation reference points
    // Visibility based on signal quality: hidden when noise, dim when degraded
    const cn = state.effectiveCnRatio_dB ?? state.cnRatio_dB;
    if (cn >= 0) {
      // Don't draw reference points for pure noise
      let refColor: string;
      if (cn < 5) {
        refColor = 'rgba(255, 255, 255, 0.15)'; // Very dim - degraded
      } else if (cn < 8) {
        refColor = 'rgba(255, 255, 255, 0.3)'; // Dim - marginal
      } else if (state.hasLock) {
        refColor = '#00ff80'; // Bright green - locked, great
      } else {
        refColor = 'rgba(255, 255, 255, 0.5)'; // Medium - good but not locked
      }
      ctx.fillStyle = refColor;
      for (const point of points) {
        const x = cx + point.i * scale;
        const y = cy - point.q * scale;
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /**
   * Get constellation color based on C/N ratio, lock state, and ADC status.
   * >= 8 dB: green (great signal)
   * 5-8 dB: yellow (marginal)
   * 0-5 dB: orange (degraded)
   * < 0 dB: red (just noise)
   */
  private getConstellationColor_(state: IQSignalInfo): string {
    // Color based on C/N ratio (use effective C/N if available)
    const cn = state.effectiveCnRatio_dB ?? state.cnRatio_dB;

    // Noise takes priority - always gray when C/N < 0
    if (cn < 0) {
      return 'rgba(128, 128, 128, 0.4)'; // Gray - just noise
    }

    // ADC clipping status (only relevant when there's signal)
    const adcStatus = state.adcDegradation?.status;
    if (adcStatus === 'severe-clipping') {
      return 'rgba(255, 0, 0, 0.6)'; // Red - severe clipping
    }
    if (adcStatus === 'clipping') {
      return 'rgba(255, 100, 0, 0.6)'; // Orange - clipping
    }

    if (cn < 5) {
      return 'rgba(255, 80, 80, 0.6)'; // Red - degraded signal
    }
    if (cn < 8) {
      return 'rgba(255, 200, 0, 0.6)'; // Yellow - marginal signal
    }
    // >= 8 dB: great signal
    if (state.hasLock) {
      return 'rgba(0, 255, 128, 0.6)'; // Green - locked, great signal
    }
    if (state.modulationMismatch) {
      return 'rgba(255, 165, 0, 0.6)'; // Orange - wrong modulation config
    }
    return 'rgba(100, 255, 100, 0.6)'; // Light green - good signal, not locked
  }

  private getSamplesPerPoint_(cnRatio_dB: number): number {
    // More samples when C/N is low (to show spread)
    // Fewer when C/N is high (tight clusters visible with fewer points)
    if (cnRatio_dB < 0) return 50; // Just noise - many samples
    if (cnRatio_dB < 5) return 40; // Degraded
    if (cnRatio_dB < 8) return 30; // Marginal
    if (cnRatio_dB < 12) return 25; // Good
    if (cnRatio_dB < 15) return 20; // Great
    return 15; // Excellent
  }

  public dispose(): void {
    if (this.drawHandler_) {
      EventBus.getInstance().off(Events.DRAW, this.drawHandler_);
      this.drawHandler_ = null;
    }

    if (this.animationFrameId_) {
      cancelAnimationFrame(this.animationFrameId_);
      this.animationFrameId_ = null;
    }

    this.statusContainer_?.remove();
    this.canvas_.remove();
  }
}
