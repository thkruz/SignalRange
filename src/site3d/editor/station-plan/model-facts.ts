/**
 * @file model-facts - What the station check needs to know about each model and the room files do not say
 * @description Electrical facts only: nothing here says what is wired to what, which comes from the layout. Each fact has a
 * basis: `stated` is read from the data sheet or manual of the product the model follows, `assumed` is our own choice.
 * Levels are dBm of all carriers together, ratings watts, frequencies MHz. For the station check only: the game does not read it.
 */

export type Basis = 'stated' | 'assumed';
type Range = [number, number];
export type SignalClass = 'IF' | 'RF' | 'waveguide' | '10MHz' | 'power' | 'ground' | 'serial' | 'network' | 'usb' | 'video' | 'fiber' | 'control';

export interface PortFacts {
  /** Labels this applies to, as a whole-label pattern */
  readonly port: string;
  readonly basis: Basis;
  readonly signalClass?: SignalClass;
  readonly acceptsAlso?: SignalClass[];
  readonly direction?: 'in' | 'out' | 'bidirectional';
  readonly connector?: string;
  readonly gender?: 'male' | 'female' | null;
  readonly impedanceOhm?: number | null;
  readonly frequencyMHz?: Range;
  /** min, max, nominal */
  readonly levelDbm?: [number | null, number | null, number | null];
  readonly damageDbm?: number;
  readonly dc?: { role: 'supplies' | 'needs' | 'blocks' | 'forbidden'; volts?: number; minV?: number; maxV?: number } | null;
  readonly ref10MHz?: 'supplies' | 'needs';
  readonly ratingW?: number | null;
  /** A rating is continuous unless this says otherwise */
  readonly ratingKind?: 'not-stated';
  readonly required?: boolean;
  readonly multipleLinks?: boolean;
}

export interface PathFacts {
  readonly from: string;
  readonly to: string;
  /** One number is a fixed gain, a loss is negative */
  readonly gainDb?: number | Range;
  readonly basis: Basis;
  readonly position?: string;
  readonly carries?: ('dc' | '10MHz')[];
  readonly dc?: 'passes' | 'blocks';
  readonly ratedOutputDbm?: number;
  readonly p1dbDbm?: number;
  readonly saturationDbm?: number;
  /** Basis of the output powers where it differs from that of the gain */
  readonly outputBasis?: { ratedOutputDbm?: Basis; p1dbDbm?: Basis; saturationDbm?: Basis };
}

export interface ModelFacts {
  readonly kind?: string;
  readonly loMHz?: number;
  readonly loOptionsMHz?: number[];
  readonly inverting?: boolean;
  readonly offsetMHz?: number;
  readonly ports?: PortFacts[];
  readonly paths?: PathFacts[];
}

const IF_TX: Range = [950, 1750];
const C_TX: Range = [5850, 6425];
const C_RX: Range = [3625, 4200];
const L_RX: Range = [1050, 1625];
const WR137: Range = [5850, 8200];
const HPA_BAND: Range = [5850, 6650];
const REF: Range = [10, 10];
const AMPLIFIER = { rated: 63.01, p1db: 60, saturation: 64.1, inputLimit: 15 };
const UPCONVERTER = { p1db: 28, saturation: 30.16 };

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);
const noStatedLoss = (from: string, to: string): PathFacts => ({ from, to, gainDb: 0, basis: 'assumed' });
const guide = (ratingW: number, basis: Basis): PortFacts => ({ port: '.*', basis, signalClass: 'waveguide', frequencyMHz: WR137, ratingW, required: true });
const rf = (port: string, more: Omit<PortFacts, 'port' | 'basis' | 'signalClass'>, basis: Basis = 'stated'): PortFacts => ({ port, basis, signalClass: 'RF', ...more });
const ethernet: PortFacts = { port: '(Ethernet( \\(J\\d+\\))?|Ethernet \\(RJ45\\)|Management Ethernet.*|Network card|Network port)', basis: 'assumed', required: true };
const bonded: PortFacts = { port: '(Ground stud|Ground screw)', basis: 'assumed', required: true };

