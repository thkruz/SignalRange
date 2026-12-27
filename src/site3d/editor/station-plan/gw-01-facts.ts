/**
 * @file gw-01-facts - What the station check needs to know about Galway beside its layout
 * @description The facts of the units at the antenna are what a unit has to meet
 * to be chosen, not read from a data sheet, so each is `assumed`. They go by the model that the layout names. Levels, frequencies and gains of the chain
 * are the ones the simulation uses (`src/campaigns/nats-eu/ground-stations.ts`). For the station check only: the game does not read it.
 *
 * The hub unit runs from the UPS. On-UPS load with every two-supply unit drawing all of it from UPS A: GPS reference 40,
 * splitter 30, level control 60, receive modem 60, transmit modems 1 and 3 80, encryptor 40, switches 72, router 45,
 * antenna controller 60, hub without the feed heater 300 (assumed): 787 W. A 2200 VA, 230 V class rack UPS is
 * stated at 1980 W (maker's data sheet, SMT2200RMI2U class), so it carries 40 percent.
 */
import type { CableChoices } from '../../cables/route-cables';
import choices from '../../layout/gw-01-cables.json';
import type { CableLink } from '../../layout/site-layout';
import type { StationFacts } from './export-station-plan';
import { MODELS, type ModelFacts, OPEN_ON_PURPOSE, type PortFacts, REQUIRED_LINKS, type SETTINGS } from './model-facts';

type Range = [number, number];

/** Uplinks 14005, 14035 and 14065 MHz with 36 MHz carriers, through a local oscillator of 12600 below them */
const TX_IF: Range = [1387, 1483];
/** Downlinks and beacons 11686 to 11810 MHz, through a local oscillator of 13100 above them */
const RX_IF: Range = [1272, 1432];
const L_BAND: Range = [950, 1750];
const KU_TX: Range = [13750, 14500];
const KU_RX: Range = [11350, 12100];
const KU_ALL: Range = [11350, 14500];
const REF: Range = [10, 10];
const AMPLIFIER = { p1db: 34, saturation: 36, inputLimit: 33 };
const UPCONVERTER = { p1db: 28, saturation: 30 };
/** Least rating of every part between the amplifier and the feed, watts; the amplifier gives 4 at saturation */
const RATING_W = 100;

/** From the rack to the hub of the dish, with the loop at the antenna */
const HUB_RUN_M = 35;
/** Low-loss coax of 10 mm at 1500 MHz, typical */
const HUB_DB_PER_M = 0.168;

const guide = (port: string, frequencyMHz: Range, more: Partial<PortFacts> = {}): PortFacts => ({
  port,
  basis: 'assumed',
  connector: 'WR-75',
  gender: null,
  signalClass: 'waveguide',
  frequencyMHz,
  required: true,
  ...more,
});
const coax = (port: string, more: Partial<PortFacts>): PortFacts => ({
  port,
  basis: 'assumed',
  connector: 'N',
  gender: 'female',
  impedanceOhm: 50,
  signalClass: 'IF',
  frequencyMHz: L_BAND,
  required: true,
  ...more,
});
const control = (port: string): PortFacts => ({ port, basis: 'assumed', signalClass: 'control', required: true });
const ground: PortFacts = { port: 'Ground stud', basis: 'assumed', signalClass: 'ground', required: true };
const supply: PortFacts = { port: 'Supply', basis: 'assumed', signalClass: 'power', direction: 'in', dc: { role: 'needs', minV: 21, maxV: 28 }, required: true };

