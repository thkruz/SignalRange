import '../helpers/all-campaigns';
import type { GroundStation } from '@app/assets/ground-station/ground-station';
import { SCENARIOS } from '@app/scenario-manager';
import { AlarmService } from '@app/services/alarm-service';
import type { AppState } from '@app/sync/sync-manager';
import { TelemetryManager } from '@app/telemetry/telemetry-manager';
import { afterEach, expect, it, vi } from 'vitest';
import { endMission, startMission } from '../helpers/real-mission';

vi.setConfig({ testTimeout: 120_000 });

const HALF_S = 15;
type Mission = Awaited<ReturnType<typeof startMission>>;

/** What the player reads each second: Es/N0 of every modem, telemetry frames, and the alarms in their order */
function play({ stations, run }: Mission): object[] {
  return Array.from({ length: HALF_S }, () => {
    run(1);
    return {
      esN0: stations.map((station) => station.receivers.map((rx) => rx.state.modems.map((modem) => rx.getSignalsInBandwidth(modem).effectiveEsN0_dB?.toFixed(6)))),
      frames: TelemetryManager.isInitialized() ? TelemetryManager.getInstance().frameCount : 0,
      alarms: AlarmService.getCheckpointState()?.map((alarm) => `${alarm.assetId} ${alarm.message}`),
    };
  });
}

/**
 * The clock starts at another number after a load, so the last digits differ. The readings of a temperature log can be
 * taken one simulation step (1/60 s) later.
 */
const comparable = (key: string, value: unknown) => {
  if (key === 'temperatureLog') return undefined;

  return typeof value === 'number' ? Number(value.toPrecision(8)) : value;
};

/** Each page load gives the stations and their equipment new uuids */
const withoutUuids = (state: unknown) => JSON.parse(JSON.stringify(state, comparable).replaceAll(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gu, 'uuid')) as object;

/** `lastFrameElapsedS` and the values can be one simulation step off; the frame count of each second is in the trace */
const atEnd = ({ managerStates, ...rest }: AppState) => withoutUuids({ ...rest, managerStates: { ...managerStates, telemetry: undefined } });

/** Play a mission in one go, and again with a save and a resume in the middle. Everything must be the same. */
async function compare(id: string, { settings, start }: { settings?: object; start?: (stations: GroundStation[]) => void } = {}) {
  const whole = await startMission(id, { settings });
  whole.run(1);
  start?.(whole.stations);
  play(whole);
  const wholeSecondHalf = play(whole);
  const wholeEnd = atEnd(whole.save());
  endMission();

  const first = await startMission(id, { settings });
  first.run(1);
  start?.(first.stations);
  play(first);
  const save = first.save();
  endMission();

  const resumed = await startMission(id, { settings, save });
  // Saved again before the first tick
  const savedAgain = resumed.save();
  expect(withoutUuids(savedAgain.managerStates)).toEqual(withoutUuids(save.managerStates));
  expect(withoutUuids(savedAgain.objectiveStates)).toEqual(withoutUuids(save.objectiveStates));
  // The signal lists are worked out on the first tick; the settings must be there
  expect(savedAgain.groundStationStates?.map(({ equipment }) => equipment.receivers?.map((rx) => rx.modems))).toEqual(
    save.groundStationStates?.map(({ equipment }) => equipment.receivers?.map((rx) => rx.modems))
  );
  expect(play(resumed)).toEqual(wholeSecondHalf);
  expect(atEnd(resumed.save())).toEqual(wholeEnd);
  return { save, end: wholeEnd as { managerStates: NonNullable<AppState['managerStates']> }, secondHalf: wholeSecondHalf as { frames: number; alarms: string[] }[] };
}

const authored = (id: string) => SCENARIOS.find((scenario) => scenario.id === id)!.settings;

afterEach(() => {
  endMission();
  vi.unstubAllGlobals();
});

it('weather, faults and a feed angle the player set', async () => {
  const [front] = authored('nats-scenario24').weatherEvents!;
  const { save, secondHalf, end } = await compare('nats-scenario24', {
    settings: {
      weatherEvents: [{ ...front, startAfterObjectiveId: undefined, startTime: 5 }],
      // One is on during the save and ends after it, the other comes after the save. Between the whole seconds, when the alarms are read
      hardwareFaultEvents: [
        { id: 'gnss', groundStationId: 'VT-01', target: 'gpsdo-gnss-loss', startTime: 3, duration: 19.5 },
        { id: 'buc', groundStationId: 'VT-01', target: 'buc-overtemp', startTime: 23.5, params: { startTemperatureC: 80, coolingFactor: 1.4 } },
      ],
    },
    start: ([station]) => Object.assign(station.antennas[0].state, { trackingMode: 'manual', polarization: 12, targetPolarization: 12 }),
  });
  expect(save.managerStates?.weather).toBeDefined();
  expect(save.managerStates?.hardwareFaults).toMatchObject({ tripped: ['gnss'], cleared: [] });
  expect(end.managerStates.hardwareFaults).toMatchObject({ tripped: ['gnss', 'buc'], cleared: ['gnss'] });
  expect(save.groundStationStates?.[0].equipment.antennas?.[0].polarization).toBe(12);
  expect(secondHalf[0].alarms.length).toBeGreaterThan(1);
});

it('telemetry', async () => {
  const { secondHalf } = await compare('ccs-scenario3', {
    start: ([station]) => Object.assign(station.antennas[1].state, { azimuth: 166, elevation: 50, targetAzimuth: 166, targetElevation: 50 }),
  });
  expect(secondHalf.at(-1)?.frames).toBeGreaterThan(secondHalf[0].frames);
});

it('a stale ephemeris alarm that is active when the game is saved', async () => {
  const [burn] = authored('nats-eu-scenario24').spaceEvents!;
  const { save, secondHalf } = await compare('nats-eu-scenario24', { settings: { spaceEvents: [{ ...burn, maneuverAtS: 5 }] } });
  expect(save.managerStates?.alarms?.map((alarm) => alarm.message)).toContain('Ephemeris stale');
  for (const { alarms } of secondHalf) expect(alarms.filter((alarm) => alarm.endsWith('Ephemeris stale'))).toHaveLength(2);
});
