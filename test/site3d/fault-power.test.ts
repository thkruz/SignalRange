/**
 * @file fault-power.test - Which units lose power with a fault, in the rooms of each station
 */
import { readFileSync } from 'node:fs';
import { PRODUCT_OF, portEffectWords } from '@app/site3d/editor/port-effect';
import { effectOf, effectsOf } from '@app/site3d/faults/effects';
import { SitePower, unknownDraw } from '@app/site3d/faults/power';
import { type Fault, readVariant } from '@app/site3d/faults/variant';
import { ANTENNA_MOVING_W, WATTS } from '@app/site3d/faults/watts';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import { findProduct } from '@klgs/equipment/hardware/products';

const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const layoutOf = (id: string): SiteLayout => read(`src/site3d/layout/${id}.json`);
const catalog = read<PartsCatalog>('src/site3d/catalog/parts-catalog.json');
const vermont = layoutOf('vt-01');
const cable = (layout: SiteLayout, from: string, to: string): Fault => ({ kind: 'missing-cable', cable: layout.cables.find((c) => c.from === from && c.to === to)?.id ?? '' });
const outlet = (port: string): Fault => ({ kind: 'dead-outlet', port });
const without = (part: string): Fault => ({ kind: 'no-power', part });
const darkWith = (layout: SiteLayout, ...faults: Fault[]): string[] => [...effectsOf(layout, { faults }).dark].sort();
/** What a second of the station's life is, for as long as the test wants */
function running(layout: SiteLayout, faults: Fault[], watts = {}) {
  let now = 0;
  const power = new SitePower(layout, faults, { runMs: () => now, nowMs: () => now }, watts);

  return {
    power,
    run: (seconds: number) => {
      for (let i = 0; i < seconds; i++) {
        now += 1000;
        power.step();
      }
    },
  };
}

const kindOf = (...of: Parameters<typeof effectOf>) => effectOf(...of)?.kind;