const KU_MODELS: Readonly<Record<string, ModelFacts>> = {
  /** Makes up the loss of the cables to the room, so that the levels are those of a simulation without cable loss */
  'ku-hub': {
    kind: 'line-amplifier',
    ports: [
      coax('Transmit IF in', { direction: 'in', damageDbm: 10 }),
      coax('Transmit IF out', { direction: 'out', acceptsAlso: ['10MHz'], ref10MHz: 'supplies' }),
      coax('LNB IF in', { direction: 'in', acceptsAlso: ['10MHz'], ref10MHz: 'supplies', dc: { role: 'supplies', volts: 15 } }),
      coax('Receive IF out', { direction: 'out' }),
      coax('Beacon IF out', { direction: 'out', connector: 'F', impedanceOhm: 75, frequencyMHz: [1290, 1420] }),
      {
        port: '10 MHz input',
        basis: 'assumed',
        connector: 'BNC',
        gender: 'female',
        impedanceOhm: 50,
        signalClass: '10MHz',
        direction: 'in',
        frequencyMHz: REF,
        ref10MHz: 'needs',
        required: true,
      },
      { port: 'Ethernet', basis: 'assumed', connector: 'RJ-45', gender: 'female', signalClass: 'network', required: true },
      { port: 'Mains input', basis: 'assumed', connector: 'IEC C14', gender: 'male', signalClass: 'power', direction: 'in', required: true },
      { port: '24 V out \\d', basis: 'assumed', signalClass: 'power', direction: 'out', dc: { role: 'supplies', volts: 24 }, required: true },
      { port: 'Heater supply', basis: 'assumed', signalClass: 'power', direction: 'out', required: true },
      control('Control \\d'),
      ground,
    ],
    paths: [
      { from: 'Transmit IF in', to: 'Transmit IF out', gainDb: [0, 7], p1dbDbm: 10, basis: 'assumed' },
      { from: 'LNB IF in', to: 'Receive IF out', gainDb: [0, 7], p1dbDbm: 10, basis: 'assumed' },
      { from: 'LNB IF in', to: 'Beacon IF out', gainDb: [15, 25], p1dbDbm: 10, basis: 'assumed' },
      { from: '10 MHz input', to: 'Transmit IF out', carries: ['10MHz'], basis: 'assumed' },
      { from: '10 MHz input', to: 'LNB IF in', carries: ['10MHz'], basis: 'assumed' },
    ],
  },
  'ku-buc': {
    kind: 'upconverter',
    loOptionsMHz: [12600],
    inverting: false,
    ports: [
      coax('IF input', { direction: 'in', acceptsAlso: ['10MHz'], ref10MHz: 'needs', damageDbm: 10 }),
      guide('RF output', KU_TX, { direction: 'out', levelDbm: [null, UPCONVERTER.saturation, 16] }),
      supply,
      control('Monitor and control'),
      ground,
    ],
    paths: [{ from: 'IF input', to: 'RF output', gainDb: [18, 23], p1dbDbm: UPCONVERTER.p1db, saturationDbm: UPCONVERTER.saturation, basis: 'assumed' }],
  },
  'ku-sspa': {
    kind: 'high-power-amplifier',
    ports: [
      guide('RF input', KU_TX, { direction: 'in', damageDbm: AMPLIFIER.inputLimit }),
      guide('RF output', KU_TX, { direction: 'out', levelDbm: [null, AMPLIFIER.saturation, 24] }),
      supply,
      control('Monitor and control'),
      ground,
    ],
    paths: [{ from: 'RF input', to: 'RF output', gainDb: [0, 30], p1dbDbm: AMPLIFIER.p1db, saturationDbm: AMPLIFIER.saturation, basis: 'assumed' }],
  },
  'ku-omt': {
    kind: 'diplexer',
    ports: [guide('Transmit port', KU_TX, { ratingW: RATING_W }), guide('Common port', KU_ALL, { ratingW: RATING_W }), guide('Receive port', KU_RX, { ratingW: RATING_W })],
    paths: [
      { from: 'Transmit port', to: 'Common port', gainDb: -0.5, basis: 'assumed' },
      { from: 'Common port', to: 'Receive port', gainDb: -0.3, basis: 'assumed' },
    ],
  },
  'ku-reject': {
    kind: 'filter',
    ports: [guide('Antenna side', KU_RX, { ratingW: RATING_W }), guide('LNB side', KU_RX)],
    paths: [{ from: 'Antenna side', to: 'LNB side', gainDb: -0.3, basis: 'assumed' }],
  },
  'ku-lnb': {
    kind: 'lnb',
    loMHz: 13100,
    inverting: true,
    ports: [
      guide('Waveguide input', KU_RX, { direction: 'in' }),
      coax('IF output', { direction: 'out', acceptsAlso: ['10MHz'], ref10MHz: 'needs', dc: { role: 'needs', minV: 12, maxV: 18 } }),
    ],
    paths: [{ from: 'Waveguide input', to: 'IF output', gainDb: 65, basis: 'assumed' }],
  },
  'ku-feed': {
    kind: 'antenna-feed',
    ports: [guide('Waveguide input', KU_ALL, { ratingW: RATING_W }), { port: 'Heater', basis: 'assumed', signalClass: 'power', direction: 'in', required: true }],
  },
  'ground-rod': { ports: [{ port: 'Ground bar', basis: 'assumed', signalClass: 'ground', multipleLinks: true }] },
};

const plan = (kind: CableLink['kind'], ...ports: string[]): Record<string, CableLink['kind']> => Object.fromEntries(ports.map((p) => [p, kind]));

