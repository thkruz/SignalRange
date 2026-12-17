/**
 * @file engine-controls - The SDR program's controls for the wideband receiver engine
 * @description Phase 51 stage 1. Runs a HackRF at 8 MS/s through the worker engine and shows what it reports: the
 * spectrum on the program's display, and a continuity read-out that says what is known about lost samples and what
 * cannot be known. Display only in this stage: the engine has no demodulator or audio yet. Receive only.
 *
 * Test ids: ham-engine, ham-engine-start, ham-engine-test, ham-engine-stop, ham-engine-status, ham-engine-verdict,
 * ham-engine-detail. The root carries data-state, data-verdict, data-fps and data-long-tasks.
 */

import { type EngineDiagnostics, type SdrEngine, webUsbAvailable } from '@app/sdr/engine/engine-client';
import { button, h } from '../ui/ui-kit';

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

const mhz = (hz: number): string => `${(hz / 1e6).toFixed(3)} MHz`;

function statusText(d: EngineDiagnostics): string {
  switch (d.state) {
    case 'idle':
      return 'Wideband receiver is off. It shows 8 MHz of spectrum at once; no audio in this build.';
    case 'starting':
      return 'Starting the wideband receiver...';
    case 'stopping':
      return 'Stopping, and comparing what the radio sent with what arrived...';
    case 'lost':
      return `The radio stopped answering (${d.message || 'unplugged'}). Plug it back in: reception restarts by itself.`;
    case 'error':
      return d.message || 'The wideband receiver stopped.';
    default: {
      const firmware = d.info?.firmware ? `, firmware ${d.info.firmware}` : '';
      const rate = ((d.info?.sampleRateHz ?? 0) / 1e6).toFixed(0);

      return `${d.info?.label ?? 'Radio'}${firmware}. Receiving only, uncalibrated. Centre ${mhz(d.info?.centerFrequencyHz ?? 0)}, ${rate} MS/s. Display only: no audio in this build.`;
    }
  }
}

export function buildEngineControls(engine: SdrEngine, o: { tunedHz: () => number; say: (msg: string, kind: 'info' | 'warning') => void }): EngineControls {
  const status = h('div', { class: 'ham-real-status small', id: 'ham-engine-status', 'data-testid': 'ham-engine-status', role: 'status' });
  const verdict = h('div', { class: 'ham-engine-verdict', id: 'ham-engine-verdict', 'data-testid': 'ham-engine-verdict' });
  const detail = h('dl', { class: 'ham-engine-detail', id: 'ham-engine-detail', 'data-testid': 'ham-engine-detail' });
  const start = button('ham-engine-start', 'Wideband receiver, 8 MS/s (USB)', () => void engine.start('hackrf', { centerFrequencyHz: Math.round(o.tunedHz()) }), 'ham-sdr-tool');
  const test = button('ham-engine-test', 'Wideband test signal', () => void engine.start('test-signal', { centerFrequencyHz: Math.round(o.tunedHz()) }), 'ham-sdr-tool');
  const stop = button('ham-engine-stop', 'Stop wideband receiver', () => engine.stop(), 'ham-sdr-tool');
  const el = h(
    'div',
    { class: 'ham-real-radio ham-engine', id: 'ham-engine', 'data-testid': 'ham-engine' },
    status,
    h('div', { class: 'ham-real-buttons' }, start, test, stop),
    verdict,
    detail
  );
  let lastDetail = '';
  let lastSaid = '';
  const row = (name: string, value: string): string => `${name}\u0001${value}`;
  const sync = (): void => {
    const d = engine.diagnostics();
    const idle = d.state === 'idle' || d.state === 'error';
    start.hidden = !idle || !webUsbAvailable();
    test.hidden = !idle;
    stop.hidden = idle;
    el.dataset.state = d.state;
    el.dataset.verdict = d.continuity?.verdict ?? '';
    el.dataset.fps = String(d.framesPerSecond);
    el.dataset.longTasks = String(d.longTasks);
    el.dataset.recoveries = String(d.recoveries);
    if (d.state === 'error' && d.message && d.message !== lastSaid) {
      lastSaid = d.message;
      o.say(d.message, 'warning');
    }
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
      row('Stream breaks', `${r.discontinuities}${d.recoveries ? `, recovered ${d.recoveries} time${d.recoveries === 1 ? '' : 's'}` : ''}`),
    ];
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
