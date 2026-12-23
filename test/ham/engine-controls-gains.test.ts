/**
 * @file engine-controls-gains - the LNA and VGA gain controls of the SDR program's wideband engine panel
 * The engine is a fake. Receive only: the amplifier and antenna power lines are fixed text, not controls.
 */
import { buildEngineControls } from '@app/ham/hardware/engine-controls';
import type { SdrEngine } from '@app/sdr/engine/engine-client';
import { snapGains } from '@app/sdr/engine/gains';
import { afterEach, describe, expect, it, vi } from 'vitest';

class FakeEngine {
  state = 'running';
  source = 'hackrf';
  radioKind = 'hackrf';
  config = { tunerGainDb: 'auto' as number | 'auto' };
  gains = { lnaDb: 16, vgaDb: 16 };
  fullScaleFraction: number | null = null;
  readonly calls: { lnaDb?: unknown; vgaDb?: unknown }[] = [];
  scene = { hardwareEnabled: true, transmitters: [] };
  start = vi.fn();
  stop = vi.fn();
  setGains(w: { lnaDb?: unknown; vgaDb?: unknown }) {
    this.calls.push(w);
    this.gains = snapGains(w, this.gains);

    return this.gains;
  }
  diagnostics(): unknown {
    const running = this.state === 'running';

    return {
      state: this.state,
      message: '',
      info: null,
      continuity: running
        ? {
            verdict: 'no-loss-detected',
            headline: 'ok',
            lateBlocks: 0,
            breaks: {},
            applicationLoss: false,
            report: {
              elapsedNs: 1_000_000_000n,
              samplesDelivered: 8_000_000n,
              deviceOverrunEvents: 0,
              deviceLongestOverrunBytes: 0,
              deviceSentMinusHostBytes: 0,
              transportFailures: 0,
              transportShortTransfers: 0,
              ringDroppedFrames: 0,
              applicationLostSamples: 0,
              rateErrorPpm: 0,
              rateErrorUncertaintyPpm: 0,
            },
          }
        : null,
      dsp: null,
      scene: this.scene,
      framesPerSecond: 30,
      longTasks: 0,
      longestTaskMs: 0,
      recoveries: 0,
      audio: null,
      audioOn: false,
      latency: null,
      vfo: null,
      gains: this.gains,
      fullScaleFraction: this.fullScaleFraction,
    };
  }
}

function setup() {
  const engine = new FakeEngine();
  const controls = buildEngineControls(engine as unknown as SdrEngine, { tunedHz: () => 98.3e6, view: () => ({ centerHz: 98.3e6, spanHz: 2e6 }), realRadio: true, say: () => {} });
  document.body.append(controls.el);
  const q = (id: string): HTMLElement => document.querySelector(`[data-testid="${id}"]`) as HTMLElement;

  return { engine, controls, q };
}
const slide = (el: HTMLElement, v: number): void => {
  (el as HTMLInputElement).value = String(v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('engine controls: receive gains', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('shows the gains only while a real radio runs', () => {
    const { engine, controls, q } = setup();
    expect(q('ham-engine-gains').hidden).toBe(false);
    engine.source = 'test-signal';
    controls.sync();
    expect(q('ham-engine-gains').hidden).toBe(true);
    engine.source = 'hackrf';
    engine.state = 'idle';
    controls.sync();
    expect(q('ham-engine-gains').hidden).toBe(true);
    engine.state = 'running';
    controls.sync();
    expect(q('ham-engine-gains').hidden).toBe(false);
  });

  it('has named, stepped, keyboard-operable controls showing dB', () => {
    const { q } = setup();
    const lna = q('ham-engine-gain-lna') as HTMLInputElement;
    const vga = q('ham-engine-gain-vga') as HTMLInputElement;
    expect(lna.type).toBe('range');
    expect(lna.getAttribute('aria-label')).toBe('LNA gain');
    expect([lna.min, lna.max, lna.step]).toEqual(['0', '40', '8']);
    expect(vga.getAttribute('aria-label')).toBe('VGA gain');
    expect([vga.min, vga.max, vga.step]).toEqual(['0', '62', '2']);
    expect(q('ham-engine-gain-lna-value').textContent).toBe('16 dB');
    expect(q('ham-engine-gain-vga-value').textContent).toBe('16 dB');
    expect(document.querySelector('label[for="ham-engine-gain-lna"]')?.textContent).toBe('LNA gain');
  });

  it('sends one setGains per change, at once, and shows the snapped value', () => {
    const { engine, q } = setup();
    slide(q('ham-engine-gain-lna'), 32);
    expect(engine.calls).toEqual([{ lnaDb: 32 }]);
    expect(q('ham-engine-gain-lna-value').textContent).toBe('32 dB');
    slide(q('ham-engine-gain-vga'), 41);
    expect(engine.calls).toHaveLength(2);
    expect(engine.gains).toEqual({ lnaDb: 32, vgaDb: 42 });
    expect(q('ham-engine-gain-vga-value').textContent).toBe('42 dB');
  });

  it('does not overwrite a control that has focus, and does once focus leaves', () => {
    const { engine, controls, q } = setup();
    const lna = q('ham-engine-gain-lna') as HTMLInputElement;
    lna.focus();
    expect(document.activeElement).toBe(lna);
    lna.value = '24';
    engine.gains = { lnaDb: 8, vgaDb: 16 };
    controls.sync();
    expect(lna.value).toBe('24');
    lna.blur();
    controls.sync();
    expect(lna.value).toBe('8');
  });

  it('shows the amplifier and antenna power as fixed text, with no control for either', () => {
    const { q } = setup();
    expect(q('ham-engine-amp-locked').textContent).toBe('RF amplifier: off (locked)');
    expect(q('ham-engine-antpower-locked').textContent).toBe('Antenna power: off (locked)');
    const inputs = q('ham-engine-gains').querySelectorAll('input, button, select');
    expect(Array.from(inputs).map((i) => i.id)).toEqual(['ham-engine-gain-lna', 'ham-engine-gain-vga']);
  });

  it('warns of overload above 0.1 percent and not below', () => {
    const { engine, controls, q } = setup();
    const rows = () => document.querySelector('[data-testid="ham-engine-detail"]')?.textContent ?? '';
    engine.fullScaleFraction = 0.0005;
    controls.sync();
    expect(q('ham-engine').dataset.overload).toBe('false');
    expect(rows()).not.toContain('Overload');
    engine.fullScaleFraction = 0.05;
    controls.sync();
    expect(q('ham-engine').dataset.overload).toBe('true');
    expect(rows()).toContain('5.0% of the 8-bit readings (I and Q) at full scale');
    expect(rows()).toContain('Overload');
  });
});