const PLANNED: NonNullable<StationFacts['planned']> = {
  'ku-hub': {
    ...plan('tx', 'Transmit IF in', 'Transmit IF out'),
    ...plan('rx', 'LNB IF in', 'Receive IF out', 'Beacon IF out'),
    ...plan('ref', '10 MHz input'),
    ...plan('lan', 'Ethernet'),
    ...plan('power', 'Mains input', 'Heater supply'),
    ...plan('dc', '24 V out 1', '24 V out 2'),
    ...plan('control', 'Control 1', 'Control 2'),
    ...plan('ground', 'Ground stud'),
  },
  'ku-buc': { ...plan('tx', 'IF input'), ...plan('waveguide', 'RF output'), ...plan('dc', 'Supply'), ...plan('control', 'Monitor and control'), ...plan('ground', 'Ground stud') },
  'ku-sspa': { ...plan('waveguide', 'RF input', 'RF output'), ...plan('dc', 'Supply'), ...plan('control', 'Monitor and control'), ...plan('ground', 'Ground stud') },
  'ku-omt': plan('waveguide', 'Transmit port', 'Common port', 'Receive port'),
  'ku-reject': plan('waveguide', 'Antenna side', 'LNB side'),
  'ku-lnb': { ...plan('waveguide', 'Waveguide input'), ...plan('rx', 'IF output') },
  'ku-feed': { ...plan('waveguide', 'Waveguide input'), ...plan('power', 'Heater') },
};

const inRoom = REQUIRED_LINKS.filter(([from, to]) => from.startsWith('room:') && to !== 'room:Overhead amplifier outlets');

const outlets = (port: string): PortFacts => ({ port, basis: 'assumed', connector: 'BS 1363', multipleLinks: true });
/** Galway's rooms have Irish wall outlets and no outlets for an amplifier */
const ROOMS: Readonly<Record<string, ModelFacts>> = {
  room: {
    ports: [{ port: '(Electrical panel|Ground bar|Transfer switch)', basis: 'assumed', multipleLinks: true }, outlets('Overhead outlets'), outlets('Desk power outlets')],
  },
  'ops-room': { ports: [outlets('.* outlets')] },
};

export const GW01: StationFacts = {
  choices: choices as CableChoices,
  models: { ...MODELS, ...KU_MODELS, ...ROOMS, 'ups-230': MODELS.ups, 'pdu-230': MODELS.pdu },
  planned: PLANNED,
  settings: {
    'tx-modem': { values: { powerDbm: -7, frequencyMHz: TX_IF }, basis: { powerDbm: 'assumed', frequencyMHz: 'assumed' } },
    'ku-buc': { values: { loMHz: 12600, gainDb: 23 }, basis: { loMHz: 'assumed', gainDb: 'assumed' } },
    'ku-lnb': { values: { gainDb: 65 }, basis: { gainDb: 'assumed' } },
  } satisfies typeof SETTINGS,
  redundancy: [['network-switch', 'net-switch.A', 'net-switch.B']],
  roles: { 'tx-modem.1': 'primary', 'tx-modem.2': 'spare', 'tx-modem.3': 'spare', 'tx-modem.4': 'spare' },
  requiredPorts: { 'tx-modem.1': ['HSSI data and clock (slot 2, J1)'], 'spectrum-analyzer': ['External reference in'] },
  requiredLinks: inRoom,
  openOnPurpose: [
    ...OPEN_ON_PURPOSE,
    ['pdu-230', 'Outlet \\d+', 'spare, not used'],
    ['ups-230', '(Card console|Serial port|USB port)', 'management or service port, not used'],
    ['ups-230', '(Outlet (2|3 \\(C19\\))|Switched outlet \\d)', 'spare, not used'],
    ['tx-modem', 'HSSI.*', 'spare modem channel', ['tx-modem.2']],
  ],
  worksWithAmplifierOff: new Set(),
  // No coax of the room carries the microwave signal
  topMhz: { txRf: TX_IF[1], rxRf: RX_IF[1], txIf: TX_IF[1], rxIf: RX_IF[1] },
  outsideRun: ({ from, to, kind }) => {
    const ends = [from, to].filter((ref) => ref.startsWith('@'));
    if (ends.length !== 1 || !ends[0].startsWith('@hub')) {
      return undefined;
    }

    return { lengthM: HUB_RUN_M, ...(kind === 'tx' || kind === 'rx' ? { lossDb: Math.round(HUB_RUN_M * HUB_DB_PER_M * 100) / 100 } : {}) };
  },
};
