/**
 * @file row-places - Where a C3 checklist row is done on the 3D bench
 * The place is worked out from what the row checks, so it cannot drift from the station. It names the thing to use, never
 * the setting or the result. A row that has its own `where` keeps it.
 */
import type { HamDeviceConfig, HamStationConfig } from '@app/ham/ham-station-config';
import type { Condition, Objective } from '@app/objectives/objective-types';

export interface RowPlace {
  where: string;
  locate?: string;
}

const LOGBOOK = 'kit:logbook';
const WORKSHEETS: RowPlace = { where: 'Logbook > Worksheets', locate: LOGBOOK };
const STATION_LOG: RowPlace = { where: 'Logbook > Station log', locate: LOGBOOK };
const SIGNALBENCH: RowPlace = { where: 'laptop > SignalBench' };
const PACKET: RowPlace = { where: 'laptop > Packet terminal' };
const FIXED: Readonly<Record<string, RowPlace>> = {
  'mission-brief-opened': { where: 'Logbook > Mission brief', locate: LOGBOOK },
};

/** Kinds with a front panel and a mic, best match first */
const RADIO_KINDS: readonly HamDeviceConfig['kind'][] = ['hf-rig', 'mobile', 'handheld', 'dmr-handheld'];
const RADIO_NAMES = new Set([
  'keyReleased',
  'dummyLoadUsed',
  'noResetDuringTx',
  'txOkWithin',
  'txRefused',
  'audioReported',
  'contact',
  'contactItems',
  'hfContact',
  'satContact',
  'satRelayedCorrected',
  'monitoredChannelClear',
  'listenedBeforeFirstCall',
  'relayHeard',
  'desenseFree',
  'netMessageExact',
  'netClosed',
  'netCheckedIn',
]);

type Device = HamDeviceConfig;

const byId = (station: HamStationConfig, id: string | undefined): Device | undefined => station.devices.find((d) => d.id === id);
const byKind = (station: HamStationConfig, kind: Device['kind']): Device | undefined => station.devices.find((d) => d.kind === kind);

function radioPlace(station: HamStationConfig, id?: string): RowPlace | null {
  const named = byId(station, id);
  const radio = named ?? RADIO_KINDS.map((k) => byKind(station, k)).find((d) => d !== undefined);

  if (!radio) return null;

  return radio.kind === 'sdr' ? SIGNALBENCH : { where: `${radio.label} > Operate` };
}

/** A device, or the plug between two of them when the id is a connection */
function partPlace(station: HamStationConfig, id: string, command = ''): RowPlace {
  const device = byId(station, id);

  if (device) return { where: command ? `${device.label} > ${command}` : `${device.label}, on the bench` };
  const plug = station.connections.find((c) => c.id === id);

  return plug ? plugsPlace(station, `${plug.a.deviceId}~${plug.b.deviceId}`) : { where: 'on the bench' };
}

/** "sdr.ant~term.in" is a plug between two devices */
function plugsPlace(station: HamStationConfig, pair: string): RowPlace {
  const [a, b] = pair.split('~').map((end) => byId(station, end.split('.')[0])?.label);

  return a && b ? { where: `on the bench: the plug between ${a} and ${b}` } : { where: 'the plugs on the bench' };
}

function measuredPlace(station: HamStationConfig, name: string, json: string): RowPlace {
  if (name === 'swrReading') return { where: `${byKind(station, 'swr-meter')?.label ?? 'SWR meter'} > Read` };
  // The better and worse readings of a contrast are receiver readings in every C3 mission
  if (name === 'measuredContrast') return SIGNALBENCH;
  if (name === 'sweepMinSwrNear' || json.includes('"instrument":"analyzer"')) return { where: `${byKind(station, 'analyzer')?.label ?? 'Antenna analyzer'} > Use` };
  if (json.includes('"instrument":"receiver"')) return SIGNALBENCH;
  const { target, coax } = (JSON.parse(json) as { placement?: { target?: string; coax?: string } }).placement ?? {};

  if (json.includes('"instrument":"battery-monitor"')) return partPlace(station, target ?? '', 'Read battery gauge');
  if (coax) return partPlace(station, coax, 'Continuity test');

  return partPlace(station, target ?? '', 'Pick up the multimeter');
}

function eventPlace(station: HamStationConfig, kind: string, arg: string): RowPlace | null {
  switch (kind) {
    case 'inspect':
      return partPlace(station, arg, 'Look closely');
    case 'seat':
      return partPlace(station, arg, 'Tighten');
    case 'power':
      return partPlace(station, arg, 'Switch on');
    case 'connect':
      return plugsPlace(station, arg);
    case 'install':
      return { where: 'the part it replaces > Swap in' };
    case 'calibrate':
      return partPlace(station, arg, 'Use');
    case 'meter':
      return { where: 'multimeter > function dial' };
    case 'rx':
      return SIGNALBENCH;
    case 'packet':
      return PACKET;
    default:
      return radioPlace(station);
  }
}

/** The place of one condition by its id, or null when the row is not done at a place (a Knowledge Check) */
export function placeOf(id: string, station: HamStationConfig): RowPlace | null {
  if (FIXED[id]) return FIXED[id];
  if (!id.startsWith('c3:')) return null;
  const [name, ...rest] = id.slice(3).split(':');
  const args = rest.join(':');

  switch (name) {
    case 'worksheet':
      return WORKSHEETS;
    case 'brownoutSeen':
      return STATION_LOG;
    case 'measured':
    case 'measuredContrast':
    case 'swrReading':
    case 'sweepMinSwrNear':
      return measuredPlace(station, name, args);
    case 'event':
      return eventPlace(station, rest[0], rest[1] ?? '');
    case 'seated':
      return plugsPlace(station, args);
    case 'faultCleared':
      return partPlace(station, station.faults.find((f) => f.id === rest[0])?.target ?? '');
    case 'running':
      return partPlace(station, rest[0], 'Switch on');
    case 'poweredOff':
      return partPlace(station, rest[0], 'Switch off');
    case 'antennaAt':
      return partPlace(station, rest[0]);
    case 'bearingFound':
      return { where: `${station.devices.find((d) => d.antenna?.kind.includes('yagi'))?.label ?? 'antenna'} > Adjust, then laptop > SignalBench` };
    case 'signalVisible':
    case 'satBeaconHeard':
    case 'satDownlinkHeard':
      return SIGNALBENCH;
    case 'radioSetting':
    case 'receiverReads':
      return radioPlace(station, rest[0]);
    case 'heard':
    case 'heardNow':
      return radioPlace(station, rest[2]);
    default:
      if (name.startsWith('packet')) return PACKET;

      return RADIO_NAMES.has(name) || name.startsWith('repeater') || name.startsWith('dmr')
        ? radioPlace(station, name.startsWith('dmr') ? 'dmr-ht' : rest.find((r) => byId(station, r)))
        : null;
  }
}

const placed = (condition: Condition, station: HamStationConfig): Condition => {
  if (condition.where || condition.hidden) return condition;
  const place = placeOf(condition.id ?? condition.type, station);

  return place ? { ...condition, ...place, ...(condition.locate ? { locate: condition.locate } : {}) } : condition;
};

/** The same objectives with a place on every row that is done somewhere */
export function withRowPlaces(objectives: Objective[], station: HamStationConfig | undefined): Objective[] {
  return station ? objectives.map((o) => ({ ...o, conditions: o.conditions.map((c) => placed(c, station)) })) : objectives;
}
