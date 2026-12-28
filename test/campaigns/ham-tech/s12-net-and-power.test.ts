import { afterEach, describe, expect, it } from 'vitest';
import { backyardQfhStation } from '../../../src/campaigns/ham-sdr/ground-stations';
import { S12_FALLBACK_MHZ, S12_MESSAGE } from '../../../src/campaigns/ham-sdr/tech/s12-station';
import { hamTechS12Data } from '../../../src/campaigns/ham-sdr/tech/s12-your-station-your-call';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import { LogPanel } from '../../../src/ham/ui/panels/log-panel';
import { MeterPanel, meterDisplay } from '../../../src/ham/ui/panels/meter-panel';
import { type Harness, harness } from '../../ham/manager/harness';
import { failing } from './solve-utils-b';

const data = hamTechS12Data;
let h: Harness;
const cfg = () => data.settings.hamStation!;
const spoken = (): string[] => h.m.heardOn('mobile').map((x) => x.text);
const key = (intent: object, holdS = 3): void => {
  h.actOk({ type: 'ptt', deviceId: 'mobile', intent, holdS } as never);
};

const onTheRepeater = (): void => {
  h = harness(cfg());
  h.advance(5);
  h.actOk({ type: 'connect', a: { deviceId: 'mobile', portId: 'ant' }, b: { deviceId: 'feed', portId: 'a' } } as never);
  h.actOk({ type: 'radio.set', deviceId: 'mobile', patch: { vfoMHz: 146.94, offset: 'minus', offsetKHz: 600, txToneHz: 100, txPowerW: 5 } as never });
};
const checkIn = (): void => {
  key({ kind: 'net-checkin' });
  h.advance(30);
};

afterEach(() => {
  HamStationManager.destroy();
});

describe('S12 net control and power (#561)', () => {
  it('a player who tunes in minutes later still hears an invitation, and check-in ends the calls', () => {
    onTheRepeater();
    h.advance(300);
    const from = spoken().length;
    h.advance(100);
    expect(
      spoken()
        .slice(from)
        .some((t) => t.includes('Give your call sign now'))
    ).toBe(true);
    checkIn();
    const after = spoken().length;
    h.advance(200);
    expect(
      spoken()
        .slice(after)
        .filter((t) => t.includes('Give your call sign now'))
    ).toEqual([]);
  });

  it('the contact log says nothing against a check-in and a relay that the net takes', () => {
    onTheRepeater();
    h.advance(40);
    checkIn();
    h.advance(1800 - h.m.nowS + 5, 5);
    h.actOk({ type: 'radio.set', deviceId: 'mobile', patch: { vfoMHz: S12_FALLBACK_MHZ, offset: 'simplex', txToneHz: null } as never });
    key({ kind: 'reply', item: 'fill' });
    h.advance(12);
    key({ kind: 'message', text: S12_MESSAGE }, 20);
    h.advance(40);
    expect(h.m.netState()?.checkedIn).toBe(true);
    expect(h.m.qsoNotes()).toEqual([]);

    // The log shows the message and the readback, although both follow better or equal copies
    const host = document.createElement('div');
    const panel = new LogPanel();
    panel.mount(host, { manager: h.m, act: (c: never) => h.m.act(c), journal: [] } as never);
    const text = host.querySelector('[data-testid="ham-log-heard-mobile"]')?.textContent ?? '';
    expect(text).toContain('here is the whole message again');
    expect(text).toContain('by noon Thursday. I spell Quincy: Quebec Uniform India November Charlie Yankee.');
    expect(text).toContain('readback: ');
    panel.dispose();
  });

  it('a radio reset shows the held minimum on the meter, and the first taken reading decides the low-voltage row', () => {
    onTheRepeater();
    h.advance(40);
    checkIn();
    h.actOk({ type: 'meter.mode', mode: 'DCV' });
    h.actOk({ type: 'meter.place', targetId: 'batt', red: 'radio+', black: 'radio-' });
    const host = document.createElement('div');
    const panel = new MeterPanel();
    panel.mount(host, { manager: h.m, act: (c: never) => h.m.act(c), feedback: () => undefined, journal: [] } as never);
    const press = (): void => host.querySelector<HTMLElement>('[data-testid$="-read"]')!.click();
    press();
    expect(meterDisplay(h.m).text).not.toContain('MIN');
    h.actOk({ type: 'radio.set', deviceId: 'mobile', patch: { txPowerW: 50 } });
    key({ kind: 'test' });
    h.advance(6, 0.5);
    expect(h.m.events('brownout').length).toBeGreaterThan(0);
    panel.update(h.m);
    expect(meterDisplay(h.m).text).toContain('MIN');
    expect(host.querySelector('.ham-display')!.textContent).toContain('MIN');
    expect(failing(data, 'diagnose-fault', h.m).join(' ')).toMatch(/lower than the battery/iu);
    h.actOk({ type: 'radio.set', deviceId: 'mobile', patch: { txPowerW: 5 } });
    key({ kind: 'test' }, 6);
    h.advance(0.5, 0.25);
    press();
    expect(meterDisplay(h.m).text).not.toContain('MIN');
    expect(failing(data, 'diagnose-fault', h.m).join(' ')).not.toMatch(/lower than the battery/iu);
    panel.dispose();
  });

  it('a radio switched off draws no current, and draws it again when switched on', () => {
    onTheRepeater();
    const dc = h.m.dcSystem('batt')!;
    expect(dc.measure().currentA).toBeGreaterThan(0.1);
    h.actOk({ type: 'power', deviceId: 'mobile', on: false });
    expect(dc.measure().currentA).toBeLessThan(0.01);
    h.actOk({ type: 'power', deviceId: 'mobile', on: true });
    h.advance(5);
    expect(dc.measure().currentA).toBeGreaterThan(0.1);
  });

  it('the new lead counts when the radio comes back with the battery', () => {
    onTheRepeater();
    h.advance(40);
    checkIn();
    h.actOk({ type: 'inspect', targetId: 'feed' });
    h.actOk({ type: 'inspect', targetId: 'batt' });
    h.actOk({ type: 'power', deviceId: 'batt', on: false });
    h.actOk({ type: 'repair', faultId: 'poor-dc-lead' });
    expect(failing(data, 'replace-lead', h.m)).not.toEqual([]);
    h.actOk({ type: 'power', deviceId: 'batt', on: true });
    h.advance(2);
    expect(failing(data, 'replace-lead', h.m)).toEqual([]);
  });

  it('no sheet or step prints the message before net control reads it', () => {
    const printed = JSON.stringify([cfg().worksheets.map((w) => [w.title, w.prompt]), data.objectives.map((o) => [o.title, o.description])]);
    expect(printed).not.toContain('Zebra');
  });

  it('the home receiver starts below its noise alarm limit of 100 K', () => {
    expect(backyardQfhStation.rfFrontEnds?.[0]?.lnb?.noiseTemperature ?? Number.NaN).toBeLessThan(100);
  });
});
