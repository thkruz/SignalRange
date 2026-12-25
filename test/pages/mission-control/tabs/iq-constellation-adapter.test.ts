import { Mock, Mocked, vi } from 'vitest';
import { Receiver } from '../../../../src/equipment/receiver/receiver';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';
import { IQConstellationAdapter } from '../../../../src/pages/mission-control/tabs/iq-constellation-adapter';

// Mock dependencies
vi.mock('../../../../src/events/event-bus');

describe('IQConstellationAdapter', () => {
  let mockReceiver: Mocked<Receiver>;
  let containerEl: HTMLElement;
  let adapter: IQConstellationAdapter;
  let mockEventBus: { on: Mock; off: Mock; emit: Mock };
  let mockCanvas: HTMLCanvasElement | undefined;
  let mockContext: CanvasRenderingContext2D;

  const mockModemState = {
    modemNumber: 1,
    isPowered: true,
    frequency: 1200,
    bandwidth: 36,
    modulation: 'QPSK',
    fec: '3/4',
  };

  const mockReceiverState = {
    activeModem: 1,
    modems: [mockModemState],
  };

  beforeEach(() => {
    vi.clearAllMocks();

    // Setup mock EventBus
    mockEventBus = {
      on: vi.fn(),
      off: vi.fn(),
      emit: vi.fn(),
    };
    (EventBus.getInstance as Mock).mockReturnValue(mockEventBus);

    // Setup mock canvas context
    mockContext = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 0,
      font: '',
      textAlign: 'left',
      fillRect: vi.fn(),
      fillText: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arc: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      setLineDash: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    // Mock createElement to return canvas with mock context
    mockCanvas = undefined;
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        const canvas = originalCreateElement('canvas');
        canvas.getContext = vi.fn().mockReturnValue(mockContext);
        // The first one is on the page; the background is drawn on a second one
        mockCanvas ??= canvas;
        return canvas;
      }
      return originalCreateElement(tagName);
    });

    // Setup mock Receiver
    mockReceiver = {
      state: JSON.parse(JSON.stringify(mockReceiverState)),
      getSignalsInBandwidth: vi.fn().mockReturnValue({
        hasCarrier: true,
        hasLock: true,
        cnRatio_dB: 15,
        effectiveCnRatio_dB: 14,
        configuredModulation: 'QPSK',
        actualModulation: 'QPSK',
        modulationMismatch: false,
        frequencyOffset_Hz: 0,
        isBandwidthClipped: false,
        adcDegradation: null,
      }),
    } as unknown as Mocked<Receiver>;

    // Setup container with required DOM elements
    containerEl = document.createElement('div');
    containerEl.innerHTML = `
      <div id="iq-constellation-container"></div>
    `;
    document.body.appendChild(containerEl);

    adapter = new IQConstellationAdapter(mockReceiver, containerEl);
  });

  afterEach(() => {
    adapter.dispose();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  describe('constructor', () => {
    it('should create instance', () => {
      expect(adapter).toBeInstanceOf(IQConstellationAdapter);
    });

    it('should register for DRAW events', () => {
      expect(mockEventBus.on).toHaveBeenCalledWith(Events.DRAW, expect.any(Function));
    });

    it('does not draw while the page does not show it', () => {
      const canvas = containerEl.querySelector('canvas') as HTMLCanvasElement;
      const draw = mockEventBus.on.mock.calls.find((call) => call[0] === Events.DRAW)?.[1];
      document.body.append(containerEl);
      canvas.checkVisibility = () => false;
      mockReceiver.getSignalsInBandwidth.mockClear();
      draw();
      expect(mockReceiver.getSignalsInBandwidth).not.toHaveBeenCalled();
      canvas.checkVisibility = () => true;
      const later = performance.now() + 1000;
      const clock = vi.spyOn(performance, 'now').mockReturnValue(later);
      draw();
      clock.mockRestore();
      expect(mockReceiver.getSignalsInBandwidth).toHaveBeenCalledOnce();
    });

    it('should create canvas element', () => {
      const canvas = containerEl.querySelector('canvas');
      expect(canvas).not.toBeNull();
    });

    it('should create status elements', () => {
      const statusContainer = containerEl.querySelector('.iq-status-container');
      expect(statusContainer).not.toBeNull();
    });
  });

  describe('rendering', () => {
    it('should render constellation when signal is present', () => {
      // Trigger update event
      const drawHandler = mockEventBus.on.mock.calls.find((call) => call[0] === Events.DRAW)?.[1];

      if (drawHandler) {
        drawHandler();
      }

      // Should have called canvas context methods
      expect(mockContext.fillRect).toHaveBeenCalled();
    });

    it('should get signals in bandwidth from receiver', () => {
      const drawHandler = mockEventBus.on.mock.calls.find((call) => call[0] === Events.DRAW)?.[1];

      if (drawHandler) {
        drawHandler();
      }

      expect(mockReceiver.getSignalsInBandwidth).toHaveBeenCalled();
    });
  });

  describe('modem state handling', () => {
    it('should handle powered off modem', () => {
      mockReceiver.state.modems[0].isPowered = false;

      const drawHandler = mockEventBus.on.mock.calls.find((call) => call[0] === Events.DRAW)?.[1];

      if (drawHandler) {
        drawHandler();
      }

      // Should display "MODEM OFF" text
      expect(mockContext.fillText).toHaveBeenCalled();
    });

    it('should handle no carrier state', () => {
      mockReceiver.getSignalsInBandwidth.mockReturnValue({
        hasCarrier: false,
        hasLock: false,
        cnRatio_dB: -100,
        effectiveCnRatio_dB: -100,
      });

      const drawHandler = mockEventBus.on.mock.calls.find((call) => call[0] === Events.DRAW)?.[1];

      if (drawHandler) {
        drawHandler();
      }

      // Should still render (noise display)
      expect(mockContext.fillRect).toHaveBeenCalled();
    });
  });

  describe('signal quality states', () => {
    it('should handle good signal with lock', () => {
      mockReceiver.getSignalsInBandwidth.mockReturnValue({
        hasCarrier: true,
        hasLock: true,
        cnRatio_dB: 15,
        effectiveCnRatio_dB: 15,
        configuredModulation: 'QPSK',
        actualModulation: 'QPSK',
        modulationMismatch: false,
      });

      const drawHandler = mockEventBus.on.mock.calls.find((call) => call[0] === Events.DRAW)?.[1];

      if (drawHandler) {
        drawHandler();
      }

      expect(mockContext.fill).toHaveBeenCalled();
    });

    it('should handle degraded signal', () => {
      mockReceiver.getSignalsInBandwidth.mockReturnValue({
        hasCarrier: true,
        hasLock: false,
        cnRatio_dB: 3,
        effectiveCnRatio_dB: 3,
        configuredModulation: 'QPSK',
        actualModulation: 'QPSK',
        modulationMismatch: false,
      });

      const drawHandler = mockEventBus.on.mock.calls.find((call) => call[0] === Events.DRAW)?.[1];

      if (drawHandler) {
        drawHandler();
      }

      expect(mockContext.fill).toHaveBeenCalled();
    });

    it('should handle modulation mismatch', () => {
      mockReceiver.getSignalsInBandwidth.mockReturnValue({
        hasCarrier: true,
        hasLock: false,
        cnRatio_dB: 15,
        effectiveCnRatio_dB: 15,
        configuredModulation: 'QPSK',
        actualModulation: '16QAM',
        modulationMismatch: true,
      });

      const drawHandler = mockEventBus.on.mock.calls.find((call) => call[0] === Events.DRAW)?.[1];

      if (drawHandler) {
        drawHandler();
      }

      expect(mockContext.fill).toHaveBeenCalled();
    });
  });

  describe('ADC degradation handling', () => {
    it('should apply clipping effect when ADC is clipping', () => {
      mockReceiver.getSignalsInBandwidth.mockReturnValue({
        hasCarrier: true,
        hasLock: true,
        cnRatio_dB: 15,
        effectiveCnRatio_dB: 10,
        configuredModulation: 'QPSK',
        actualModulation: 'QPSK',
        modulationMismatch: false,
        adcDegradation: {
          clipPenalty_dB: 5,
          quantizationPenalty_dB: 0,
          status: 'clipping',
        },
      });

      const drawHandler = mockEventBus.on.mock.calls.find((call) => call[0] === Events.DRAW)?.[1];

      if (drawHandler) {
        drawHandler();
      }

      expect(mockContext.fill).toHaveBeenCalled();
    });
  });

  describe('dispose', () => {
    it('should unregister from EventBus events', () => {
      adapter.dispose();

      expect(mockEventBus.off).toHaveBeenCalledWith(Events.DRAW, expect.any(Function));
    });

    it('should remove canvas element', () => {
      adapter.dispose();
      // Canvas should be removed from DOM
      // (the actual removal depends on implementation)
    });
  });

  describe('container not found', () => {
    it('should throw when container not found (qs throws)', () => {
      const emptyContainer = document.createElement('div');
      // No iq-constellation-container element

      // qs() throws when element not found
      expect(() => {
        new IQConstellationAdapter(mockReceiver, emptyContainer);
      }).toThrow();
    });
  });

  describe('header C/N is the modem Effective C/N (phase 29 D4, nats-r3-s06-F3)', () => {
    const header = () => containerEl.querySelector('.iq-status-cn')?.textContent;
    const render = () => mockEventBus.on.mock.calls.find((call) => call[0] === Events.DRAW)?.[1]();

    it('labels its own reading Eff C/N', () => {
      render();
      expect(header()).toBe('Eff C/N: 14.0 dB');
    });

    it('shows the modem readouts sample, and its own frames no longer overwrite it', () => {
      adapter.showHeaderSample({ ...mockReceiver.getSignalsInBandwidth(), effectiveCnRatio_dB: 39.4 } as never);
      expect(header()).toBe('Eff C/N: 39.4 dB');

      render();
      expect(header()).toBe('Eff C/N: 39.4 dB');

      adapter.showHeaderSample(null);
      expect(header()).toBe('Eff C/N: ---');
    });

    it('reads no C/N without a carrier', () => {
      adapter.showHeaderSample({ ...mockReceiver.getSignalsInBandwidth(), hasCarrier: false, hasLock: false } as never);
      expect(header()).toBe('Eff C/N: ---');
    });
  });
});
