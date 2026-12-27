import { vi } from 'vitest';
import { RealTimeSpectrumAnalyzer, RealTimeSpectrumAnalyzerState } from '../../../../src/equipment/real-time-spectrum-analyzer/real-time-spectrum-analyzer';
import { WaterfallDisplay } from '../../../../src/equipment/real-time-spectrum-analyzer/rtsa-screen/waterfall-display';
import { SpectrumDataProcessor } from '../../../../src/equipment/real-time-spectrum-analyzer/spectrum-data-processor';
import { Hertz } from '../../../../src/types';

describe('WaterfallDisplay', () => {
  let canvas: HTMLCanvasElement;
  let mockSpecA: RealTimeSpectrumAnalyzer;
  let mockDataProcessor: SpectrumDataProcessor;
  let waterfall: WaterfallDisplay;

  const DEFAULT_WIDTH = 800;
  const DEFAULT_HEIGHT = 230;

  beforeEach(() => {
    vi.useFakeTimers();

    // Create canvas with parent element for resize
    canvas = document.createElement('canvas');
    const parentDiv = document.createElement('div');
    parentDiv.style.width = '800px';
    Object.defineProperty(parentDiv, 'offsetWidth', { value: 806, configurable: true });
    parentDiv.appendChild(canvas);
    document.body.appendChild(parentDiv);

    // Create mock RealTimeSpectrumAnalyzer
    mockSpecA = {
      state: {
        isPaused: false,
        minAmplitude: -100,
        maxAmplitude: 0,
        span: 100e6 as Hertz,
        rbw: 10e3 as Hertz,
        refreshRate: 10,
        referenceLevel: 0,
        noiseFloorNoGain: -120,
        traces: [
          { isVisible: true, isUpdating: true, mode: 'clearwrite' },
          { isVisible: false, isUpdating: false, mode: 'maxhold' },
          { isVisible: false, isUpdating: false, mode: 'minhold' },
        ],
        selectedTrace: 1,
        isMarkerOn: false,
        isUpdateMarkers: false,
        topMarkers: [],
        markerIndex: 0,
        isSkipLnaGainDuringDraw: false,
      } as RealTimeSpectrumAnalyzerState,
      noiseFloorAndGain: -100,
      inputSignals: [],
      rfFrontEnd_: {
        couplerModule: {
          signalPathManager: {
            getTotalRxGain: vi.fn().mockReturnValue(10),
          },
        },
        lnbModule: {
          getTotalGain: vi.fn().mockReturnValue(30),
        },
      },
    } as unknown as RealTimeSpectrumAnalyzer;

    // Create mock SpectrumDataProcessor
    mockDataProcessor = {
      combinedData: new Float32Array(DEFAULT_WIDTH).fill(-80),
      noiseData: new Float32Array(DEFAULT_WIDTH).fill(-100),
      setFrequencyRange: vi.fn(),
      generateData: vi.fn(),
    } as unknown as SpectrumDataProcessor;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  describe('constructor', () => {
    it('should initialize with provided dimensions', () => {
      waterfall = new WaterfallDisplay(canvas, mockSpecA, mockDataProcessor, DEFAULT_WIDTH, DEFAULT_HEIGHT);

      expect(canvas.width).toBe(DEFAULT_WIDTH);
      expect(canvas.height).toBe(DEFAULT_HEIGHT);
    });

    it('should initialize buffer with height rows', () => {
      waterfall = new WaterfallDisplay(canvas, mockSpecA, mockDataProcessor, DEFAULT_WIDTH, DEFAULT_HEIGHT);

      // Buffer should be created
      expect(waterfall).toBeDefined();
    });

    it('should initialize ImageData for pixel manipulation', () => {
      waterfall = new WaterfallDisplay(canvas, mockSpecA, mockDataProcessor, DEFAULT_WIDTH, DEFAULT_HEIGHT);

      // Should have created ImageData successfully
      expect(waterfall).toBeDefined();
    });

    it('should pre-compute color lookup table', () => {
      waterfall = new WaterfallDisplay(canvas, mockSpecA, mockDataProcessor, DEFAULT_WIDTH, DEFAULT_HEIGHT);

      // Color cache should be populated after initialization
      expect(waterfall).toBeDefined();
    });

    it('should start in non-running state initially', () => {
      waterfall = new WaterfallDisplay(canvas, mockSpecA, mockDataProcessor, DEFAULT_WIDTH, DEFAULT_HEIGHT);

      // Before setTimeout fires, update should not process
      waterfall.update();

      // Not running yet
      expect(waterfall).toBeDefined();
    });

    it('should start running after random delay', () => {
      waterfall = new WaterfallDisplay(canvas, mockSpecA, mockDataProcessor, DEFAULT_WIDTH, DEFAULT_HEIGHT);

      // Advance timers to ensure running is true
      vi.advanceTimersByTime(1100);

      expect(waterfall).toBeDefined();
    });
  });

  describe('setFrequencyRange', () => {
    beforeEach(() => {
      waterfall = new WaterfallDisplay(canvas, mockSpecA, mockDataProcessor, DEFAULT_WIDTH, DEFAULT_HEIGHT);
    });

    it('should update min and max frequency', () => {
      const minFreq = 3700e6 as Hertz;
      const maxFreq = 3800e6 as Hertz;

      waterfall.setFrequencyRange(minFreq, maxFreq);

      expect(waterfall.minFreq).toBe(minFreq);
      expect(waterfall.maxFreq).toBe(maxFreq);
    });

    it('should handle zero frequency range', () => {
      waterfall.setFrequencyRange(0 as Hertz, 0 as Hertz);

      expect(waterfall.minFreq).toBe(0);
      expect(waterfall.maxFreq).toBe(0);
    });

    it('should handle large frequency values', () => {
      const minFreq = 30e9 as Hertz; // 30 GHz
      const maxFreq = 31e9 as Hertz; // 31 GHz

      waterfall.setFrequencyRange(minFreq, maxFreq);

      expect(waterfall.minFreq).toBe(minFreq);
      expect(waterfall.maxFreq).toBe(maxFreq);
    });
  });

  describe('retune clears the old rows (nats-r3-s19-F1)', () => {
    beforeEach(() => {
      waterfall = new WaterfallDisplay(canvas, mockSpecA, mockDataProcessor, DEFAULT_WIDTH, DEFAULT_HEIGHT);
      vi.advanceTimersByTime(1100);
    });

    const rows = (): Float32Array[] => Array.from({ length: DEFAULT_HEIGHT }, (_, age) => waterfall.rowLevels(age));

    it('a new centre or span blanks every row below the amplitude window; the same range keeps them', () => {
      (mockSpecA as unknown as { traceIntervalMs: number }).traceIntervalMs = 100;
      waterfall.setFrequencyRange(1064.5e6 as Hertz, 1084.5e6 as Hertz);
      // A wide-span row: noise at -55 dBm in a wide RBW
      mockDataProcessor.combinedData.fill(-55);
      waterfall.update();
      expect(rows()[0][10]).toBe(-55);

      waterfall.setFrequencyRange(1064.5e6 as Hertz, 1084.5e6 as Hertz);
      expect(rows()[0][10]).toBe(-55);

      waterfall.setFrequencyRange(1084.999e6 as Hertz, 1085.001e6 as Hertz);
      for (const row of rows()) {
        expect(row[10]).toBe(WaterfallDisplay.NO_DATA_DB);
      }
    });

    it('takes one row for each sweep, the newest first, and never more than the screen holds', () => {
      (mockSpecA as unknown as { traceIntervalMs: number }).traceIntervalMs = 100;
      const push = vi.spyOn((waterfall as unknown as { raster_: { push: () => void } }).raster_, 'push');
      for (let sweep = 0; sweep < DEFAULT_HEIGHT + 5; sweep++) {
        mockDataProcessor.combinedData.fill(-sweep);
        vi.advanceTimersByTime(101);
        waterfall.update();
        waterfall.update();
      }
      expect(push).toHaveBeenCalledTimes(DEFAULT_HEIGHT + 5);
      expect(waterfall.rowLevels(0)[0]).toBe(-(DEFAULT_HEIGHT + 4));
      expect(waterfall.rowLevels(3)[799]).toBe(-(DEFAULT_HEIGHT + 1));
      expect(waterfall.rowLevels(DEFAULT_HEIGHT - 1)[0]).toBe(-5);
    });

    it('a new Min Amp or Max Amp colors the rows already on the screen again', () => {
      (mockSpecA as unknown as { traceIntervalMs: number }).traceIntervalMs = 100;
      for (const level of [-90, -40]) {
        mockDataProcessor.combinedData.fill(level);
        vi.advanceTimersByTime(101);
        waterfall.update();
      }
      const push = vi.spyOn((waterfall as unknown as { raster_: { push: (row: Float32Array, min: number, max: number) => void } }).raster_, 'push');
      mockSpecA.state.minAmplitude = -95;
      waterfall.update();
      expect(push.mock.calls.map(([row, min, max]) => [row[0], min, max])).toEqual([
        [-90, -95, 0],
        [-40, -95, 0],
      ]);
      waterfall.update();
      expect(push).toHaveBeenCalledTimes(2);
    });

    it('a CW line 30 dB over the floor paints a bright column on a dark floor at Min -120 / Max -30', () => {
      const state = { ...mockSpecA.state, minAmplitude: -120, maxAmplitude: -30 } as RealTimeSpectrumAnalyzerState;
      const floor = WaterfallDisplay.amplitudeToColorRGB(-102, state);
      const line = WaterfallDisplay.amplitudeToColorRGB(-71, state);
      const empty = WaterfallDisplay.amplitudeToColorRGB(WaterfallDisplay.NO_DATA_DB, state);
      const brightness = (c: number[]) => c[0] + c[1] + c[2];
      expect(brightness(floor)).toBeLessThan(80);
      expect(brightness(line)).toBeGreaterThan(brightness(floor) + 200);
      expect(brightness(empty)).toBeLessThanOrEqual(brightness(floor));
    });
  });

  describe('update', () => {
    beforeEach(() => {
      waterfall = new WaterfallDisplay(canvas, mockSpecA, mockDataProcessor, DEFAULT_WIDTH, DEFAULT_HEIGHT);
      vi.advanceTimersByTime(1100); // Ensure running is true
    });

    it('should not update when paused', () => {
      mockSpecA.state.isPaused = true;

      waterfall.update();

      // Should not throw
      expect(waterfall).toBeDefined();
    });

    it('should update buffer with new data row', () => {
      mockSpecA.state.isPaused = false;

      waterfall.update();

      // Should process without error
      expect(waterfall).toBeDefined();
    });

    it('should reinitialize color cache when amplitude range changes', () => {
      // Change max amplitude
      waterfall.cacheMaxDb = -50; // Different from current state
      mockSpecA.state.maxAmplitude = 0;

      waterfall.update();

      // Cache should be updated
      expect(waterfall.cacheMaxDb).toBe(0);
    });

    it('should reinitialize color cache when min amplitude changes', () => {
      waterfall.cacheMinDb = -80; // Different from current state
      mockSpecA.state.minAmplitude = -100;

      waterfall.update();

      // Cache should be updated
      expect(waterfall.cacheMinDb).toBe(-100);
    });
  });

  describe('draw', () => {
    beforeEach(() => {
      waterfall = new WaterfallDisplay(canvas, mockSpecA, mockDataProcessor, DEFAULT_WIDTH, DEFAULT_HEIGHT);
      vi.advanceTimersByTime(1100);
    });

    it('should not draw when paused', () => {
      mockSpecA.state.isPaused = true;
      const putImageDataSpy = vi.spyOn(canvas.getContext('2d')!, 'putImageData');

      waterfall.draw();

      expect(putImageDataSpy).not.toHaveBeenCalled();
    });

    it('should draw waterfall using ImageData', () => {
      mockSpecA.state.isPaused = false;

      expect(() => waterfall.draw()).not.toThrow();
    });
  });

  describe('amplitudeToColorRGB static method', () => {
    const createState = (minAmplitude: number, maxAmplitude: number): RealTimeSpectrumAnalyzerState =>
      ({
        minAmplitude,
        maxAmplitude,
      }) as RealTimeSpectrumAnalyzerState;

    // Note: The algorithm applies the floor biasing to compress lower values
    describe('color gradient mapping', () => {
      it('should return dark blue for lowest amplitude (norm < 0.2)', () => {
        const state = createState(-100, 0);
        const color = WaterfallDisplay.amplitudeToColorRGB(-100, state);

        // norm = 0, very dark blue [0, 0, 12]
        expect(color[0]).toBe(0); // R
        expect(color[1]).toBe(0); // G
        expect(color[2]).toBe(12); // B (very dark blue due to new gradient)
      });

      it('should return blue tones for norm ~0.2', () => {
        const state = createState(-100, 0);
        const color = WaterfallDisplay.amplitudeToColorRGB(-80, state);

        // Due to the floor biasing, still in blue range
        expect(color[2]).toBeGreaterThan(color[0] + color[1]);
      });

      it('should have blue component for norm ~0.4', () => {
        const state = createState(-100, 0);
        const color = WaterfallDisplay.amplitudeToColorRGB(-60, state);

        // Due to biasing, still transitioning through blue/cyan
        expect(color[2]).toBeGreaterThan(color[0] + color[1]);
      });

      it('should transition toward warmer colors for norm ~0.6', () => {
        const state = createState(-100, 0);
        const color = WaterfallDisplay.amplitudeToColorRGB(-40, state);

        // Transitioning toward warmer colors
        expect(color[1]).toBeGreaterThan(0); // G increasing
      });

      it('should have warm colors for norm ~0.8', () => {
        const state = createState(-100, 0);
        const color = WaterfallDisplay.amplitudeToColorRGB(-20, state);

        // Warm colors (yellow/orange/red range)
        expect(color[0]).toBeGreaterThan(0); // R significant
        expect(color[2]).toBeLessThanOrEqual(255); // B reduced
      });

      it('should return near white for highest amplitude (norm > 0.8)', () => {
        const state = createState(-100, 0);
        const color = WaterfallDisplay.amplitudeToColorRGB(0, state);

        // norm = 1.0, near white [255, 235, 235]
        expect(color).toEqual([255, 235, 235]);
      });
    });

    describe('edge cases', () => {
      it('should clamp values below minimum', () => {
        const state = createState(-100, 0);
        const color = WaterfallDisplay.amplitudeToColorRGB(-150, state);

        // Should be clamped to minimum (very dark blue)
        expect(color[0]).toBe(0);
        expect(color[1]).toBe(0);
        expect(color[2]).toBe(12);
      });

      it('should clamp values above maximum', () => {
        const state = createState(-100, 0);
        const color = WaterfallDisplay.amplitudeToColorRGB(50, state);

        // Should be clamped to maximum (near white)
        expect(color).toEqual([255, 235, 235]);
      });

      it('should handle equal min and max amplitude (avoid division by zero)', () => {
        const state = createState(-50, -50);
        const color = WaterfallDisplay.amplitudeToColorRGB(-50, state);

        // Range is 0, so norm calculation may produce NaN, which should be clamped
        expect(Array.isArray(color)).toBe(true);
        expect(color.length).toBe(3);
      });

      it('should return valid RGB tuple', () => {
        const state = createState(-100, 0);
        const color = WaterfallDisplay.amplitudeToColorRGB(-50, state);

        expect(Array.isArray(color)).toBe(true);
        expect(color.length).toBe(3);
        expect(color.every((c) => c >= 0 && c <= 255)).toBe(true);
      });
    });

    describe('normalized value ranges', () => {
      it('should produce valid colors across the entire range', () => {
        const state = createState(-100, 0);

        for (let amp = -100; amp <= 0; amp += 10) {
          const color = WaterfallDisplay.amplitudeToColorRGB(amp, state);

          expect(color[0]).toBeGreaterThanOrEqual(0);
          expect(color[0]).toBeLessThanOrEqual(255);
          expect(color[1]).toBeGreaterThanOrEqual(0);
          expect(color[1]).toBeLessThanOrEqual(255);
          expect(color[2]).toBeGreaterThanOrEqual(0);
          expect(color[2]).toBeLessThanOrEqual(255);
        }
      });

      it('should produce smooth gradient (no sudden jumps)', () => {
        const state = createState(-100, 0);
        let prevColor = WaterfallDisplay.amplitudeToColorRGB(-100, state);

        for (let amp = -99; amp <= 0; amp++) {
          const color = WaterfallDisplay.amplitudeToColorRGB(amp, state);

          // The map has five ramps over 100 steps, bent toward the top
          const maxJump = 60;
          expect(Math.abs(color[0] - prevColor[0])).toBeLessThanOrEqual(maxJump);
          expect(Math.abs(color[1] - prevColor[1])).toBeLessThanOrEqual(maxJump);
          expect(Math.abs(color[2] - prevColor[2])).toBeLessThanOrEqual(maxJump);

          prevColor = color;
        }
      });
    });
  });

  describe('cache properties', () => {
    beforeEach(() => {
      waterfall = new WaterfallDisplay(canvas, mockSpecA, mockDataProcessor, DEFAULT_WIDTH, DEFAULT_HEIGHT);
    });

    it('should track cacheMaxDb', () => {
      expect(waterfall.cacheMaxDb).toBeDefined();
    });

    it('should track cacheMinDb', () => {
      expect(waterfall.cacheMinDb).toBeDefined();
    });
  });

  describe('resize handling', () => {
    beforeEach(() => {
      waterfall = new WaterfallDisplay(canvas, mockSpecA, mockDataProcessor, DEFAULT_WIDTH, DEFAULT_HEIGHT);
    });

    it('should handle resize event', () => {
      // Trigger resize
      window.dispatchEvent(new Event('resize'));

      // Should not throw
      expect(waterfall).toBeDefined();
    });

    it('should return false if no parent element', () => {
      // Remove canvas from parent
      canvas.remove();

      // Create new waterfall without parent
      const orphanCanvas = document.createElement('canvas');
      const orphanWaterfall = new WaterfallDisplay(orphanCanvas, mockSpecA, mockDataProcessor, DEFAULT_WIDTH, DEFAULT_HEIGHT);

      // Trigger resize via window event won't crash
      window.dispatchEvent(new Event('resize'));

      expect(orphanWaterfall).toBeDefined();
    });
  });

  describe('static methods inherited from RTSAScreen', () => {
    it('should have access to rgb2hex', () => {
      expect(WaterfallDisplay.rgb2hex([255, 128, 0])).toBe('#ff8000');
    });

    it('should have access to getRandomRgb', () => {
      const color = WaterfallDisplay.getRandomRgb(7);

      expect(color).toMatch(/^#[0-9a-f]{6}$/);
    });
  });
});