export const MODELS: Readonly<Record<string, ModelFacts>> = {
  'tx-modem': {
    kind: 'modem',
    ports: [
      { port: 'Transmit IF out \\(J7\\)', basis: 'stated', frequencyMHz: IF_TX, levelDbm: [-30, -5, -15], required: true },
      { port: 'IF monitor \\(J13\\)', basis: 'assumed', frequencyMHz: IF_TX, levelDbm: [null, null, -35] },
      { port: 'External reference in \\(J3\\)', basis: 'stated', frequencyMHz: REF, ref10MHz: 'needs', required: true },
      { port: 'ASI in.*', basis: 'stated', impedanceOhm: 75 },
      ethernet,
      bonded,
    ],
  },
  'if-hybrid': {
    kind: 'active-splitter',
    ports: [
      { port: 'Combiner output', basis: 'assumed', required: true },
      { port: '(Combiner|Splitter) (input.*|output.*|monitor)', basis: 'stated', frequencyMHz: [850, 2450] },
      { port: '(Splitter input|Combiner input \\d)', basis: 'stated', damageDbm: 16 },
      { port: 'Splitter input', basis: 'assumed', required: true },
      ethernet,
      bonded,
    ],
    paths: [
      ...range(4).map((i): PathFacts => ({ from: `Combiner input ${i}`, to: 'Combiner output', gainDb: [-1, 1], p1dbDbm: 10, basis: 'assumed' })),
      ...range(4).map((i): PathFacts => ({ from: 'Splitter input', to: `Splitter output ${i}`, gainDb: [-1, 1], p1dbDbm: 0, basis: 'assumed' })),
      { from: 'Splitter input', to: 'Splitter monitor', gainDb: -20, basis: 'assumed' },
    ],
  },
  'splitter-2way': {
    kind: 'splitter',
    ports: [
      { port: '(IF input|Output \\d)', basis: 'stated', frequencyMHz: [950, 2150], ratingW: 10, ratingKind: 'not-stated' },
      { port: 'IF input', basis: 'assumed', required: true },
    ],
    paths: [
      { from: 'IF input', to: 'Output 1', gainDb: -3.3, dc: 'passes', basis: 'stated' },
      { from: 'IF input', to: 'Output 2', gainDb: -3.3, basis: 'stated' },
    ],
  },
  'rack-buc': {
    kind: 'upconverter',
    loOptionsMHz: [7000, 7100, 7500],
    inverting: true,
    ports: [
      { port: 'IF input', basis: 'assumed', frequencyMHz: IF_TX, required: true },
      rf('RF output', { frequencyMHz: C_TX, levelDbm: [null, UPCONVERTER.saturation, 16], required: true }, 'assumed'),
      rf('RF sample output', { frequencyMHz: C_TX, levelDbm: [null, UPCONVERTER.saturation - 20, null] }, 'assumed'),
      { port: '10 MHz input', basis: 'assumed', frequencyMHz: REF, ref10MHz: 'needs', required: true },
      ethernet,
      bonded,
    ],
    paths: [
      { from: 'IF input', to: 'RF output', gainDb: [0, 70], p1dbDbm: UPCONVERTER.p1db, saturationDbm: UPCONVERTER.saturation, basis: 'assumed' },
      { from: 'IF input', to: 'RF sample output', basis: 'assumed' },
    ],
  },
  'pad-hpa': {
    kind: 'pad',
    ports: [rf('Input', { ratingW: 5, required: true }), rf('Output', { required: true })],
    paths: [{ from: 'Input', to: 'Output', gainDb: -20, basis: 'stated' }],
  },
  hpa: {
    kind: 'high-power-amplifier',
    ports: [
      rf('RF input \\(J7\\)', { frequencyMHz: HPA_BAND, damageDbm: AMPLIFIER.inputLimit, required: true }, 'assumed'),
      // A waveguide flange: the signal class comes from the catalog's connector
      { port: 'RF output \\(J8\\)', basis: 'assumed', frequencyMHz: HPA_BAND, levelDbm: [null, AMPLIFIER.saturation, 53], required: true },
      rf('RF output sample \\(J10\\)', { frequencyMHz: HPA_BAND, levelDbm: [null, AMPLIFIER.saturation - 50, null] }, 'assumed'),
      { port: 'Service port \\(J4\\)', basis: 'assumed', signalClass: 'serial' },
      { port: 'Discrete control \\(J1\\)', basis: 'assumed', required: true, multipleLinks: true },
      ethernet,
      bonded,
    ],
    paths: [
      {
        from: 'RF input (J7)',
        to: 'RF output (J8)',
        gainDb: [40, 70],
        ratedOutputDbm: AMPLIFIER.rated,
        p1dbDbm: AMPLIFIER.p1db,
        saturationDbm: AMPLIFIER.saturation,
        basis: 'assumed',
        outputBasis: { ratedOutputDbm: 'stated' },
      },
    ],
  },
  'wg-section-a': { kind: 'waveguide', ports: [guide(1550, 'stated')], paths: [noStatedLoss('Amplifier end', 'Far end')] },
  'wg-section-b': { kind: 'waveguide', ports: [guide(1550, 'stated')], paths: [noStatedLoss('Amplifier end', 'Far end')] },
  'hpa-waveguide': {
    kind: 'waveguide',
    ports: [guide(1550, 'stated')],
    paths: [
      noStatedLoss('Joint with section A', 'Switch joint, amplifier A'),
      noStatedLoss('Joint with section B', 'Switch joint, amplifier B'),
      noStatedLoss('Switch joint, load', 'Load joint'),
      noStatedLoss('Switch joint, antenna', 'Coupler joint, below'),
      noStatedLoss('Coupler joint, above', 'To the antenna'),
    ],
  },
  'wg-switch': {
    kind: 'transfer-switch',
    ports: [
      { ...guide(12000, 'stated'), port: 'Port \\d' },
      { port: 'Control connector', basis: 'stated', dc: { role: 'needs', minV: 21, maxV: 32 }, required: true },
    ],
    paths: (
      [
        [1, 2, 'B-on-air'],
        [3, 4, 'B-on-air'],
        [3, 2, 'A-on-air'],
        [1, 4, 'A-on-air'],
      ] as const
    ).map(([a, b, position]): PathFacts => ({ from: `Port ${a}`, to: `Port ${b}`, gainDb: [-0.02, 0], position, basis: 'assumed' })),
  },
  coupler: {
    kind: 'coupler',
    ports: [
      { ...guide(1550, 'assumed'), port: 'Main line, (input|output)' },
      { port: 'Sample port', basis: 'assumed', frequencyMHz: WR137, levelDbm: [null, AMPLIFIER.saturation - 40, null], required: true },
    ],
    paths: [
      { from: 'Main line, input', to: 'Main line, output', gainDb: -0.1, basis: 'assumed' },
      { from: 'Main line, input', to: 'Sample port', gainDb: -40, basis: 'stated' },
    ],
  },
  'dummy-load': {
    kind: 'load',
    ports: [
      { ...guide(2700, 'stated'), port: 'Waveguide input' },
      { port: 'Over-temperature contact', basis: 'assumed', required: true, multipleLinks: true },
    ],
  },
  'term-n': {
    kind: 'load',
    ports: [rf('Input', { frequencyMHz: HPA_BAND, required: true }, 'assumed')],
  },
  // A copper bar with a tapped hole at every unit of the rack; only the conductor to the room's bar must be there
  'rack-bond-bar': {
    ports: [
      { port: 'Conductor lug', basis: 'assumed', required: true },
      { port: 'Stud U\\d+', basis: 'assumed' },
    ],
  },
  omt: {
    kind: 'diplexer',
    ports: [
      { port: 'Transmit port', basis: 'assumed', signalClass: 'waveguide', ratingW: 1000, frequencyMHz: C_TX, required: true },
      { port: 'Receive port', basis: 'assumed', signalClass: 'waveguide', frequencyMHz: C_RX, required: true },
      { port: 'Common port', basis: 'assumed', signalClass: 'waveguide', direction: 'bidirectional', ratingW: null, required: true },
    ],
    paths: [
      { from: 'Transmit port', to: 'Common port', gainDb: -0.2, basis: 'assumed' },
      { from: 'Common port', to: 'Receive port', basis: 'assumed' },
    ],
  },
  horn: { kind: 'antenna-feed', ports: [{ port: 'connection', basis: 'assumed', signalClass: 'waveguide', direction: 'bidirectional', ratingW: null, required: true }] },
  'pad-20db': {
    kind: 'pad',
    ports: [rf('Input', { ratingW: 5, required: true }), rf('Output', {})],
    paths: [{ from: 'Input', to: 'Output', gainDb: -20, basis: 'stated' }],
  },
  'analyzer-selector': {
    kind: 'switch',
    ports: [
      { port: '(Receive IF in|Transmit sample in|Common output)', basis: 'stated', ratingW: 100 },
      rf('Transmit sample in', { direction: 'in' }),
      { port: 'Common output', basis: 'stated', acceptsAlso: ['RF'] },
      { port: 'Receive IF in', basis: 'assumed', required: true },
    ],
    paths: [
      { from: 'Receive IF in', to: 'Common output', position: 'receive', basis: 'assumed' },
      { from: 'Transmit sample in', to: 'Common output', position: 'transmit', basis: 'assumed' },
    ],
  },
  'loop-translator': {
    kind: 'translator',
    offsetMHz: 2225,
    ports: [
      rf('RF input (A|B)', { frequencyMHz: C_TX, required: true }, 'assumed'),
      rf('RF output', { frequencyMHz: C_RX, required: true }, 'assumed'),
      { port: '10 MHz input', basis: 'assumed', frequencyMHz: REF, ref10MHz: 'needs', required: true },
      ethernet,
      bonded,
    ],
    paths: [
      { from: 'RF input A', to: 'RF output', gainDb: -16, position: 'A', basis: 'assumed' },
      { from: 'RF input B', to: 'RF output', gainDb: -16, position: 'B', basis: 'assumed' },
    ],
  },
  lnb: {
    kind: 'lnb',
    loMHz: 5250,
    inverting: true,
    ports: [
      { port: 'Waveguide input', basis: 'assumed', signalClass: 'waveguide', frequencyMHz: C_RX, required: true },
      {
        port: 'IF output',
        basis: 'stated',
        signalClass: 'IF',
        direction: 'out',
        acceptsAlso: ['10MHz'],
        frequencyMHz: L_RX,
        dc: { role: 'needs', minV: 12, maxV: 18 },
        ref10MHz: 'needs',
        required: true,
      },
    ],
    paths: [{ from: 'Waveguide input', to: 'IF output', gainDb: [60, 65], basis: 'assumed' }],
  },
  'lnb-plate': {
    kind: 'switch',
    ports: [
      bonded,
      { port: 'Waveguide (A|B|common)', basis: 'assumed', signalClass: 'waveguide', frequencyMHz: C_RX, required: true },
      {
        port: 'IF input (A|B)',
        basis: 'assumed',
        signalClass: 'IF',
        acceptsAlso: ['10MHz'],
        frequencyMHz: L_RX,
        dc: { role: 'supplies', volts: 15 },
        ref10MHz: 'supplies',
        required: true,
      },
      { port: 'IF common output', basis: 'assumed', frequencyMHz: L_RX, required: true },
      rf('Test signal input', { frequencyMHz: C_RX, required: true }, 'assumed'),
      { port: '10 MHz input', basis: 'assumed', frequencyMHz: REF, ref10MHz: 'needs', required: true },
      { port: 'Control and power', basis: 'assumed', signalClass: 'control', acceptsAlso: ['power'], dc: { role: 'needs' }, required: true },
    ],
    paths: [
      { from: 'Waveguide common', to: 'Waveguide A', position: 'A', basis: 'assumed' },
      { from: 'Waveguide common', to: 'Waveguide B', position: 'B', basis: 'assumed' },
      { from: 'Test signal input', to: 'Waveguide A', gainDb: -30, basis: 'assumed' },
      { from: 'Test signal input', to: 'Waveguide B', gainDb: -30, basis: 'assumed' },
      { from: 'IF input A', to: 'IF common output', position: 'A', basis: 'assumed' },
      { from: 'IF input B', to: 'IF common output', position: 'B', basis: 'assumed' },
      { from: 'IF input A', to: 'Beacon tap', basis: 'assumed' },
      { from: 'IF input B', to: 'Beacon tap', basis: 'assumed' },
      { from: '10 MHz input', to: 'IF input A', carries: ['10MHz'], basis: 'assumed' },
      { from: '10 MHz input', to: 'IF input B', carries: ['10MHz'], basis: 'assumed' },
      { from: 'Control and power', to: 'IF input A', carries: ['dc'], basis: 'assumed' },
      { from: 'Control and power', to: 'IF input B', carries: ['dc'], basis: 'assumed' },
    ],
  },
  'pad-match': {
    kind: 'pad',
    ports: [
      { port: 'Input', basis: 'stated', ratingW: 1 },
      { port: 'Output', basis: 'assumed', required: true },
    ],
    paths: [{ from: 'Input', to: 'Output', gainDb: -5.7, basis: 'stated' }],
  },
  'if-filter': {
    kind: 'filter',
    ports: [{ port: 'Port \\d', basis: 'stated', frequencyMHz: [1000, 2000], ratingW: 50, ratingKind: 'not-stated', required: true }],
    paths: [
      { from: 'Port 1', to: 'Port 2', gainDb: -1, basis: 'stated' },
      { from: 'Port 2', to: 'Port 1', gainDb: -1, basis: 'stated' },
    ],
  },
  'notch-filter': {
    kind: 'filter',
    ports: [{ port: 'Port \\d', basis: 'stated', frequencyMHz: [1000, 2000], ratingW: 50, ratingKind: 'not-stated', required: true }],
    paths: [
      { from: 'Port 1', to: 'Port 2', gainDb: -0.5, basis: 'assumed' },
      { from: 'Port 2', to: 'Port 1', gainDb: -0.5, basis: 'assumed' },
    ],
  },
  agc: {
    kind: 'agc',
    ports: [
      { port: 'Module \\d (input|output)', basis: 'stated', frequencyMHz: [850, 2150] },
      { port: 'Module \\d input', basis: 'assumed', levelDbm: [-50, -15, null], damageDbm: 20 },
      { port: 'Module \\d output', basis: 'assumed', required: true },
      ethernet,
      bonded,
    ],
    paths: range(4).map((i): PathFacts => ({ from: `Module ${i} input`, to: `Module ${i} output`, basis: 'assumed' })),
  },
  'rx-modem': {
    kind: 'modem',
    ports: [
      { port: 'Receiver [A-D] input', basis: 'stated', frequencyMHz: [950, 1950], levelDbm: [null, -10, null], dc: null },
      { port: 'Receiver [AB] input', basis: 'assumed', required: true },
      { port: '10/100 Ethernet', basis: 'assumed', required: true },
      bonded,
    ],
  },
  gpsdo: {
    kind: 'reference-source',
    ports: [
      { port: '(Optional )?10 MHz out( \\d)?', basis: 'assumed', frequencyMHz: REF, ref10MHz: 'supplies', levelDbm: [null, null, 13] },
      { port: 'Antenna input', basis: 'assumed', dc: { role: 'supplies', volts: 5 }, required: true },
    ],
  },
  'ref-switch': {
    kind: 'reference-switch',
    ports: [
      { port: '.*(Reference|Splitter input|10 MHz out|External reference).*', basis: 'assumed', frequencyMHz: REF },
      { port: '(Reference input (A|B)|Splitter input)', basis: 'assumed', ref10MHz: 'needs', required: true },
      { port: '(Reference output|10 MHz out \\d)', basis: 'assumed', ref10MHz: 'supplies' },
      ethernet,
    ],
    paths: [
      { from: 'Reference input A', to: 'Reference output', position: 'A', basis: 'assumed' },
      { from: 'Reference input B', to: 'Reference output', position: 'B', basis: 'assumed' },
      ...range(8).map((i): PathFacts => ({ from: 'Splitter input', to: `10 MHz out ${i}`, basis: 'assumed' })),
    ],
  },
  'gps-antenna': { kind: 'antenna', ports: [{ port: 'connection', basis: 'assumed', signalClass: 'RF', dc: { role: 'needs', volts: 5 } }] },
  acu: {
    ports: [
      { port: 'RF input \\(J11\\)', basis: 'stated', levelDbm: [-50, -5, null], required: true },
      { port: '((Azimuth|Elevation|Polarization) resolver \\(J1[678]\\)|Motor drive \\(J7\\)|Limit switches \\(J3\\))', basis: 'assumed', required: true },
      ethernet,
    ],
  },
  'redundancy-controller': {
    ports: [
      { port: 'External alarms \\(J8\\)', basis: 'assumed', required: true, multipleLinks: true },
      { port: 'Switch control \\(J3\\)', basis: 'assumed', dc: { role: 'supplies', volts: 28 }, required: true, multipleLinks: true },
      ethernet,
      bonded,
    ],
  },
  'spectrum-analyzer': {
    kind: 'spectrum-analyzer',
    ports: [
      { port: 'RF input', basis: 'stated', signalClass: 'IF', acceptsAlso: ['RF'], damageDbm: 30, dc: { role: 'forbidden' }, required: true },
      { port: 'External reference in', basis: 'assumed', frequencyMHz: REF },
    ],
  },
  'link-encryptor': { ports: [{ port: 'Plain side \\(DTE\\)', basis: 'assumed', required: true }, ethernet, bonded] },
  router: { ports: [{ port: 'GE 0/0/(1|0 \\(SFP\\))', basis: 'assumed', required: true }] },
  'router-lte': { ports: [{ port: 'GE 0/0/1', basis: 'assumed', required: true }] },
  'net-switch': { ports: [{ port: 'Stack port \\d', basis: 'assumed', required: true }] },
  monitor: { ports: [{ port: 'DisplayPort in', basis: 'assumed', required: true }] },
  // The port that its charger feeds
  laptop: { ports: [{ port: 'USB-C port 1', basis: 'assumed', acceptsAlso: ['power'] }] },
  keyboard: { ports: [{ port: 'Cable', basis: 'assumed', required: true }] },
  ats: { ports: [ethernet] },
  ups: { ports: [ethernet, bonded] },
  workstation: { ports: [ethernet] },
  'wall-display': { ports: [ethernet] },
  'utility-meter-us': { ports: [{ port: 'connection', basis: 'assumed', required: true }] },
  'utility-meter-eu': { ports: [{ port: 'connection', basis: 'assumed', required: true }] },
  generator: { ports: [{ port: 'connection', basis: 'assumed', required: true }] },
  fiber: { ports: [{ port: 'connection', basis: 'assumed', required: true }] },
  data: { ports: [{ port: 'connection', basis: 'assumed', multipleLinks: true }] },
  antenna: {},
  'lte-antenna': { ports: [{ port: 'connection', basis: 'assumed', multipleLinks: true }] },
  cell: {},
  /** The shells of the two rooms: the panel, the bar and the outlets that cables are plugged into */
  room: {
    ports: [
      { port: '(Electrical panel|Ground bar|Transfer switch)', basis: 'assumed', multipleLinks: true },
      { port: 'Overhead outlets', basis: 'assumed', connector: 'NEMA 5-20R', multipleLinks: true },
      { port: 'Desk power outlets', basis: 'assumed', connector: 'NEMA 5-15R', multipleLinks: true },
      { port: 'Overhead amplifier outlets', basis: 'assumed', multipleLinks: true },
    ],
  },
  'ops-room': { ports: [{ port: '.* outlets', basis: 'assumed', connector: 'NEMA 5-15R', multipleLinks: true }] },
};

