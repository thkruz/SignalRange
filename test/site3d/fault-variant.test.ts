/**
 * @file fault-variant.test - A variant changes the rooms and the simulation in the same way, and nothing without one
 */
import '../helpers/all-campaigns';
import { readdirSync, readFileSync } from 'node:fs';
import type { GroundStation as Station } from '@app/assets/ground-station/ground-station';
import { GroundStation } from '@app/assets/ground-station/ground-station';
import type { GroundStationConfig } from '@app/assets/ground-station/ground-station-state';
import { vermontGroundStation } from '@app/campaigns/nats/ground-stations';
import { BEHAVIORS } from '@app/cctv/indoor/behaviors';
import { liveStates } from '@app/cctv/indoor/live-states';
import type { UnitState } from '@app/cctv/indoor/unit-behavior';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { SCENARIOS, ScenarioManager } from '@app/scenario-manager';
import { collectManagerStates, restoreManagerStates } from '@app/scenarios/checkpoint-manager-states';
import { FIXED_STEP_MS, SimClock } from '@app/simulation/sim-clock';
import { SimulationManager } from '@app/simulation/simulation-manager';
import rawCatalog from '@app/site3d/catalog/parts-catalog.json';
import { type Signals, signalFrom } from '@app/site3d/faults/cable-signal';
import { effectOf, effectsOf } from '@app/site3d/faults/effects';
import { isCableLost, isWithoutPower, setFaults, withDarkUnits } from '@app/site3d/faults/fault-state';
import { playVariant, useTestVariant, variantOf } from '@app/site3d/faults/play-variant';
import { applyVariant, type Fault, otherPorts, readVariant, whyNotFault } from '@app/site3d/faults/variant';
import { VARIANT_FILES } from '@app/site3d/faults/variant-files';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import { SITES, siteOfStation } from '@app/site3d/sites';
import { vi } from 'vitest';

const catalog = rawCatalog as unknown as PartsCatalog;
const fileOf = (id: string): SiteLayout => JSON.parse(readFileSync(`src/site3d/layout/${id}.json`, 'utf8')) as SiteLayout;
const vermont = fileOf('vt-01');
const settled = () => new Promise((done) => setTimeout(done));

describe('a variant', () => {
  it.each(Object.keys(VARIANT_FILES))('%s fits its station', (id) => {
    const variant = variantOf(id);
    const layout = fileOf(variant.station.toLowerCase());
    expect(variant.faults.map((fault) => whyNotFault(layout, catalog, fault))).toEqual(variant.faults.map(() => undefined));
  });

  it('takes a cable away or moves its plug, and leaves the layout alone', () => {
    const before = JSON.stringify(vermont);
    const missing = applyVariant(vermont, variantOf('receiver-cable-missing'));
    expect(missing.cables).toEqual(vermont.cables.filter((c) => c.id !== 'link-48'));
    const moved = applyVariant(vermont, variantOf('gps-antenna-wrong-port'));
    expect(moved.cables.filter((c, i) => c !== vermont.cables[i])).toEqual([{ ...vermont.cables.find((c) => c.id === 'link-59'), to: 'gpsdo.A:10 MHz out 3' }]);
    expect(applyVariant(vermont, variantOf('receiver-no-power'))).toBe(vermont);
    expect(JSON.stringify(vermont)).toBe(before);
  });

  it('offers only free connectors of the same make', () => {
    const gps = vermont.cables.find((c) => c.id === 'link-59');
    if (!gps) throw new Error('no GPS cable');
    const ports = otherPorts(vermont, catalog, gps, 'to');
    expect(ports).toContain('gpsdo.A:10 MHz out 3');
    expect(ports).not.toContain('gpsdo.A:Antenna input');
    expect(ports.filter((port) => vermont.cables.some((c) => c.from === port || c.to === port))).toEqual([]);
  });

  it.each<[string, Fault]>([
    ['an unknown cable', { kind: 'missing-cable', cable: 'link-9999' }],
    ['an unknown part', { kind: 'no-power', part: 'toaster' }],
    ['a plug that does not fit', { kind: 'wrong-port', cable: 'link-59', end: 'to', port: 'gpsdo.A:AC power inlet' }],
  ])('refuses %s', (_, fault) => {
    expect(whyNotFault(vermont, catalog, fault)).toBeTypeOf('string');
  });

  it('is read only from a whole file', () => {
    expect(readVariant({ version: 1, name: 'x', station: 'VT-01', faults: [{ kind: 'fire' }] })).toBeUndefined();
    expect(readVariant({ version: 1, name: 'x', station: 'VT-01' })).toBeUndefined();
    expect(readVariant(null)).toBeUndefined();
  });
});

