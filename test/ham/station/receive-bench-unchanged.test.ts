import { createReadyReceiveBench, createReceiveStation } from '@app/campaigns/ham-sdr/tech/s01-station';
import { describe, expect, it } from 'vitest';
import { harness } from '../manager/harness';

const station = (build?: object) => ({
  ...createReceiveStation({
    pauseOnQuiz: false,
    seed: 4101,
    bench: createReadyReceiveBench(),
    faults: [],
    emitters: [
      {
        id: 'training',
        label: 'T',
        freqMHz: 146.55,
        mode: 'FM',
        erpDbm: 20,
        position: { xKm: 8, yKm: 0, heightM: 20 },
        polarization: 'V',
        payload: { kind: 'voice', text: 'hello there friends' },
      },
    ],
    worksheets: [],
    cards: [],
  }),
  ...(build ? { build } : {}),
});

describe('experiment 1 receive bench without a build block', () => {
  it('hears the training signal through the authored chain and refuses every build action', () => {
    const h = harness(station());
    h.advance(3);
    const r = h.m.liveReception('sdr').find((x) => x.emitterId === 'training');
    expect(r).toBeDefined();
    expect(r?.audible).toBe(true);
    expect(h.m.devices().map((d) => d.id)).toEqual(['laptop', 'sdr', 'sdr-adapter', 'sdr-coax', 'sdr-ant']);
    expect(h.actRefused({ type: 'build.add', partId: 'x' }).refusal).toBe('not-allowed');
    expect(h.actRefused({ type: 'coax.set', deviceId: 'sdr-coax', lengthM: 9 }).refusal).toBe('not-allowed');
    expect(h.m.connection('sdr.usb~laptop.usb1')).toBeDefined();
  });

  it('a build block does not alter the authored reception', () => {
    const a = harness(station());
    const b = harness(station({ parts: [], coaxTypes: ['rg58'] }));
    a.advance(3);
    b.advance(3);
    expect(b.m.liveReception('sdr')[0].rssiDbm).toBe(a.m.liveReception('sdr')[0].rssiDbm);
  });
});
