import { afterEach, describe, expect, it } from 'vitest';
import { s02Station } from '../../../../src/campaigns/ham-sdr/tech/s02-station';
import { s05Station } from '../../../../src/campaigns/ham-sdr/tech/s05-station';
import { s06Station } from '../../../../src/campaigns/ham-sdr/tech/s06-station';
import { s08Station } from '../../../../src/campaigns/ham-sdr/tech/s08-station';
import { HamStationManager } from '../../../../src/ham/ham-station-manager';
import { InstrumentScreens, instrumentFace } from '../../../../src/ham/ui/bench3d/instrument-screens';
import { MeterPanel } from '../../../../src/ham/ui/panels/meter-panel';
import { harness } from '../../manager/harness';

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
});

const station = (config: Parameters<typeof harness>[0]) => harness(structuredClone(config)).m;

describe('the screens of the instruments on the bench', () => {
  it('shows on the meter what its close-up shows, and nothing while the dial is at OFF', () => {
    const m = station(s02Station);
    const meter = { id: 'dmm1', kind: 'multimeter' } as const;
    expect(instrumentFace(m, meter)).toEqual({ as: 'off' });
    const panel = new MeterPanel();
    const host = document.body.appendChild(document.createElement('div'));
    panel.mount(host, { manager: m, act: (a) => m.act(a), feedback: () => undefined, journal: [] });
    m.act({ type: 'meter.mode', mode: 'DCV' });
    panel.update(m);
    expect(instrumentFace(m, meter)).toMatchObject({ as: 'meter', mode: 'DCV', text: '----' });
    host.querySelector<HTMLButtonElement>('[data-testid$="-read"]')?.click();
    const text = host.querySelector('[data-testid$="-display"]')?.textContent;
    expect(text).not.toBe('----');
    expect(instrumentFace(m, meter)).toMatchObject({ text });
    panel.dispose();
    expect(instrumentFace(m, meter)).toMatchObject({ text: '----' });
  });

  it('draws the last sweep on the analyzer', () => {
    const m = station(s05Station);
    const analyzer = { id: 'analyzer', kind: 'analyzer' } as const;
    expect(instrumentFace(m, analyzer)).toEqual({ as: 'off' });
    m.act({ type: 'power', deviceId: 'analyzer', on: true });
    expect(instrumentFace(m, analyzer)).toEqual({ as: 'sweep', trace: [], text: '' });
    const r = m.act({ type: 'analyzer.sweep', deviceId: 'analyzer', start: 120, stop: 160, points: 41 });
    expect(r).toMatchObject({ ok: true });
    const face = instrumentFace(m, analyzer);
    expect(face.as === 'sweep' && face.trace.length).toBe(41);
    expect(face.as === 'sweep' && face.text).toContain('Minimum SWR');
  });

  it('is dark on a radio that is off, and follows its frequency when on', () => {
    const m = station(s06Station);
    const radio = { id: 'mobile', kind: 'mobile' } as const;
    m.act({ type: 'power', deviceId: 'mobile', on: false });
    expect(instrumentFace(m, radio)).toEqual({ as: 'off' });
    m.act({ type: 'power', deviceId: 'mobile', on: true });
    expect(instrumentFace(m, radio)).toMatchObject({ as: 'radio' });
    m.act({ type: 'radio.set', deviceId: 'mobile', patch: { vfoMHz: 146.94 } });
    expect(instrumentFace(m, radio)).toMatchObject({ digits: '146.940.00' });
  });

  it("shows the supply's own meter, and is dark when it is off", () => {
    const m = station(s06Station);
    const psu = { id: 'psu', kind: 'power-supply' } as const;
    expect(instrumentFace(m, psu)).toMatchObject({ as: 'supply', volts: expect.stringMatching(/ V$/u) });
    m.act({ type: 'power', deviceId: 'psu', on: false });
    expect(instrumentFace(m, psu)).toEqual({ as: 'off' });
  });

  it('lights a charger that has nothing to read', () => {
    const m = station(s08Station);
    const charger = { id: 'laptop-charger', kind: 'charger' } as const;
    expect(instrumentFace(m, charger)).toEqual({ as: 'blank' });
    m.act({ type: 'power', deviceId: 'laptop-charger', on: false });
    expect(instrumentFace(m, charger)).toEqual({ as: 'off' });
  });

  it('paints again only when what is shown changed', () => {
    const m = station(s06Station);
    const screens = new InstrumentScreens();
    const parts = m.devices().map((d) => ({ id: d.id, kind: d.kind, label: d.label, ports: [], isOn: false }));
    expect(screens.paint(m, parts)).toBe(true);
    const { version } = screens.get('mobile') ?? { version: 0 };
    expect(screens.paint(m, parts)).toBe(false);
    m.act({ type: 'radio.set', deviceId: 'mobile', patch: { vfoMHz: 147.3 } });
    expect(screens.paint(m, parts)).toBe(true);
    expect(screens.get('mobile')?.version).toBe(version + 1);
    expect(screens.get('laptop')).toBeUndefined();
  });
});
