import { afterEach, describe, expect, it } from 'vitest';
import { s11Station } from '../../../src/campaigns/ham-sdr/tech/s11-station';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import type { SatGeometry } from '../../../src/ham/ops/satellite-link';
import { AntennaPanel } from '../../../src/ham/ui/panels/antenna-panel';
import type { PanelContext } from '../../../src/ham/ui/station-panel';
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
      seen.some((t) => /^\d+(\.\d+)? dB \(USB SDR \(downlink\)\)$/u.test(t)),
      [...new Set(seen)].join(' | ')
    ).toBe(true);
  });
});