/** How the station is set, by model. `outputLimitDbm` and `tripDbm` are the station's own rule for the amplifiers. */
export const SETTINGS: Readonly<Record<string, { values: Record<string, unknown>; basis: Record<string, Basis> }>> = {
  hpa: { values: { outputLimitDbm: 59, tripDbm: 59.5, levelControl: true }, basis: { outputLimitDbm: 'stated', tripDbm: 'stated' } },
  'rack-buc': { values: { loMHz: 7000, gainDb: 25 }, basis: { loMHz: 'assumed', gainDb: 'assumed' } },
  lnb: { values: { gainDb: 62 }, basis: { gainDb: 'assumed' } },
  /** A round span inside the range of the modem, not a carrier of any mission */
  'tx-modem': { values: { powerDbm: -15, frequencyMHz: [1100, 1150] }, basis: { powerDbm: 'assumed', frequencyMHz: 'assumed' } },
  'wg-switch': { values: { position: 'A-on-air' }, basis: {} },
};

/** Primary and backup: role, primary, backup */
export const REDUNDANCY: readonly (readonly [string, string, string])[] = [
  ['amplifier', 'hpa.A', 'hpa.B'],
  ['upconverter', 'rack-buc.A', 'rack-buc.B'],
  ['transmit-modem', 'tx-modem.1', 'tx-modem.2'],
  ['receive-modem', 'rx-modem.A', 'rx-modem.B'],
  ['lnb', 'lnb.A', 'lnb.B'],
  ['reference', 'gpsdo.A', 'gpsdo.B'],
  ['encryptor', 'link-encryptor.A', 'link-encryptor.B'],
  ['network-switch', 'net-switch.A', 'net-switch.B'],
  ['ups', 'ups.A', 'ups.B'],
];