describe('what the simulation gets', () => {
  const effects = (...faults: Fault[]) => effectsOf(vermont, { faults });

  it('loses the input that the cable went to', () => {
    expect([...effects({ kind: 'missing-cable', cable: 'link-48' }).cut]).toEqual(['rx-modem.A:Receiver A input']);
    expect([...effects({ kind: 'wrong-port', cable: 'link-59', end: 'to', port: 'gpsdo.A:10 MHz out 3' }).cut]).toEqual(['gpsdo.A:Antenna input']);
  });

  it('has a unit without its only power cord dark, and one with a second cord on', () => {
    expect([...effects({ kind: 'missing-cable', cable: 'link-127' }).dark]).toEqual(['rx-modem.A']);
    expect(effects({ kind: 'missing-cable', cable: 'link-126' }).dark.size).toBe(0);
    expect([...effects({ kind: 'missing-cable', cable: 'link-126' }, { kind: 'missing-cable', cable: 'link-143' }).dark]).toEqual(['agc']);
  });

  it.each<[string, boolean]>([
    ['agc', true],
    ['acu', true],
    ['ref-switch', true],
    ['rack-buc.A', true],
    // The simulation has no second front end and no second receive modem case
    ['hpa.B', false],
    ['rx-modem.B', false],
  ])('says whether the simulation shows %s without power', (part, expected) => {
    expect(effectOf(vermont, { kind: 'no-power', part })?.kind === 'simulated').toBe(expected);
  });

  /** The cable between two connectors, which is how a person names it. The numbers of the cables are free to change. */
  const between = (layout: SiteLayout, from: string, to: string): Fault => {
    const cable = layout.cables.find((c) => c.from === from && c.to === to);
    if (!cable) throw new Error(`${layout.station} has no cable ${from} > ${to}`);

    return { kind: 'missing-cable', cable: cable.id };
  };
  const allModems = [1, 2, 3, 4].map((n) => `tx-modem.${n}:Transmit IF out (J7)`);
  const analyzer: [string, string, string[]][] = [
    ['if-hybrid:Splitter monitor', 'analyzer-selector:Receive IF in', ['analyzerB']],
    ['analyzer-selector:Common output', 'spectrum-analyzer:RF input', ['analyzerA', 'analyzerB']],
  ];
  const shared: [string, string, string[]][] = [
    ...analyzer,
    ['tx-modem.2:Transmit IF out (J7)', 'if-hybrid:Combiner input 2', ['tx-modem.2:Transmit IF out (J7)']],
    ['if-filter:Port 2', 'notch-filter:Port 1', ['filterToAgc']],
    ['notch-filter:Port 2', 'if-hybrid:Splitter input', ['filterToAgc']],
    ['if-hybrid:Splitter output 2', 'agc:Module 2 input', ['rx-modem.A:Receiver B input']],
  ];
  const ku: [string, string, string[]][] = [
    ...shared,
    ['gpsdo.A:Optional 10 MHz out 1', 'tx-modem.3:External reference in (J3)', ['tx-modem.3:External reference in (J3)']],
    ['gpsdo.A:10 MHz out 3', '@hub:10 MHz input', ['buc:10 MHz', 'lnb:10 MHz']],
    ['if-hybrid:Combiner output', '@hub:Transmit IF in', allModems],
    // This cable carries the 10 MHz of the up-converter too
    ['@hub:Transmit IF out', '@ku-buc:IF input', [...allModems, 'buc:10 MHz']],
    ['@ku-lnb:IF output', '@hub:LNB IF in', ['lnbToFilter']],
    ['if-hybrid:Combiner monitor', 'analyzer-selector:Transmit sample in', ['analyzerA']],
    ['agc:Module 4 output', 'rx-modem.A:Receiver D input', ['rx-modem.A:Receiver D input']],
    ['gpsdo.A:10 MHz out 2', 'spectrum-analyzer:External reference in', []],
    ['@hub:Beacon IF out', 'acu:RF input (J11)', []],
  ];
  const vt: [string, string, string[]][] = [
    ...shared,
    ['ref-switch:10 MHz out 3', 'tx-modem.3:External reference in (J3)', ['tx-modem.3:External reference in (J3)']],
    ['ref-switch:10 MHz out 6', 'rack-buc.A:10 MHz input', ['buc:10 MHz']],
    ['ref-switch:10 MHz out 8', '@lnb-plate:10 MHz input', ['lnb:10 MHz']],
    ['splitter-2way:Output 1', 'rack-buc.A:IF input', allModems],
    ['@lnb-plate:IF common output', 'if-filter:Port 1', ['lnbToFilter']],
    ['coupler:Sample port', 'pad-20db:Input', ['analyzerA']],
    // The other clock, the other up-converter, the other LNB: the station goes on, or the simulation does not have them
    ['gpsdo.A:10 MHz out 1', 'ref-switch:Reference input A', []],
    ['ref-switch:10 MHz out 7', 'rack-buc.B:10 MHz input', []],
    ['splitter-2way:Output 2', 'rack-buc.B:IF input', []],
    ['@lnb.A:IF output', '@lnb-plate:IF input A', []],
    ['agc:Module 3 output', 'rx-modem.B:Receiver A input', []],
  ];
  it.each([...vt.map((row) => ['vt-01', ...row] as const), ...['gw-01', 'sh-02'].flatMap((id) => ku.map((row) => [id, ...row] as const))])(
    'in %s without the cable %s > %s loses %j',
    (id, from, to, lost) => {
      const layout = fileOf(id);
      const fault = between(layout, from, to);
      expect([...effectsOf(layout, { faults: [fault] }).cut].sort()).toEqual([...lost].sort());
      expect(effectOf(layout, fault)?.kind === 'simulated').toBe(lost.length > 0);
    }
  );

  it('loses the 10 MHz with both clocks off the switch, and keeps it with the plug in another 10 MHz output', () => {
    const [a, b] = ['A', 'B'].map((x) => between(vermont, `gpsdo.${x}:10 MHz out 1`, `ref-switch:Reference input ${x}`));
    expect([...effects(a, b).cut]).toContain('buc:10 MHz');
    if (a.kind !== 'missing-cable') throw new Error('not a cable');
    const moved = (port: string): Fault => ({ kind: 'wrong-port', cable: a.cable, end: 'from', port });
    expect(effects(moved('gpsdo.A:10 MHz out 3'), b).cut.size).toBe(0);
    expect([...effects(moved('gpsdo.A:1 PPS out'), b).cut]).toContain('buc:10 MHz');
  });
});

