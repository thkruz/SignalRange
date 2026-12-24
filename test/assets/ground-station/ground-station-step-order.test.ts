import { RfChain, RfFrontEnd } from '@klgs/equipment';
import { vi } from 'vitest';
import { GroundStation } from '../../../src/assets/ground-station/ground-station';
import type { GroundStationConfig } from '../../../src/assets/ground-station/ground-station-state';
import { vermontGroundStation } from '../../../src/campaigns/nats/ground-stations';
import { AntennaCore } from '../../../src/equipment/antenna';
import { RealTimeSpectrumAnalyzer } from '../../../src/equipment/real-time-spectrum-analyzer/real-time-spectrum-analyzer';
import { EventBus } from '../../../src/events/event-bus';
import { Events } from '../../../src/events/events';
import type { PhysicalPlantManager } from '../../../src/physical/physical-plant-manager';
import { setActivePlant } from '../../../src/physical/plant-bridge';
import { FIXED_STEP_MS } from '../../../src/simulation/sim-clock';
import { SimulationManager } from '../../../src/simulation/simulation-manager';

const config = {
  id: 'TEST-01',
  name: 'Test Ground Station',
  location: { latitude: 25.7617, longitude: -80.1918, elevation: 20 },
  antennas: ['C_BAND_9M_VORTEK', 'C_BAND_9M_VORTEK'],
  rfFrontEnds: [{}, {}],
  spectrumAnalyzers: [{}, {}, {}, {}],
  transmitters: [{}, {}, {}, {}],
  receivers: [{}, {}, {}, {}],
} as unknown as GroundStationConfig;

const step = () => EventBus.getInstance().emit(Events.UPDATE, FIXED_STEP_MS as never);

function build(overrides: Partial<GroundStationConfig> = {}): GroundStation {
  const station = new GroundStation({ ...config, ...overrides });
  const {
    antennas = 0,
    spectrumAnalyzers = 0,
    transmitters = 0,
    receivers = 0,
    rfFrontEnds = 0,
  } = Object.fromEntries(Object.entries({ ...config, ...overrides }).map(([key, value]) => [key, Array.isArray(value) ? value.length : 0]));
  const root = `gs-${station.uuid}`;
  const ids = [
    ...Array.from({ length: antennas }, (_, i) => `${root}-antenna${i + 1}-headless`),
    ...Array.from({ length: rfFrontEnds }, (_, i) => `${root}-rf-front-end${i + 1}-container`),
    ...Array.from({ length: spectrumAnalyzers }, (_, i) => `${root}-specA${i + 1}-container`),
    ...Array.from({ length: transmitters }, (_, i) => `${root}-tx${i + 1}-container`),
    ...Array.from({ length: receivers }, (_, i) => `${root}-rx${i + 1}-container`),
  ];
  document.body.innerHTML = ['root', ...ids].map((id) => `<div id="${id}"></div>`).join('');
  station.initializeEquipment();
  return station;
}

/** The number of modem carriers each front end got in its last step */
function carrierCounts(station: GroundStation): () => number[] {
  const updates = station.rfFrontEnds.map(({ device }) => vi.spyOn(device, 'update'));
  return () => updates.map((update) => update.mock.lastCall![0].transmit.carriers.length);
}

describe('GroundStation step order', () => {
  beforeEach(() => {
    // Only the test steps the simulation
    vi.stubGlobal('requestAnimationFrame', () => 0);
    // Every rack repeats the same ids, and jsdom finds the first in the page instead of the first inside the element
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
    setActivePlant(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    EventBus.getInstance().clear(Events.UPDATE);
    document.body.innerHTML = '';
  });

  it('steps every device once, antennas first and analyzers last', () => {
    const station = build();
    const calls: string[] = [];
    const log = (target: object, method: string, name: string) => {
      const original = (target as Record<string, (...args: unknown[]) => unknown>)[method];
      vi.spyOn(target as Record<string, () => unknown>, method).mockImplementation(function (this: unknown, ...args: unknown[]) {
        calls.push(name);
        return original.apply(this, args);
      });
    };
    log(AntennaCore.prototype, 'update', 'antenna');
    log(RfChain.prototype, 'update', 'chain');
    log(RfFrontEnd.prototype, 'update', 'front end');
    log(RealTimeSpectrumAnalyzer.prototype, 'update', 'analyzer');

    step();

    expect(calls).toEqual(['antenna', 'antenna', 'chain', 'front end', 'chain', 'front end', 'analyzer', 'analyzer', 'analyzer', 'analyzer']);
    station.destroy();
  });

  it('gives each front end its own two transmitters, in the same step', () => {
    const station = build();
    const counts = carrierCounts(station);
    step();
    expect(counts()).toEqual([0, 0]);

    station.transmitters[1].state.modems[2].isTransmitting = true;
    station.transmitters[3].state.modems[0].isTransmitting = true;
    station.transmitters[3].state.modems[1].isTransmitting = true;
    step();

    expect(counts()).toEqual([1, 2]);
    station.destroy();
  });

  it('stops the carriers while the modems have no supply, and keeps their settings', () => {
    const station = build();
    station.transmitters[0].state.modems[0].isTransmitting = true;
    const counts = carrierCounts(station);
    let isModemPowered = false;
    const plant = {
      engineMap: { antenna: 'dish', lnb: 'dish', modem: 'rack' },
      isPartPowered: (id: string) => id !== 'rack' || isModemPowered,
      preLnaLossDb: () => 0,
      postLnaLossDb: () => 0,
    };
    setActivePlant(plant as unknown as PhysicalPlantManager);

    step();
    expect(counts()).toEqual([0, 0]);
    expect(station.transmitters[0].getStatusAlarms()).toEqual([{ message: 'No Supply Power', severity: 'error' }]);

    isModemPowered = true;
    step();
    expect(station.transmitters[0].state.modems[0].isTransmitting).toBe(true);
    expect(counts()).toEqual([1, 0]);
    station.destroy();
  });

  it('still steps the modems that have no front end', () => {
    const station = build({ antennas: ['C_BAND_9M_VORTEK'], rfFrontEnds: [{}], spectrumAnalyzers: [{}] } as unknown as Partial<GroundStationConfig>);
    const orphans = [station.transmitters[2], station.receivers[3]].map((equipment) => vi.spyOn(equipment, 'afterStep'));
    step();
    for (const orphan of orphans) expect(orphan).toHaveBeenCalledTimes(1);
    station.destroy();
  });

  it('logs what the amplifier does by itself', () => {
    const { rfFrontEnds, transmitters } = vermontGroundStation;
    const [frontEnd] = rfFrontEnds;
    build({ rfFrontEnds: [{ ...frontEnd, hpa: { ...frontEnd.hpa, backOff: 0 } }], transmitters } as never);
    const logged: string[] = [];
    EventBus.getInstance().on(Events.EQUIPMENT_ACTION, ({ message }) => logged.push(message));
    for (let i = 0; i < 5; i++) step();

    expect(logged).toEqual(['HPA output limiting at the station limit (59.0 dBm, 794 W)']);
  });

  it('stops stepping its equipment when it is destroyed', () => {
    const station = build();
    const afterStep = vi.spyOn(station.rfFrontEnds[0], 'afterStep');
    station.destroy();
    step();
    expect(afterStep).not.toHaveBeenCalled();
  });
});
