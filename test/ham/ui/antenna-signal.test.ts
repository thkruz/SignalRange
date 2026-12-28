import { afterEach, describe, expect, it } from 'vitest';
import { s11Station } from '../../../src/campaigns/ham-sdr/tech/s11-station';
import { type EngineReading, readingFromChannel } from '../../../src/ham/engine-reading';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import type { SatGeometry } from '../../../src/ham/ops/satellite-link';
import { AntennaPanel } from '../../../src/ham/ui/panels/antenna-panel';
import type { PanelContext } from '../../../src/ham/ui/station-panel';
import { SIGNALBENCH_NOT_RUNNING } from '../../../src/sdr/app/signalbench';
import { harness } from '../manager/harness';

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
});

const overhead = (): SatGeometry => ({ az: 90, el: 40, rangeKm: 900, dopplerFactor: 1, isAboveHorizon: true });

describe('the signal in the antenna panel', () => {
  it('is that of the receiver, not of the handheld that sends through the same Yagi', () => {
    const h = harness(structuredClone(s11Station), { geometry: overhead });
    h.actOk({ type: 'radio.set', deviceId: 'ht', patch: { vfoMHz: 435.9 } });
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { vfoMHz: 145.9, mode: 'FM' } });
    const panel = new AntennaPanel();
    panel.mount(document.body, { manager: h.m, act: (a) => h.m.act(a), feedback: () => undefined } as unknown as PanelContext);
    const text = (): string => {
      panel.update(h.m);

      return document.querySelector('[data-testid="ham-antenna-yagi-rssi"]')?.textContent ?? '';
    };
    expect(text()).toBe('no signal on USB SDR (downlink)');

    h.actOk({ type: 'antenna.adjust', deviceId: 'yagi', azDeg: 90, elDeg: 40 });
    // The beacon sends now and then
    const seen = Array.from({ length: 60 }, () => {
      h.advance(1, 1);

      return text();
    });
    expect(
      seen.some((t) => /^\d+(\.\d+)? dB above noise \(USB SDR \(downlink\)\)$/u.test(t)),
      [...new Set(seen)].join(' | ')
    ).toBe(true);
  });

  it('is what the receive engine measures, as the SDR program and Record reading show it', () => {
    const h = harness(structuredClone(s11Station), { geometry: overhead });
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { vfoMHz: 145.9, mode: 'CW' } });
    let reading: EngineReading | null = null;
    h.m.setReceiveEngine(() => reading);
    const panel = new AntennaPanel();
    panel.mount(document.body, { manager: h.m, act: (a) => h.m.act(a), feedback: () => undefined } as unknown as PanelContext);
    const text = (): string => {
      panel.update(h.m);

      return document.querySelector('[data-testid="ham-antenna-yagi-rssi"]')?.textContent ?? '';
    };
    expect(text()).toBe(SIGNALBENCH_NOT_RUNNING);
    const channel = { active: true, powerDbfs: -45, noiseDbfs: -76, noiseMeasured: false, squelchOpen: true };
    const of = (noiseMeasured: boolean): EngineReading => readingFromChannel({ tunedHz: 145.9e6, gainDb: 30, fullScaleFraction: 0, channel: { ...channel, noiseMeasured } });
    reading = of(false);
    expect(text()).toBe('measuring (USB SDR (downlink))');
    reading = of(true);
    expect(text()).toBe('31 dB above noise (USB SDR (downlink))');
    expect(h.m.act({ type: 'rx.record', deviceId: 'sdr' }).message).toContain('31 dB above noise');
  });
});
