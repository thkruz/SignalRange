import { readFileSync } from 'node:fs';
import { hamSdrSandboxData, SANDBOX_BUILD } from '@app/campaigns/ham-sdr/sandbox';
import { createReadyReceiveBench, RECEIVE_BENCH_USB_CONNECTION_ID, s01Station } from '@app/campaigns/ham-sdr/tech/s01-station';
import { ANTENNA_CONFIG_KEYS } from '@app/equipment/antenna/antenna-config-keys';
import { buildExperimentScenario } from '@app/experiments/experiment-scenario';
import { ExperimentSession } from '@app/experiments/experiment-session';
import { fmVoiceReceiveBandwidth } from '@app/experiments/fm-voice-receive-bandwidth';
import { openBenchAntennas } from '@app/experiments/open-bench-antennas';
import { SandboxLoadoutService } from '@app/sandbox/sandbox-loadout';
import { ScenarioManager } from '@app/scenario-manager';

const def = fmVoiceReceiveBandwidth;
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** Every object reachable from `v`, to prove two sessions share no mutable state */
function objectsIn(v: unknown, out = new Set<object>()): Set<object> {
  if (v && typeof v === 'object' && !out.has(v)) {
    out.add(v);
    for (const child of Object.values(v)) {
      objectsIn(child, out);
    }
  }

  return out;
}

function snapshotStorage(): string {
  const entries: [string, string | null][] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i) as string;
    entries.push([key, localStorage.getItem(key)]);
  }

  return JSON.stringify(entries.sort());
}

afterEach(() => {
  ExperimentSession.end();
  localStorage.clear();
  globalThis.history.replaceState({}, '', '/');
  SandboxLoadoutService.destroy();
});

describe('authored station', () => {
  it('opens ready: powered laptop and SDR, USB connected, adapter seated, 3 m RG-58, quarter-wave', () => {
    const station = buildExperimentScenario(def).settings.hamStation;
    const byId = Object.fromEntries(station.devices.map((d) => [d.id, d]));
    expect(byId.laptop).toMatchObject({ kind: 'laptop', powered: true });
    expect(byId.sdr).toMatchObject({ kind: 'sdr', powered: true, radio: { vfoMHz: 146.55, mode: 'FM', filterHz: 15000, spanHz: 100000, squelch: 0 } });
    expect(byId['sdr-coax']).toMatchObject({ coax: { type: 'rg58', length: 3, unit: 'm' } });
    expect(byId['sdr-ant']).toMatchObject({ antenna: { kind: 'quarter-wave-vertical' } });
    expect(byId['sdr-adapter']).toBeDefined();
    expect(station.connections.every((c) => c.seated)).toBe(true);
    expect(station.connections.map((c) => c.id)).toEqual(['sdr-sma', 'sdr-adp-coax', 'sdr-feed', RECEIVE_BENCH_USB_CONNECTION_ID]);
    expect(station.faults).toEqual([]);
    expect(station.worksheets).toEqual([]);
    expect(station.emitters).toHaveLength(1);
    expect(station.emitters[0]).toMatchObject({ id: 'pine-ridge-bulletin', bandwidthHz: 16000 });
  });

  it('is a scenario with no objectives, dialogue, briefing or completion', () => {
    const s = buildExperimentScenario(def);
    expect(s.missionType).toBe('Experiment');
    expect(s.objectives ?? []).toEqual([]);
    expect(s.dialogClips).toBeUndefined();
    expect(s.settings.missionBriefUrl).toBeUndefined();
    expect(s.settings.isSync).toBe(false);
  });
});