describe('the power of a station', () => {
  it.each(['vt-01', 'gw-01', 'sh-02'])('%s has all units on without a fault', (id) => {
    expect([...running(layoutOf(id), []).power.dark]).toEqual([]);
  });

  it('stops only the unit on a dead outlet', () => {
    expect(darkWith(vermont, outlet('pdu.A:Outlet 6'))).toEqual(['tx-modem.1']);
    expect(darkWith(vermont, outlet('pdu.A:Outlet 4'))).toEqual([]);
    expect(kindOf(vermont, outlet('pdu.A:Outlet 6')) === 'simulated').toBe(true);
    expect(kindOf(vermont, outlet('pdu.A:Outlet 4')) === 'simulated').toBe(false);
  });

  it('knows that two faults do together what neither does alone', () => {
    const [first, second, elsewhere] = [outlet('pdu.A:Outlet 4'), outlet('pdu.B:Outlet 4'), outlet('pdu.A:Outlet 6')];
    expect(darkWith(vermont, first, second)).toEqual(['agc']);
    expect([kindOf(vermont, first, [second]) === 'simulated', kindOf(vermont, second, [first]) === 'simulated']).toEqual([true, true]);
    expect(kindOf(vermont, first, [elsewhere]) === 'simulated').toBe(false);
    expect(kindOf(vermont, elsewhere, [first]) === 'simulated').toBe(true);
  });

  it('stops everything behind a dead power strip, and nothing that has a second cord', () => {
    const behind = ['gpsdo.A', 'link-encryptor.A', 'pdu.A', 'rack-buc.A', 'router', 'rx-modem.A', 'tx-modem.1', 'tx-modem.3'];
    expect(darkWith(vermont, without('pdu.A'))).toEqual(behind);
    expect(darkWith(vermont, cable(vermont, 'ups.A:Outlet 1 (20 A)', 'pdu.A:Input cord'))).toEqual(behind);
    expect(darkWith(vermont, without('pdu.A'), without('pdu.B'))).toEqual(expect.arrayContaining(['agc', 'if-hybrid', 'net-switch.A', 'ref-switch', 'tx-modem.2']));
  });

  it('changes the transfer switch over to its second input, and stops its units without both', () => {
    const lost = outlet('ups.A:Switched outlet 1');
    const { power } = running(vermont, [lost]);
    expect(power.reading().ats.get('ats')).toBe('B');
    expect(running(vermont, []).power.reading().ats.get('ats')).toBe('A');
    expect(darkWith(vermont, lost)).toEqual([]);
    expect(darkWith(vermont, lost, outlet('ups.B:Switched outlet 1'))).toEqual(['acu', 'ats', 'loop-translator']);
  });

  it('runs the units behind a UPS from its battery until that is empty', () => {
    const { power, run } = running(vermont, [cable(vermont, 'room:Overhead outlets', 'ups.A:Input cord')], { 'tx-modem': 1920 });
    // Two modems at 1920 W each are twice the rated load, so less than half of the rated 6.6 minutes
    expect(power.reading().ups.get('ups.A')).toMatchObject({ isOnBattery: true, charge: 1, loadW: 3840 });
    run(120);
    expect([...power.dark]).toEqual([]);
    expect(power.reading().ups.get('ups.A')?.charge).toBeLessThan(0.2);
    run(60);
    expect([...power.dark]).toEqual(expect.arrayContaining(['ups.A', 'pdu.A', 'tx-modem.1', 'tx-modem.3']));
    expect(power.dark.has('acu')).toBe(false);
    expect(power.reading().ats.get('ats')).toBe('B');
  });

  it('has the generator take over ten seconds after the utility is gone, with the amplifiers off until then', () => {
    const { power, run } = running(vermont, [cable(vermont, '@utility', 'room:Transfer switch')]);
    expect(power.dark.has('hpa.A')).toBe(true);
    expect(power.dark.has('tx-modem.1')).toBe(false);
    expect(power.reading().ups.get('ups.A')?.isOnBattery).toBe(true);
    run(9);
    expect(power.dark.has('hpa.A')).toBe(true);
    run(2);
    expect([...power.dark]).toEqual([]);
    expect(power.reading().ups.get('ups.A')?.isOnBattery).toBe(false);
  });

  it('goes on from a saved battery and a saved outage when the run time starts again', () => {
    const faults = [cable(vermont, '@utility', 'room:Transfer switch')];
    const first = running(vermont, faults, { 'tx-modem': 1920 });
    first.run(8);
    const saved = JSON.parse(JSON.stringify(first.power.snapshot()));
    const second = running(vermont, faults, { 'tx-modem': 1920 });
    second.power.restore(saved);
    expect(second.power.reading().ups).toEqual(first.power.reading().ups);
    expect(second.power.reading().ups.get('ups.A')?.charge).toBeLessThan(1);
    second.run(3);
    expect(second.power.dark.size).toBe(0);
  });

  it.each(['gw-01', 'sh-02'])('%s loses its hub and amplifier outside with the hub without power', (id) => {
    const layout = layoutOf(id);
    const { cut, dark } = effectsOf(layout, { faults: [outlet('ups.A:Switched outlet 1')] });
    expect([...dark].sort()).toEqual(['@hub', '@ku-buc', '@ku-feed', '@ku-sspa', 'hpa.A', 'lnb', 'rack-buc.A']);
    expect([...cut]).toEqual(expect.arrayContaining(['lnbToFilter', 'buc:10 MHz', 'tx-modem.1:Transmit IF out (J7)']));
    expect(darkWith(layout, cable(layout, '@hub:24 V out 2', '@ku-sspa:Supply'))).toEqual(['@ku-sspa', 'hpa.A']);
  });

  /** The products of the units that are on a power cable but have no signal to put in a wrong port */
  const POWERED = {
    'net-switch': 'cisco-c9200l-24t-4g',
    router: 'cisco-isr-4331',
    'router-lte': 'cisco-isr-4331-lte',
    monitor: 'dell-p2723de',
    workstation: 'dell-precision-3660-tower',
    'wall-display': 'samsung-qm55b',
    'link-encryptor': 'safenet-safeenterprise-hssi',
    'redundancy-controller': 'teledyne-paradise-rcp2',
    'sit-stand-desk': 'uplift-v2-t-frame',
  };

  interface RecordedPort {
    readonly mains?: { readonly role: string; readonly watts: number | null };
    readonly notes?: string;
  }
  const portsOf = (id: string) => (findProduct(id)?.model.ports ?? []) as RecordedPort[];

  it('draws what the product records state, and has no number where they have none', () => {
    const stated = Object.entries({ ...PRODUCT_OF, ...POWERED }).flatMap(([model, id]) => {
      const mains = portsOf(id).flatMap((p) => (p.mains?.role === 'needs' ? [p.mains.watts] : []));

      return mains.length > 0 ? [[model, mains[0]]] : [];
    });
    expect({ ...Object.fromEntries(stated), acu: null }).toEqual({ ...Object.fromEntries(stated.map(([model]) => [model, WATTS[model as string]])), acu: null });
    expect(Object.fromEntries(stated).acu).toBe(ANTENNA_MOVING_W);
    expect(portsOf(PRODUCT_OF.acu).some((p) => p.notes?.includes(`${WATTS.acu} W`))).toBe(true);
  });

  it.each(['vt-01', 'gw-01', 'sh-02'])('%s has an entry for every unit on a power cable, unknown or not', (id) => {
    const layout = layoutOf(id);
    const known = Object.keys(WATTS);
    expect(unknownDraw(layout, WATTS).filter((part) => !known.some((name) => part === name || part.replace(/\.\w+$/u, '') === name))).toEqual([]);
  });

  it('leaves a unit with an unknown draw out of the load', () => {
    const load = (watts = {}) =>
      running(vermont, [cable(vermont, 'room:Overhead outlets', 'ups.A:Input cord')], watts)
        .power.reading()
        .ups.get('ups.A')?.loadW;
    expect(load({ 'tx-modem': 40, 'link-encryptor': null })).toBe(80);
  });

  it('loads a saved file from before the units had a draw', () => {
    const faults = [cable(vermont, '@utility', 'room:Transfer switch')];
    const first = running(vermont, faults);
    first.run(8);
    const saved = JSON.parse(JSON.stringify(first.power.snapshot()));
    delete saved.feed.input.watts;
    const second = running(vermont, faults, WATTS);
    second.power.restore(saved);
    expect(second.power.dark.has('hpa.A')).toBe(true);
    second.run(3);
    expect(second.power.dark.size).toBe(0);
  });

  it('knows when the other cord of a unit still feeds it', () => {
    const [first, second, single] = [outlet('pdu.A:Outlet 4'), outlet('pdu.B:Outlet 4'), outlet('pdu.A:Outlet 6')];
    expect([kindOf(vermont, first) === 'other-cord', kindOf(vermont, first, [second]) === 'other-cord', kindOf(vermont, single) === 'other-cord']).toEqual([true, false, false]);
    expect(kindOf(vermont, cable(vermont, 'pdu.A:Outlet 4', 'agc:AC in 1')) === 'other-cord').toBe(true);
    expect(kindOf(vermont, without('agc')) === 'other-cord').toBe(false);
  });

  it('is part of a variant file', () => {
    const faults = [outlet('pdu.A:Outlet 6')];
    expect(readVariant({ version: 1, name: 'x', station: 'VT-01', faults })?.faults).toEqual(faults);
  });
});

