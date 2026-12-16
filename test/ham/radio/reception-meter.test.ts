import { writeFileSync } from 'node:fs';
import { fmVoiceReceiveBandwidth } from '@app/experiments/fm-voice-receive-bandwidth';
import type { ReceptionResult } from '@app/ham/ham-types';
import { evaluateReception } from '@app/ham/radio/reception-model';
import { sUnits } from '@app/ham/ui/sdr/sdr-math';
import { describe, expect, it } from 'vitest';
import { harness } from '../manager/harness';
import { emission, receiver, SDR_PROFILE } from './fixtures';

type Meter = { meterDbm: number; rssiDbm: number; inFilterDbm: number; noiseDensityDbmHz: number };

const FILTERS = [15000, 12500, 9000, 6000, 3000];

function strong(patch: { vfoMHz?: number; filterHz?: number }): Meter {
  const r = evaluateReception(receiver(SDR_PROFILE, { mode: 'FM', vfoMHz: 146.55, filterHz: 15000, squelch: 0, ...patch }), [emission({ freqHz: 146_550_000 })], {})[0];

  return r as unknown as Meter;
}

const floorOf = (r: Meter, filterHz: number) => r.noiseDensityDbmHz + 10 * Math.log10(filterHz);

describe('signal meter reads power inside the receive filter', () => {
  const on15 = strong({});

  it('off channel by 50 kHz the meter is the floor, not the emitter level', () => {
    const off = strong({ vfoMHz: 146.6 });
    expect(Number.isFinite(off.meterDbm)).toBe(true);
    expect(Math.abs(off.meterDbm - floorOf(off, 15000))).toBeLessThan(0.01);
    expect(off.meterDbm).toBeLessThan(on15.meterDbm - 50);
    // total received power is unchanged by tuning; the meter must not follow it
    expect(off.meterDbm).not.toBeCloseTo(off.rssiDbm, 0);
  });

  it('on channel at 15 kHz stays within 0.5 dB of the old total power', () => {
    expect(Math.abs(on15.meterDbm - on15.rssiDbm)).toBeLessThan(0.5);
  });

  it('narrowing the filter lowers the meter by what inFilterDbm falls', () => {
    const narrow = strong({ filterHz: 3000 });
    expect(Math.abs(on15.meterDbm - narrow.meterDbm - (on15.inFilterDbm - narrow.inFilterDbm))).toBeLessThan(0.1);
    expect(narrow.meterDbm).toBeLessThan(on15.meterDbm);
  });
});

describe('HTQRV meter numbers a learner sees', () => {
  const rows: string[] = [];
  const bench = () => {
    const h = harness(fmVoiceReceiveBandwidth.stationFactory());
    h.advance(2);

    return h;
  };
  const read = (h: ReturnType<typeof bench>): ReceptionResult | undefined => h.m.liveReception('sdr').find((x) => x.emitterId === 'pine-ridge-bulletin');
  const fmt = (label: string, r: ReceptionResult | undefined) => {
    const old = r ? `${sUnits(r.rssiDbm)} ${r.rssiDbm.toFixed(1)} dBm` : 'none';
    const now = r?.meterDbm === undefined ? 'n/a' : `${sUnits(r.meterDbm)} ${r.meterDbm.toFixed(1)} dBm`;
    rows.push(`${label} | before ${old} | after ${now}`);
  };

  it('on channel the meter tracks the filter, off channel it reads the floor', () => {
    const h = bench();
    const meters: number[] = [];
    for (const f of FILTERS) {
      h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { filterHz: f } });
      h.advance(1);
      const r = read(h);
      fmt(`on channel ${f} Hz`, r);
      expect(Number.isFinite(r?.meterDbm)).toBe(true);
      meters.push(r?.meterDbm ?? 0);
    }
    expect(meters[0]).toBeGreaterThan(meters[4]);
    h.actOk({ type: 'radio.set', deviceId: 'sdr', patch: { filterHz: 15000, vfoMHz: 146.6 } });
    h.advance(1);
    const off = read(h);
    fmt('off channel 50 kHz @15 kHz', off);
    expect(off?.meterDbm).toBeCloseTo((off?.noiseDensityDbmHz ?? 0) + 10 * Math.log10(15000), 1);
    expect(off?.meterDbm).toBeLessThan(meters[0] - 15);
  });

  it('antenna unplugged', () => {
    const h = bench();
    h.actOk({ type: 'disconnect', connectionId: 'sdr-sma' });
    h.advance(1);
    fmt('antenna unplugged', read(h));
    if (process.env.M9_DUMP) writeFileSync(process.env.M9_DUMP, `${rows.join('\n')}\n`);
  });
});