export const ROLES: Readonly<Record<string, string>> = { 'tx-modem.1': 'primary', 'tx-modem.2': 'backup', 'tx-modem.3': 'spare', 'tx-modem.4': 'spare' };
export const MUST_WORK_WITH_AMPLIFIER_OFF = new Set(['loop-translator']);
export const REQUIRED_PORTS: Readonly<Record<string, readonly string[]>> = {
  'tx-modem.1': ['HSSI data and clock (slot 2, J1)'],
  'tx-modem.2': ['HSSI data and clock (slot 2, J1)'],
  /** The instrument does not need it; this station connects the station reference */
  'spectrum-analyzer': ['External reference in'],
};

/**
 * Pairs that must stay joined although their ports take other cables too, so that losing one cable of several is found.
 * A requirement of the station, not a copy of its wiring: from, to, why.
 */
export const REQUIRED_LINKS: readonly (readonly [string, string, string])[] = [
  ['dummy-load:Over-temperature contact', 'hpa.A:Discrete control (J1)', 'Amplifier A must switch off when the high-power load is too hot.'],
  ['dummy-load:Over-temperature contact', 'hpa.B:Discrete control (J1)', 'Amplifier B must switch off when the high-power load is too hot.'],
  ['hpa.A:Discrete control (J1)', 'redundancy-controller:External alarms (J8)', 'The switchover controller must see the alarm of amplifier A.'],
  ['hpa.B:Discrete control (J1)', 'redundancy-controller:External alarms (J8)', 'The switchover controller must see the alarm of amplifier B.'],
  ['rack-bond-bar.1:Conductor lug', 'room:Ground bar', 'The bonding bar of rack 1 is bonded to the room ground bar.'],
  ['rack-bond-bar.2:Conductor lug', 'room:Ground bar', 'The bonding bar of rack 2 is bonded to the room ground bar.'],
  ['room:Transfer switch', 'room:Electrical panel', 'The electrical panel is fed by the transfer switch.'],
  ['room:Electrical panel', 'room:Overhead outlets', 'The overhead outlets are fed by the electrical panel.'],
  ['room:Electrical panel', 'room:Desk power outlets', 'The desk power outlets are fed by the electrical panel.'],
  ['room:Electrical panel', 'ops-room:Position 1 outlets', 'The outlets of operator position 1 are fed by the electrical panel.'],
  ['room:Electrical panel', 'ops-room:Position 2 outlets', 'The outlets of operator position 2 are fed by the electrical panel.'],
  ['room:Electrical panel', 'ops-room:Display outlets', 'The display outlets are fed by the electrical panel.'],
  ['room:Electrical panel', 'room:Overhead amplifier outlets', 'The amplifier outlets are fed by the electrical panel.'],
];