describe('a signal in the wrong port', () => {
  it('has a product with the same connector names for the models', () => {
    const unknown = Object.entries(PRODUCT_OF).flatMap(([model, id]) => {
      const ports = findProduct(id)?.model.ports.map((p) => p.id) ?? [];

      return (catalog[model].ports ?? []).map((p) => `${model}:${p.label}`).filter((name) => !ports.includes(name.slice(model.length + 1)));
    });
    // The model of the switch has a splitter in it, which is another product. The other two are not in the product records.
    expect(unknown.filter((name) => !/^ref-switch:(?:Splitter input|10 MHz out \d)$/u.test(name))).toEqual(['acu:Threaded insert', 'loop-translator:RF input B']);
  });

  const moved = (from: string, to: string, port: string): Extract<Fault, { kind: 'wrong-port' }> => ({
    kind: 'wrong-port',
    cable: vermont.cables.find((c) => c.from === from && c.to === to)?.id ?? '',
    end: 'to',
    port,
  });
  const ifOut = 'tx-modem.1:Transmit IF out (J7)';
  const agcOut = 'agc:Module 1 output';
  const other = moved(agcOut, 'rx-modem.A:Receiver A input', 'rx-modem.A:Receiver C input');
  const signal = (levelDbm: number) => ({ signalClass: 'IF' as const, levelDbm, frequencyMHz: [1050, 1060] as const });

  it('says that the harm of a signal into an output is unknown', () => {
    const fault = moved(ifOut, 'if-hybrid:Combiner input 1', 'if-hybrid:Combiner monitor');
    expect(portEffectWords(vermont, fault, { [ifOut]: signal(-15) })).toBe('Signal: -15.0 dBm. This port is an output. Damage unknown: no published limit.');
  });

  it('says when the signal is above the limit, and when the unit could use it', () => {
    const intoSplitter = moved(ifOut, 'if-hybrid:Combiner input 1', 'if-hybrid:Splitter input');
    expect(portEffectWords(vermont, intoSplitter, { [ifOut]: signal(20) })).toContain('Can damage this unit: the limit is 16 dBm.');
    expect(portEffectWords(vermont, other, { [agcOut]: signal(-40) })).toBe(
      'Signal: -40.0 dBm. The unit could use this signal. The simulation only opens the connection. No damage at this level.'
    );
  });

  it('asks for a test run first, and makes up no level', () => {
    expect(portEffectWords(vermont, other, undefined)).toBe('Play this layout to measure the signal in this cable.');
    expect(portEffectWords(vermont, other, {})).toBe('The simulation has no signal level for this cable.');
  });
});