describe('what only the room shows', () => {
  const site = SITES['vt-01'];
  const show = (dark: string[], noPicture: string[] = []) => ({ station: 'VT-01', site, cut: new Set<string>(), dark: new Set(dark), noPicture: new Set(noPicture) });
  const cable = (to: string): Fault => ({ kind: 'missing-cable', cable: vermont.cables.find((c) => c.to === to)?.id ?? '' });
  afterEach(() => setFaults(undefined));

  it('has no picture without the video cable, with the plug in an output, or with a dark computer', () => {
    const screens = (fault: Fault) => [...effectsOf(vermont, { faults: [fault] }).noPicture].sort();
    const lead = cable('monitor.1A:DisplayPort in');
    expect(screens(lead)).toEqual(['monitor.1A']);
    if (lead.kind !== 'missing-cable') throw new Error('not a cable');
    expect(screens({ kind: 'wrong-port', cable: lead.cable, end: 'to', port: 'monitor.1A:DisplayPort out' })).toEqual(['monitor.1A']);
    expect(screens({ kind: 'no-power', part: 'workstation.1' })).toEqual(['monitor.1A', 'monitor.1B']);
    expect(effectOf(vermont, { kind: 'no-power', part: 'workstation.1' })).toEqual({ kind: 'visible', dark: ['workstation.1'], noPicture: ['monitor.1A', 'monitor.1B'] });
  });

  it('puts out the lamps of a unit, also the standby lamp of the analyzer', () => {
    setFaults(show(['spectrum-analyzer', 'net-switch.A']));
    const states = withDarkUnits<UnitState>('VT-01', { 'spectrum-analyzer': { span: 1e6 } });
    for (const [part, model] of [
      ['spectrum-analyzer', 'spectrum-analyzer'],
      ['net-switch.A', 'net-switch'],
    ]) {
      const behavior = BEHAVIORS[model];
      const state = { ...behavior.defaults, ...states[part] };
      expect(Object.values(behavior.lamps?.(state, []) ?? {}).filter(Boolean)).toEqual([]);
      expect(behavior.running?.(state) ?? state.isPowered).toBe(false);
    }
  });

  it('lights a unit again when its power is back', () => {
    const state = show(['monitor.1A', 'workstation.1'], ['monitor.1B']);
    setFaults(state);
    expect(withDarkUnits<UnitState>('VT-01', {})).toMatchObject({ 'monitor.1A': { isPowered: false }, 'monitor.1B': { isPowered: true, hasPicture: false } });
    state.dark.clear();
    state.noPicture.clear();
    expect(withDarkUnits<UnitState>('VT-01', {})).toMatchObject({ 'monitor.1A': { isPowered: true }, 'monitor.1B': { isPowered: true, hasPicture: true } });
  });
});

