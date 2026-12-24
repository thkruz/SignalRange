/**
 * @file fault-variant.test - A variant changes the rooms and the simulation in the same way, and nothing without one
 */
import { readdirSync, readFileSync } from 'node:fs';
import type { GroundStation as Station } from '@app/assets/ground-station/ground-station';
import { GroundStation } from '@app/assets/ground-station/ground-station';
import type { GroundStationConfig } from '@app/assets/ground-station/ground-station-state';
import { vermontGroundStation } from '@app/campaigns/nats/ground-stations';
import { liveStates } from '@app/cctv/indoor/live-states';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { SCENARIOS, ScenarioManager } from '@app/scenario-manager';
import { FIXED_STEP_MS } from '@app/simulation/sim-clock';
import { SimulationManager } from '@app/simulation/simulation-manager';
import rawCatalog from '@app/site3d/catalog/parts-catalog.json';
import { effectsOf, isSimulated } from '@app/site3d/faults/effects';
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

  it('says which faults KLGS has no input for', () => {
    expect(isSimulated(vermont, { kind: 'missing-cable', cable: 'link-48' })).toBe(true);
    expect(isSimulated(vermont, { kind: 'no-power', part: 'agc' })).toBe(false);
    expect(isSimulated(vermont, { kind: 'no-power', part: 'acu' })).toBe(true);
    const tenMegahertz = vermont.cables.find((c) => c.from.startsWith('gpsdo.A:10 MHz') && c.kind !== 'power');
    expect(tenMegahertz && isSimulated(vermont, { kind: 'missing-cable', cable: tenMegahertz.id })).toBe(false);
  });
});

describe('a station in a mission', () => {
  const step = (count = 1): void => {
    for (let i = 0; i < count; i++) EventBus.getInstance().emit(Events.UPDATE, FIXED_STEP_MS as never);
  };

  function build(): Station {
    const station = new GroundStation({ ...vermontGroundStation, spectrumAnalyzers: [] } as unknown as GroundStationConfig);
    const root = `gs-${station.uuid}`;
    document.body.innerHTML = ['root', `${root}-antenna1-headless`, `${root}-rf-front-end1-container`, `${root}-tx1-container`, `${root}-rx1-container`]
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

  it('has no line in the one receiver that lost its cable', async () => {
    const lines = (station: Station): (boolean | undefined)[] => {
      const updates = station.receivers[0].receiveModems.map((modem) => vi.spyOn(modem, 'update'));
      step();

      return updates.map((update) => update.mock.lastCall && update.mock.lastCall[0].line !== null);
    };
    expect(lines(build()).every((has) => has)).toBe(true);
    EventBus.getInstance().clear(Events.UPDATE);
    playVariant('receiver-cable-missing');
    await settled();
    const [first, ...others] = lines(build());
    expect(first).toBe(false);
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((has) => has)).toBe(true);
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