describe('ExperimentSession lifecycle', () => {
  it('repeated launch and reset give deep-equal state with no shared objects', () => {
    const a = ExperimentSession.start(def);
    const b = ExperimentSession.start(def);
    const c = b.reset();
    expect(plain(b.scenario)).toEqual(plain(a.scenario));
    expect(plain(c.scenario)).toEqual(plain(a.scenario));
    const seen = objectsIn(a.scenario);
    for (const o of objectsIn(c.scenario)) {
      expect(seen.has(o)).toBe(false);
    }
    expect(ExperimentSession.current()).toBe(c);
  });

  it('reset discards changes made during the session', () => {
    const a = ExperimentSession.start(def);
    const sdr = a.scenario.settings.hamStation.devices.find((d) => d.id === 'sdr');
    if (sdr?.radio) {
      sdr.radio.filterHz = 3000;
    }
    a.scenario.settings.hamStation.connections.length = 0;
    const b = a.reset();
    expect(plain(b.scenario)).toEqual(plain(buildExperimentScenario(def)));
  });

  it('becomes the active scenario, unmodified', () => {
    const s = ExperimentSession.start(def);
    expect(ScenarioManager.getInstance().data).toBe(s.scenario);
    expect(ScenarioManager.getInstance().settings).toBe(s.scenario.settings);
  });

  it('a polluted sandbox loadout and ?antenna= URL override still yield authored state', () => {
    const polluted = { stations: { 0: { antenna: ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK } } };
    for (const id of [`experiment:${def.id}`, def.id, 'ham-sdr-sandbox']) {
      localStorage.setItem(`${SandboxLoadoutService.STORAGE_PREFIX}${id}`, JSON.stringify(polluted));
    }
    globalThis.history.replaceState({}, '', `/experiment/HTQRV?antenna=${ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK}&antenna.0=${ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK}`);
    const s = ExperimentSession.start(def);
    expect(plain(ScenarioManager.getInstance().settings)).toEqual(plain(buildExperimentScenario(def).settings));
    expect(s.scenario.settings.groundStations[0].antennas).not.toContain(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK);
  });

  it('launch, reset and end leave every stored value byte-identical', () => {
    localStorage.setItem('__APP_STORE__', JSON.stringify({ equipment: { marker: 1 } }));
    localStorage.setItem(`${SandboxLoadoutService.STORAGE_PREFIX}ham-sdr-sandbox`, JSON.stringify({ stations: {} }));
    localStorage.setItem('signalrange.checkpoint.v1:ham-sdr-s01', '{"x":1}');
    localStorage.setItem('scenario-progress', '{"ham-sdr-s01":true}');
    const before = snapshotStorage();
    const writes = vi.spyOn(Storage.prototype, 'setItem');
    const removes = vi.spyOn(Storage.prototype, 'removeItem');
    const clears = vi.spyOn(Storage.prototype, 'clear');
    ExperimentSession.start(def).reset().reset();
    ExperimentSession.end();
    expect(writes).not.toHaveBeenCalled();
    expect(removes).not.toHaveBeenCalled();
    expect(clears).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    expect(snapshotStorage()).toBe(before);
  });
});

describe('existing stations unchanged by the factory refactor', () => {
  it('S01 station config is identical to the pre-refactor capture', () => {
    const fixture = JSON.parse(readFileSync('test/experiments/fixtures/s01-station.pre-refactor.json', 'utf8'));
    // The original capture predates the change of operator identity.
    fixture.operator.callsign = 'K0XQW';
    expect(plain(s01Station)).toEqual(fixture);
  });

  it("Riley's Backyard is free play on the open-bench station plus the dipole on its shelf (replaces the pre-work hash guard)", () => {
    expect(plain(hamSdrSandboxData.settings.hamStation)).toEqual(plain({ ...openBenchAntennas.stationFactory(openBenchAntennas.defaultParams), build: SANDBOX_BUILD }));
    expect(hamSdrSandboxData.objectives ?? []).toHaveLength(0);
  });

  it('the factory returns fresh objects each call', () => {
    const a = createReadyReceiveBench();
    const b = createReadyReceiveBench();
    expect(plain(a)).toEqual(plain(b));
    expect(a.devices[0]).not.toBe(b.devices[0]);
  });
});

describe('session host and reception descriptions', () => {
  it('routes reset and leave requests to the registered host and drops them after', () => {
    const calls: string[] = [];
    ExperimentSession.setHost({ reset: () => calls.push('reset'), leave: () => calls.push('leave') });
    ExperimentSession.requestReset();
    ExperimentSession.requestLeave();
    ExperimentSession.setHost(null);
    ExperimentSession.requestReset();
    expect(calls).toEqual(['reset', 'leave']);
  });
});

describe('session reception settings', () => {
  afterEach(() => ExperimentSession.end());

  it('starts with descriptions off and no readings, and a reset starts over', () => {
    const first = ExperimentSession.start(def);
    expect(first.describeReception).toBe(false);
    expect(first.recordedCount).toBe(0);
    first.describeReception = true;
    first.recordedCount = 3;
    const again = first.reset();
    expect(again.describeReception).toBe(false);
    expect(again.recordedCount).toBe(0);
  });
});