describe('a station in a mission', () => {
  const step = (count = 1): void => {
    for (let i = 0; i < count; i++) {
      SimClock.step();
      EventBus.getInstance().emit(Events.UPDATE, FIXED_STEP_MS as never);
    }
  };

  function build(spectrumAnalyzers: object[] = []): Station {
    const station = new GroundStation({ ...vermontGroundStation, spectrumAnalyzers } as unknown as GroundStationConfig);
    const root = `gs-${station.uuid}`;
    document.body.innerHTML = ['root', `${root}-antenna1-headless`, `${root}-rf-front-end1-container`, `${root}-tx1-container`, `${root}-rx1-container`, `${root}-specA1-container`]
      .map((id) => `<div id="${id}"></div>`)
      .join('');
    station.initializeEquipment();

    return station;
  }
  const states = (station: Station) => withDarkUnits('VT-01', liveStates(station));

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const query = Element.prototype.querySelector;
    vi.spyOn(Element.prototype, 'querySelector').mockImplementation(function (this: Element, selector: string) {
      return query.call(this, selector.replace(/^#([\w-]+)$/u, '[id="$1"]'));
    });
    EventBus.getInstance().clear(Events.UPDATE);
    EventBus.getInstance().clear(Events.SYNC);
    window.signalRange ??= {} as typeof window.signalRange;
    SimulationManager.getInstance().groundStations = [];
  });
  afterEach(() => {
    setFaults(undefined);
    useTestVariant(undefined);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    EventBus.getInstance().clear(Events.UPDATE);
    document.body.innerHTML = '';
  });

  it('loses the GPS satellites with the plug in the wrong port, and the room shows the plug there', async () => {
    playVariant('gps-antenna-wrong-port');
    await settled();
    const station = build();
    step(5);
    expect(station.rfFrontEnds[0].state.gpsdo).toMatchObject({ isPowered: true, gnssSignalPresent: false });
    expect(states(station)['gpsdo.A']).toMatchObject({ gnssSignalPresent: false });
    const cables = (await siteOfStation('VT-01')?.layout())?.cables ?? [];
    expect(cables.find((c) => c.id === 'link-59')?.to).toBe('gpsdo.A:10 MHz out 3');
    expect(cables.some((c) => c.to === 'gpsdo.A:Antenna input')).toBe(false);
  });

  async function stationWith(...faults: Fault[]): Promise<Station> {
    EventBus.getInstance().clear(Events.UPDATE);
    useTestVariant({ version: 1, name: 'x', station: 'VT-01', faults });
    playVariant(undefined);
    await settled();
    const station = build([{}]);
    step(120);

    return station;
  }
  /** What the whole station shows, and what it shows with the fault. Read before the next one starts: the faults are read live. */
  const both = async <T>(fault: Fault, read: (station: Station) => T): Promise<[T, T]> => [read(await stationWith()), read(await stationWith(fault))];
  const cable = (from: string, to: string): Fault => ({ kind: 'missing-cable', cable: vermont.cables.find((c) => c.from === from && c.to === to)?.id ?? '' });

  /** The first transmit modem in IF loopback, with every receiver on its carrier */
  function loopBack(station: Station): boolean[] {
    const [sent] = station.transmitters[0].state.modems;
    sent.isLoopback = true;
    const receiver = station.receivers[0];
    for (const modem of receiver.state.modems) Object.assign(modem, { isPowered: true, frequency: sent.ifSignal.frequency / 1e6, bandwidth: sent.ifSignal.bandwidth / 1e6 });
    step(30);

    return receiver.state.modems.map((modem) => receiver.getSignalsInBandwidth(modem).hasCarrier);
  }

  it('hears nothing in the one receiver that lost its cable', async () => {
    expect(loopBack(build())).toEqual([true, true, true, true]);
    EventBus.getInstance().clear(Events.UPDATE);
    playVariant('receiver-cable-missing');
    await settled();
    expect(loopBack(build())).toEqual([false, true, true, true]);
  });

  it('gives a whole station no connection inputs', () => {
    const [frontEnd] = build().rfFrontEnds;
    const update = vi.spyOn(frontEnd.device, 'update');
    step();
    const input = update.mock.lastCall?.[0];
    expect(input).toBeDefined();
    expect(Object.keys(input ?? {})).not.toContain('references');
    expect(Object.keys(input ?? {})).not.toContain('openIfSegments');
    expect(Object.keys(input?.plant ?? {})).not.toContain('isAgcSupplyPowered');
  });

  it('hears the same with a receiver cable on another output of the AGC, because every output has the one front end behind it', async () => {
    // The four outputs are all in use, so the second receiver loses its cable first
    const station = await stationWith({ kind: 'missing-cable', cable: 'link-50' }, { kind: 'wrong-port', cable: 'link-48', end: 'from', port: 'agc:Module 2 output' });
    expect(loopBack(station)).toEqual([true, false, true, true]);
  });

  it('puts one transmit modem on its own oscillator without its 10 MHz cable', async () => {
    const [whole, faulted] = await both(cable('ref-switch:10 MHz out 1', 'tx-modem.1:External reference in (J3)'), (station) => ({
      alarms: station.transmitters[0].getStatusAlarms().map(({ message }) => message),
      frequency: station.rfFrontEnds[0].tapLines().a.carriers[0].frequency,
    }));
    expect(whole).toEqual({ alarms: [], frequency: 1057e6 });
    expect(faulted.alarms).toEqual(['Modem 1 External 10 MHz Missing, on Internal Reference']);
    expect(Math.abs(faulted.frequency - 1057e6)).toBeGreaterThan(100);
  });

  it.each([
    ['up-converter', 'ref-switch:10 MHz out 6', 'rack-buc.A:10 MHz input', [false, true]],
    ['LNB', 'ref-switch:10 MHz out 8', '@lnb-plate:10 MHz input', [true, false]],
  ] as const)('unlocks the %s alone without its 10 MHz cable', async (_, from, to, expected) => {
    const locks = await both(cable(from, to), ({ rfFrontEnds: [{ state }] }) => [state.buc.isExtRefLocked, state.lnb.isExtRefLocked]);
    expect(locks).toEqual([[true, true], expected]);
  });

  it('sends nothing to the up-converter from the modem without its IF cable, which cannot know that', async () => {
    const [whole, faulted] = await both(cable('tx-modem.1:Transmit IF out (J7)', 'if-hybrid:Combiner input 1'), (station) => ({
      onAnalyzer: station.rfFrontEnds[0].tapLines().a.carriers.length,
      atUpConverter: station.rfFrontEnds[0].bucModule.inputSignals.length,
      isTransmitting: station.transmitters[0].state.modems[0].isTransmitting,
      // Inside the modem
      inLoopback: loopBack(station),
    }));
    expect(whole).toEqual({ onAnalyzer: 1, atUpConverter: 1, isTransmitting: true, inLoopback: [true, true, true, true] });
    expect(faulted).toEqual({ ...whole, onAnalyzer: 0, atUpConverter: 0 });
  });

  it('starts a transmit modem again when its power is back, with its carrier on', async () => {
    const station = await stationWith({ kind: 'no-power', part: 'tx-modem.1' });
    const [modem] = station.transmitters[0].state.modems;
    const [frontEnd] = station.rfFrontEnds;
    const carriers = () => [frontEnd.tapLines().a.carriers.length, frontEnd.modemCarriers(false).length];
    expect(modem).toMatchObject({ isPowered: false, isTransmitting: false });
    expect(carriers()).toEqual([0, 0]);
    setFaults(undefined);
    step(60);
    expect(modem.isBooting).toBe(true);
    expect(carriers()).toEqual([0, 0]);
    step(60 * 4);
    expect(modem).toMatchObject({ isPowered: true, isTransmitting: true, isBooting: false });
    expect(carriers()).toEqual([1, 1]);
  });

  it('stops one transmit modem with its outlet dead, and those behind a dead power strip', async () => {
    const powered = (station: Station) => ({
      sending: station.transmitters[0].state.modems.map((m) => m.isPowered),
      receiving: loopBack(station).includes(true),
      gpsdo: station.rfFrontEnds[0].state.gpsdo.isPowered,
      hpa: station.rfFrontEnds[0].state.hpa.isPowered,
    });
    const [whole, oneOutlet] = await both({ kind: 'dead-outlet', port: 'pdu.A:Outlet 7' }, powered);
    expect(whole).toMatchObject({ sending: [true, true, true, true], receiving: true, gpsdo: true });
    expect(oneOutlet).toEqual({ ...whole, sending: [true, true, false, true] });
    const strip = powered(await stationWith({ kind: 'no-power', part: 'pdu.A' }));
    expect(strip).toEqual({ ...whole, sending: [false, true, false, true], receiving: false, gpsdo: false, hpa: false });
  });

  it('runs on batteries until the generator takes over, and shows it on the power units', async () => {
    const station = await stationWith(cable('@utility', 'room:Transfer switch'));
    expect(states(station)['ups.A']).toMatchObject({ isOnBattery: true, charge: 100 });
    expect(states(station).ats).toMatchObject({ input: 'A' });
    expect(isWithoutPower('VT-01', 'hpa.A')).toBe(true);
    step(60 * 9);
    expect(isWithoutPower('VT-01', 'hpa.A')).toBe(false);
    expect(states(station)['ups.A']).toMatchObject({ isOnBattery: false });
    expect(station.transmitters[0].state.modems.map((m) => m.isPowered)).toEqual([true, true, true, true]);
  });

  it('has the amplifier on again with its output when the generator runs', async () => {
    const station = await stationWith();
    const { hpa, buc } = station.rfFrontEnds[0].device;
    hpa.setPower(true);
    if (!hpa.state.isHpaEnabled) hpa.toggleOutput();
    step(30);
    const before = { ...hpa.state };
    expect(before).toMatchObject({ isPowered: true, isHpaEnabled: true });
    useTestVariant({ version: 1, name: 'x', station: 'VT-01', faults: [cable('@utility', 'room:Transfer switch')] });
    playVariant(undefined);
    await settled();
    step(60);
    expect([hpa.state.isPowered, hpa.hasSupply, hpa.isSwitchedOn, buc.state.isPowered]).toEqual([false, false, true, true]);
    step(60 * 11);
    expect([hpa.state.isPowered, hpa.state.isHpaEnabled]).toEqual([true, false]);
    // It warms up again first, and keeps the request for its output
    step(60 * 20);
    expect(hpa.state).toMatchObject({ isPowered: true, isHpaEnabled: true, isHpaSwitchEnabled: before.isHpaSwitchEnabled });
  });

  it('warms the clock up again when its power is back, and has the up-converter on as its switch says', async () => {
    const station = await stationWith({ kind: 'no-power', part: 'pdu.A' });
    const { gpsdo, buc } = station.rfFrontEnds[0].device;
    expect([gpsdo.state.isPowered, gpsdo.isSwitchedOn, buc.state.isPowered, buc.isSwitchedOn]).toEqual([false, true, false, true]);
    setFaults(undefined);
    step(2);
    expect([gpsdo.state.isPowered, buc.state.isPowered]).toEqual([true, true]);
    expect(gpsdo.outputs.isWarmedUp).toBe(false);
  });

  it('runs the batteries and the generator only from the moment that mission time starts', async () => {
    SimClock.pause('scenario');
    try {
      const station = await stationWith(cable('@utility', 'room:Transfer switch'));
      step(60 * 30);
      expect(isWithoutPower('VT-01', 'hpa.A')).toBe(true);
      expect(states(station)['ups.A']).toMatchObject({ isOnBattery: true, charge: 100 });
      SimClock.resume('scenario');
      step(60 * 9);
      expect(isWithoutPower('VT-01', 'hpa.A')).toBe(true);
      step(60 * 2);
      expect(isWithoutPower('VT-01', 'hpa.A')).toBe(false);
    } finally {
      SimClock.resume('scenario');
    }
  });

  it('empties a UPS that lost its cable, sooner while the antenna moves', async () => {
    const minutes = async (isSlewing: boolean): Promise<number> => {
      const station = await stationWith(cable('room:Overhead outlets', 'ups.A:Input cord'));
      Object.defineProperty(station.antennas[0].state, 'isSlewing', { get: () => isSlewing, set: () => undefined });
      step(2);

      return (states(station)['ups.A'] as { minutes: number }).minutes;
    };
    const [still, moving] = [await minutes(false), await minutes(true)];
    expect(still).toBeGreaterThan(10);
    expect(moving).toBeLessThan(still / 2);
  });

  it('keeps the outage of a checkpoint', async () => {
    await stationWith(cable('@utility', 'room:Transfer switch'));
    step(60 * 6);
    const saved = collectManagerStates();
    expect(saved.sitePower?.utilityLostMs).toBeTypeOf('number');
    await stationWith(cable('@utility', 'room:Transfer switch'));
    restoreManagerStates(JSON.parse(JSON.stringify(saved)));
    expect(isWithoutPower('VT-01', 'hpa.A')).toBe(true);
    step(60 * 3);
    expect(isWithoutPower('VT-01', 'hpa.A')).toBe(false);
  });

  it('turns the LNB off without the supply that a hub gives it', async () => {
    const station = await stationWith();
    const [frontEnd] = station.rfFrontEnds;
    const before = frontEnd.state.agc.inputPower;
    const site = siteOfStation('VT-01');
    if (!site) throw new Error('no rooms');
    setFaults({ station: 'VT-01', site, cut: new Set(), dark: new Set(['lnb']), noPicture: new Set() });
    step(5);
    expect(frontEnd.state.agc.inputPower).toBeLessThan(before - 10);
  });

  it('gives no power data without a power fault', async () => {
    const station = await stationWith(cable('tx-modem.1:Transmit IF out (J7)', 'if-hybrid:Combiner input 1'));
    expect(collectManagerStates().sitePower).toBeUndefined();
    expect(states(station)).not.toHaveProperty(['ups.A']);
  });

  it('tells the level editor what the modem sends into the wrong port, and the station hears nothing of it', async () => {
    const id = vermont.cables.find((c) => c.from === 'tx-modem.1:Transmit IF out (J7)')?.id ?? '';
    const fault: Fault = { kind: 'wrong-port', cable: id, end: 'to', port: 'if-hybrid:Combiner monitor' };
    let heard: Signals = {};
    useTestVariant({ version: 1, name: 'x', station: 'VT-01', faults: [fault] }, (signals) => {
      heard = signals;
    });
    playVariant(undefined);
    await settled();
    const station = build([{}]);
    step(120);
    const [{ ifSignal }] = station.transmitters[0].state.modems;
    expect(heard['tx-modem.1:Transmit IF out (J7)']).toMatchObject({ signalClass: 'IF', levelDbm: expect.closeTo(ifSignal.power, 6) });
    expect(station.rfFrontEnds[0].bucModule.inputSignals).toEqual([]);
    const levels = ['gpsdo.A:10 MHz out 2', 'agc:Module 1 output', 'if-hybrid:Splitter output 1'].map((port) => signalFrom(station, port)?.levelDbm);
    const { gpsdo, agc } = station.rfFrontEnds[0].device;
    expect(levels).toEqual([gpsdo.state.output10MHzLevel, agc.state.outputPower, agc.state.inputPower]);
    expect(signalFrom(station, '@gps.A')).toBeUndefined();
  });

  it('gives the AGC less noise with the cable from the LNB off', async () => {
    const [whole, faulted] = await both(cable('@lnb-plate:IF common output', 'if-filter:Port 1'), (station) => station.rfFrontEnds[0].state.agc.inputPower);
    expect(faulted).toBeLessThan(whole - 10);
  });

  it('hears nothing in any receiver with the cable from the filter to the AGC off', async () => {
    const heard = await both(cable('notch-filter:Port 2', 'if-hybrid:Splitter input'), loopBack);
    expect(heard).toEqual([
      [true, true, true, true],
      [false, false, false, false],
    ]);
  });

  it.each<[string, Fault, [boolean, boolean]]>([
    ['the transmit sample', cable('coupler:Sample port', 'pad-20db:Input'), [false, true]],
    ['the receive IF', cable('if-hybrid:Splitter monitor', 'analyzer-selector:Receive IF in'), [true, false]],
    ['its own cable', cable('analyzer-selector:Common output', 'spectrum-analyzer:RF input'), [false, false]],
  ])('has a flat analyzer without %s', async (_, fault, expected) => {
    /** Whether there is more than the noise of the instrument, on the transmit and on the receive tap */
    const shows = ({ spectrumAnalyzers: [analyzer] }: Station): boolean[] =>
      [true, false].map((isTransmit) => {
        Object.assign(analyzer.state, { isUseTapA: isTransmit, isUseTapB: !isTransmit });
        const carriers = analyzer.getInputSignals();

        return carriers.length > 0 || analyzer.state.noiseFloorNoGain > analyzer.instrumentNoiseDbm + 0.1;
      });
    expect(await both(fault, shows)).toEqual([[true, true], expected]);
  });

  it('has a dead AGC without power, and no carrier behind it', async () => {
    const [whole, faulted] = await both({ kind: 'no-power', part: 'agc' }, (station) => ({
      isDead: station.rfFrontEnds[0].agcModule.getStatus() === 'no-supply',
      room: (states(station).agc as { isPowered?: boolean }).isPowered,
      heard: loopBack(station),
    }));
    expect(whole).toEqual({ isDead: false, room: true, heard: [true, true, true, true] });
    expect(faulted).toEqual({ isDead: true, room: false, heard: [false, false, false, false] });
  });

  it('steps each receive modem once with a unit dark, and without supply', async () => {
    playVariant('receiver-no-power');
    await settled();
    const station = build();
    const updates = station.receivers[0].receiveModems.map((modem) => vi.spyOn(modem, 'update'));
    step();
    expect(updates.map((update) => update.mock.calls.map(([input]) => input.hasSupply))).toEqual(updates.map(() => [false]));
    expect(states(station)['rx-modem.A']).toMatchObject({ isPowered: false });
  });

  it('keeps a clock and a transmit modem without power off, whatever their switches do', async () => {
    useTestVariant({ version: 1, name: 'x', station: 'VT-01', faults: ['gpsdo.A', 'tx-modem.1', 'hpa.A'].map((part) => ({ kind: 'no-power', part })) });
    playVariant(undefined);
    await settled();
    const station = build();
    station.rfFrontEnds[0].device.gpsdo.setPower(true);
    step(3);
    station.transmitters[0].modulators[0].setPower(true);
    step();
    expect(station.rfFrontEnds[0].state.gpsdo.isPowered).toBe(false);
    expect(station.rfFrontEnds[0].state.hpa.isPowered).toBe(false);
    expect(station.transmitters[0].state.modems[0]).toMatchObject({ isPowered: false, isTransmitting: false, isBooting: false });
  });

  it.each([
    ['without power leave the antenna where it is', 'acu', false],
    ['with power turn the antenna', 'agc', true],
  ])('has a control unit %s', async (_, part, isMoved) => {
    useTestVariant({ version: 1, name: 'x', station: 'VT-01', faults: [{ kind: 'no-power', part }] });
    playVariant(undefined);
    await settled();
    const station = build();
    const [antenna] = station.antennas;
    step(2);
    // The mode comes from the mission, so set it here: a refused command must be for want of power
    antenna.state.trackingMode = 'manual';
    const before = antenna.state.azimuth;
    antenna.handleAzimuthChange(before + 5);
    step(120);
    expect(antenna.state.azimuth !== before).toBe(isMoved);
    expect(antenna.isLivePowered).toBe(isMoved);
    if (!isMoved) expect(states(station).acu).toMatchObject({ isPowered: false });
  });

  it('is whole again in the next mission', async () => {
    playVariant('gps-antenna-wrong-port');
    await settled();
    ScenarioManager.getInstance().scenario = 'nats-scenario1';
    expect(siteOfStation('VT-01')).toBe(SITES['vt-01']);
    const station = build();
    step(5);
    expect(station.rfFrontEnds[0].state.gpsdo.gnssSignalPresent).toBe(true);
  });
});

describe('the normal stations', () => {
  it('has no present mission with a variant, and starts each with the connections of the files', async () => {
    // Loaded from the list, so a mission added later is in the test too
    expect(SCENARIOS.length).toBeGreaterThan(30);
    for (const { id, settings } of SCENARIOS) {
      if (settings.faultVariant !== undefined) throw new Error(`${id} has the variant ${settings.faultVariant}`);
      ScenarioManager.getInstance().scenario = id;
      for (const [name, site] of Object.entries(SITES)) {
        expect(siteOfStation(site.station), id).toBe(SITES[name]);
        const layout = await site.layout();
        expect(layout.cables, id).toEqual(fileOf(name).cables);
        for (const { from, to } of layout.cables) expect(isCableLost(site.station, from) || isCableLost(site.station, to)).toBe(false);
        for (const { units } of layout.racks) for (const { part } of units) expect(isWithoutPower(site.station, part)).toBe(false);
      }
    }
  });

  it('has the files of the stations beside the variants, not in them', () => {
    expect(readdirSync('src/site3d/layout/variants').filter((file) => /-(?:site|cables|light)\.json$/u.test(file))).toEqual([]);
  });
});