const SPARE = 'spare, not used';
const MANAGEMENT = 'management or service port, not used';
const MONITOR = 'monitor or test output, not used';
const PERIPHERAL = 'spare computer or display port';

/** Ports left open on purpose: model, port pattern, reason, and the units when not all. Everything else open is reported. */
export const OPEN_ON_PURPOSE: readonly (readonly [string, string, string, (readonly string[])?])[] = [
  ['gps-antenna', 'Antenna output', 'the cable in the layout goes to the antenna and names no connector of it'],
  ['lte-antenna', 'Antenna connector', 'the cable in the layout goes to the antenna and names no connector of it'],
  ['rack-bond-bar', 'Stud U\\d+', 'spare tapped hole of the rack bonding bar'],
  ['acu', '.*\\((J1|J2|J4|J8|J9|J10|J13|J15)\\)', 'optional accessory connector of the antenna controller'],
  ['ats', 'Outlet \\d+', SPARE],
  ['ats', '(Serial|USB) port', MANAGEMENT],
  ['desk-phone', '(Computer port.*|Auxiliary port|Headset port)', SPARE],
  ['gpsdo', '((Optional )?1 PPS out.*|(Optional )?10 MHz out( \\d)?)', SPARE],
  ['gpsdo', 'USB', MANAGEMENT],
  ['hpa', '.*\\(J4\\)', MANAGEMENT],
  ['hpa', '.*\\(J11\\)', MONITOR],
  ['hpa', 'Switch control \\(J6\\)', 'the redundancy controller drives the waveguide switch'],
  ['if-hybrid', 'Combiner monitor', MONITOR],
  ['laptop', '.*', PERIPHERAL],
  ['monitor', '.*', PERIPHERAL],
  ['wall-display', '.*', PERIPHERAL],
  ['workstation', '.*', PERIPHERAL],
  ['link-encryptor', 'Serial port \\(RS-232\\)', MANAGEMENT],
  ['net-switch', '(Port \\d+|Uplink \\d)', SPARE],
  ['net-switch', '(USB (console|storage)|Console port|Management port)', MANAGEMENT],
  ['pdu', 'Outlet \\d+', SPARE],
  ['phone', 'Headset jack', SPARE],
  ['redundancy-controller', '(Local serial port \\(J5\\)|Service port \\(J6\\))', MANAGEMENT],
  ['ref-switch', 'External reference in', 'spare third reference input'],
  ['router', '(GE|Ethernet) .*', SPARE],
  ['router', '(USB .*|Auxiliary port|Console port|Management port.*)', MANAGEMENT],
  ['router-lte', '(GE|Ethernet) .*', SPARE],
  ['router-lte', '(USB .*|Auxiliary port|Console port|Management port.*)', MANAGEMENT],
  ['rx-modem', 'Receiver [CD] input', 'spare demodulator input'],
  ['rx-modem', '(Remote control|Console)', MANAGEMENT],
  ['spectrum-analyzer', '(?!RF input|External reference in).*', 'bench instrument connector, not used here'],
  ['tx-modem', 'IF monitor \\(J13\\)', MONITOR],
  ['tx-modem', '(Remote port|Terminal port).*', MANAGEMENT],
  ['tx-modem', 'ASI in.*', 'traffic uses the serial data card'],
  ['tx-modem', 'HSSI.*', 'spare modem channel', ['tx-modem.3', 'tx-modem.4']],
  ['ups', '(Card console|Serial port|USB port)', MANAGEMENT],
  ['ups', '(Outlet 2 \\(20 A\\)|Switched outlet \\d)', SPARE],
];

/** 50 ohm coax: MHz, dB per 100 ft, typical. Assumed to be this type for every coaxial cable of the station. */
const COAX_TABLE: Range[] = [
  [100, 4],
  [400, 8.19],
  [1000, 13.41],
  [3000, 24.81],
  [5000, 33.49],
  [11000, 54.1],
];

export const coaxDbPerM = (mhz: number): number => {
  if (mhz <= 100) {
    return (4 * Math.sqrt(mhz / 100)) / 30.48;
  }
  const i = COAX_TABLE.findIndex(([f]) => f >= mhz);
  const [[f1, a1], [f2, a2]] = [COAX_TABLE[i - 1], COAX_TABLE[i]];

  return Math.exp(Math.log(a1) + (Math.log(a2 / a1) * Math.log(mhz / f1)) / Math.log(f2 / f1)) / 30.48;
};

/** WR-137 rigid guide: published table, 0.181 dB/m at 5850 MHz and 0.170 at 6425 */
export const WAVEGUIDE_DB_PER_M = 0.17;
