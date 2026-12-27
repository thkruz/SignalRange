/**
 * @file export-station-plan - The station of a layout, written as a `klgs-station-plan/1` for the KLGS connection check
 * @description Units, ports and links come from the layout and the parts catalog, lengths from the cable router, and the
 * electrical facts from `model-facts`. It adds no rule about what may be joined to what: that is the check's business.
 * For the level editor and the tests; nothing a player loads imports it.
 */

import { placementOf } from '../../cables/placement';
import { type CableChoices, routeCables } from '../../cables/route-cables';
import catalogFile from '../../catalog/parts-catalog.json';
import type { CableLink, ConnectorId, PartsCatalog, PortType, SignalId, SiteLayout } from '../../layout/site-layout';
import vt01Choices from '../../layout/vt-01-cables.json';
import {
  coaxDbPerM,
  MODELS,
  type ModelFacts,
  MUST_WORK_WITH_AMPLIFIER_OFF,
  OPEN_ON_PURPOSE,
  type PortFacts,
  REDUNDANCY,
  REQUIRED_LINKS,
  REQUIRED_PORTS,
  ROLES,
  SETTINGS,
  type SignalClass,
  WAVEGUIDE_DB_PER_M,
} from './model-facts';

const catalog = catalogFile as unknown as PartsCatalog;

/** Meters of each cable of the layout, by its id */
export type CableLengths = ReadonlyMap<string, number>;

export function lengthsOf(layout: SiteLayout, choices: CableChoices): CableLengths {
  const fittings = layout.fittings ?? { outlets: {}, wallSockets: {}, exits: [] };

  return new Map(routeCables({ layout, placement: placementOf(layout, catalog), fittings, choices }).cables.map((c) => [c.id, c.lengthM]));
}

/** What the check needs to know about one station besides its layout */
export interface StationFacts {
  readonly choices: CableChoices;
  readonly models: Readonly<Record<string, ModelFacts>>;
  /** Connectors of units that have no model yet, so that one without its cable is still seen */
  readonly planned?: Readonly<Record<string, Readonly<Record<string, CableLink['kind']>>>>;
  readonly settings: typeof SETTINGS;
  readonly redundancy: typeof REDUNDANCY;
  readonly roles: typeof ROLES;
  readonly requiredPorts: typeof REQUIRED_PORTS;
  readonly requiredLinks: typeof REQUIRED_LINKS;
  readonly openOnPurpose: typeof OPEN_ON_PURPOSE;
  readonly worksWithAmplifierOff: ReadonlySet<string>;
  /** Highest frequencies on the coax, MHz */
  readonly topMhz: { readonly txRf: number; readonly rxRf: number; readonly txIf: number; readonly rxIf: number };
  /** Length and loss of a cable that leaves the room; the layout does not hold them */
  readonly outsideRun?: (cable: CableLink) => { readonly lengthM: number; readonly lossDb?: number } | undefined;
}

export const VT01: StationFacts = {
  choices: vt01Choices as CableChoices,
  models: MODELS,
  settings: SETTINGS,
  redundancy: REDUNDANCY,
  roles: ROLES,
  requiredPorts: REQUIRED_PORTS,
  requiredLinks: REQUIRED_LINKS,
  openOnPurpose: OPEN_ON_PURPOSE,
  worksWithAmplifierOff: MUST_WORK_WITH_AMPLIFIER_OFF,
  topMhz: { txRf: 6425, rxRf: 4200, txIf: 1750, rxIf: 1625 },
};

const CONNECTORS: Partial<Record<ConnectorId, string>> = {
  rj45: 'RJ-45',
  rj11: 'RJ-11',
  dsub9: 'D-sub-9',
  dsub15: 'D-sub-15',
  dsub25: 'D-sub-25',
  dsub37: 'D-sub-37',
  dsub50: 'D-sub-50',
  hssi: 'HSSI connector',
  sma: 'SMA',
  bnc: 'BNC',
  n: 'N',
  f: 'F',
  cpr137: 'CPR-137',
  cpr229: 'CPR-229',
  wr75: 'WR-75',
  'round-flange': 'round-waveguide-flange',
  'iec-c14': 'IEC C14',
  'iec-c13': 'IEC C13',
  'iec-c19': 'IEC C19',
  'iec-c20': 'IEC C20',
  'nema-5-15r': 'NEMA 5-15R',
  'nema-5-20r': 'NEMA 5-20R',
  'bs-1363': 'BS 1363',
  'nema-5-15p': 'NEMA 5-15P',
  'nema-5-20p': 'NEMA 5-20P',
  'usb-a': 'USB type A',
  'usb-b': 'USB type B',
  'usb-c': 'USB type C',
  'usb-mini': 'USB type mini-B',
  displayport: 'DisplayPort',
  hdmi: 'HDMI',
  sfp: 'SFP cage',
};

const SIGNALS: Partial<Record<SignalId, SignalClass>> = {
  ethernet: 'network',
  stack: 'network',
  optical: 'fiber',
  cellular: 'RF',
  rs232: 'serial',
  rs422: 'serial',
  rs485: 'serial',
  hssi: 'serial',
  asi: 'serial',
  gpib: 'serial',
  'digital-iq': 'serial',
  phone: 'serial',
  usb: 'usb',
  'mains-120': 'power',
  'mains-230': 'power',
  'mains-208': 'power',
  dc: 'power',
  ground: 'ground',
  'if-l-band': 'IF',
  'rf-c-band': 'RF',
  'rf-ku-band': 'RF',
  gps: 'RF',
  'ref-10mhz': '10MHz',
  video: 'video',
};

/** The plug of the cord that goes on an IEC connector is its partner */
const IEC_PLUG: Readonly<Record<string, string>> = { 'IEC C14': 'IEC C13', 'IEC C13': 'IEC C14', 'IEC C20': 'IEC C19', 'IEC C19': 'IEC C20' };

const GENDERS = { socket: 'female', plug: 'male', none: null } as const;

const full = (pattern: string, text: string): boolean => new RegExp(`^(?:${pattern})$`, 'u').test(text);
const isGuide = (c: ConnectorId | undefined): boolean => c === 'cpr137' || c === 'cpr229' || c === 'wr75' || c === 'round-flange';

/** `part:label`, `@outside:label`, `room:label`; a part without a label is wireless */
export function endOf(ref: string): { unit: string; port: string } {
  const [unit, ...label] = ref.replace(/^@/u, '').split(':');

  return { unit, port: label.join(':') || 'connection' };
}

function modelsOfUnits(layout: SiteLayout): Map<string, string> {
  const out = new Map<string, string>();
  for (const rack of layout.racks) {
    for (const u of rack.units) {
      out.set(u.part, u.model);
    }
  }
  // A spare on the bench is stock, not part of the station
  for (const i of layout.items) {
    if (!i.prop && !i.spare) {
      out.set(i.part, i.model);
    }
  }
  for (const [name, end] of Object.entries(layout.outside)) {
    out.set(name, end.model ?? name.replace(/\..*$/u, '').replace(/^gps$/u, 'gps-antenna'));
  }
  // Unless a cable goes to it: then it is checked as what it is
  const spares = new Map(layout.items.filter((i) => i.spare).map((i) => [i.part, i.model]));
  for (const cable of layout.cables) {
    for (const ref of [cable.from, cable.to]) {
      const { unit } = endOf(ref);
      if (!out.has(unit)) {
        out.set(unit, spares.get(unit) ?? unit);
      }
    }
  }
  // Parts without a connector are not units of the check
  const linked = new Set(layout.cables.flatMap((c) => [endOf(c.from).unit, endOf(c.to).unit]));
  for (const [unit, model] of out) {
    if (!linked.has(unit) && !catalog[model]?.ports.length) {
      out.delete(unit);
    }
  }

  return out;
}

interface Port {
  id: string;
  connector: string | null;
  gender: 'male' | 'female' | null;
  signalClass: SignalClass | null;
  acceptsAlso: SignalClass[];
  direction: 'in' | 'out' | 'bidirectional';
  impedanceOhm: number | null;
  required: boolean;
  multipleLinks: boolean;
  powerRating?: { watts: number | null; kind: string; basis: string };
  [fact: string]: unknown;
}

function fromCatalog(p: PortType): Port {
  const classes = isGuide(p.connector) ? (['waveguide'] as SignalClass[]) : p.signals.map((s) => SIGNALS[s] ?? 'control');

  return {
    id: p.label,
    connector: CONNECTORS[p.connector] ?? p.connector,
    gender: GENDERS[p.gender],
    signalClass: classes[0] ?? null,
    acceptsAlso: [...new Set(classes.slice(1))],
    direction: p.direction === 'in' || p.direction === 'out' ? p.direction : 'bidirectional',
    impedanceOhm: p.ohms ?? null,
    required: false,
    multipleLinks: (p.capacity ?? 1) > 1,
  };
}

function apply(port: Port, f: PortFacts): void {
  for (const k of ['signalClass', 'acceptsAlso', 'direction', 'connector', 'gender', 'impedanceOhm', 'frequencyMHz', 'ref10MHz', 'required', 'multipleLinks'] as const) {
    if (f[k] !== undefined) {
      port[k] = f[k] as never;
    }
  }
  if (f.levelDbm) {
    port.levelDbm = { min: f.levelDbm[0], max: f.levelDbm[1], nominal: f.levelDbm[2], basis: f.basis };
  }
  if (f.damageDbm !== undefined) {
    Object.assign(port, { damageDbm: f.damageDbm, damageBasis: f.basis });
  }
  if (f.dc !== undefined) {
    port.dc = f.dc;
  }
  if (f.ratingW !== undefined) {
    port.powerRating = f.ratingW === null ? { watts: null, kind: 'not-stated', basis: 'not-stated' } : { watts: f.ratingW, kind: f.ratingKind ?? 'cw', basis: f.basis };
  }
}

/** The connectors of a model: those of the catalog, and those the layout plugs into a shell or an outside end */
function portsOf(model: string, plugged: Map<string, CableLink['kind']>, facts: StationFacts): Port[] {
  const ports = (catalog[model]?.ports ?? []).map(fromCatalog);
  for (const [label, kind] of plugged) {
    if (ports.some((p) => p.id === label)) {
      continue;
    }
    // A shell or an outside end has no model to read: it takes what its cable carries
    const signalClass =
      (
        {
          power: 'power',
          ground: 'ground',
          lan: 'network',
          fiber: 'fiber',
          waveguide: 'waveguide',
          data: 'serial',
          ref: '10MHz',
          control: 'control',
          rf: 'RF',
          tx: 'IF',
          rx: 'IF',
        } as Partial<Record<CableLink['kind'], SignalClass>>
      )[kind] ?? null;
    ports.push({
      id: label,
      connector: null,
      gender: null,
      signalClass,
      acceptsAlso: [],
      direction: 'bidirectional',
      impedanceOhm: null,
      required: false,
      multipleLinks: label === 'connection',
    });
  }
  for (const port of ports) {
    for (const f of facts.models[model]?.ports ?? []) {
      if (full(f.port, port.id)) {
        apply(port, f);
      }
    }
    if (port.signalClass === 'power' && port.direction === 'in') {
      port.required = true;
    }
  }

  return ports;
}

function linkClass(kind: CableLink['kind'], ends: (Port | undefined)[]): SignalClass | null {
  const has = (c: SignalClass): boolean => ends.some((p) => p?.signalClass === c);
  switch (kind) {
    case 'tx':
    case 'rx':
    case 'rf':
      return has('RF') ? 'RF' : 'IF';
    case 'ref':
      return has('RF') ? 'RF' : '10MHz';
    case 'data':
      return 'serial';
    case 'control':
      return ends.every((p) => p?.signalClass === 'serial') ? 'serial' : 'control';
    case 'lan':
    case 'stack':
      return 'network';
    case 'dc':
      return 'power';
    case 'power':
    case 'ground':
    case 'fiber':
    case 'waveguide':
    case 'video':
    case 'usb':
      return kind;
    default:
      return 'control';
  }
}

/** Highest frequency a cable carries, MHz; undefined for a cable whose loss is not a matter of the check */
function topMhz(kind: CableLink['kind'], cls: SignalClass | null, from: string, top: StationFacts['topMhz']): number | undefined {
  if (kind === 'ref') {
    return cls === 'RF' ? 1575 : 10;
  }
  if (from.startsWith('@pad-match') || (kind !== 'tx' && kind !== 'rx' && kind !== 'rf')) {
    return undefined;
  }
  if (from.startsWith('analyzer-selector:Common')) {
    return top.txRf;
  }
  if (cls === 'RF') {
    return kind === 'rx' ? top.rxRf : top.txRf;
  }

  return kind === 'rx' ? top.rxIf : top.txIf;
}

export interface Plan {
  format: 'klgs-station-plan/1';
  station: string;
  units: { id: string; model: string; settings: Record<string, unknown> }[];
  models: Record<string, { ports: { powerRating?: { watts: number | null } }[] }>;
  [part: string]: unknown;
}

/** @param lengths Those of cables that are laid already; without them this lays the cables, which takes most of its time */
export function exportStationPlan(layout: SiteLayout, station: StationFacts = VT01, lengths: CableLengths = lengthsOf(layout, station.choices)): Plan {
  const units = modelsOfUnits(layout);

  const plugged = new Map<string, Map<string, CableLink['kind']>>([...units.values()].map((m) => [m, new Map(Object.entries(station.planned?.[m] ?? {}))]));
  for (const cable of layout.cables) {
    for (const ref of [cable.from, cable.to]) {
      const { unit, port } = endOf(ref);
      plugged.get(units.get(unit) as string)?.set(port, cable.kind);
    }
  }
  const models = Object.fromEntries(
    [...new Set(units.values())].sort().map((model) => {
      const facts = station.models[model] ?? {};
      const paths = (facts.paths ?? []).map((p) => {
        const gain = typeof p.gainDb === 'number' ? [p.gainDb, p.gainDb] : p.gainDb;
        const stated = Object.fromEntries(
          (['ratedOutputDbm', 'p1dbDbm', 'saturationDbm'] as const).filter((k) => p[k] !== undefined).map((k) => [k, p.outputBasis?.[k] ?? p.basis])
        );

        return {
          from: p.from,
          to: p.to,
          gainDb: gain ? { min: gain[0], max: gain[1] } : null,
          position: p.position ?? null,
          carries: p.carries ?? null,
          dc: p.dc ?? null,
          ratedOutputDbm: p.ratedOutputDbm ?? null,
          p1dbDbm: p.p1dbDbm ?? null,
          saturationDbm: p.saturationDbm ?? null,
          basis: { ...(gain ? { gainDb: p.basis } : {}), ...stated },
        };
      });

      return [
        model,
        {
          kind: facts.kind ?? null,
          ports: portsOf(model, plugged.get(model) ?? new Map(), station),
          paths,
          loMHz: facts.loMHz ?? null,
          loOptionsMHz: facts.loOptionsMHz ?? null,
          inverting: facts.inverting ?? null,
          offsetMHz: facts.offsetMHz ?? null,
        },
      ];
    })
  );
  const portAt = (ref: string): Port | undefined => {
    const { unit, port } = endOf(ref);

    return models[units.get(unit) as string]?.ports.find((p) => p.id === port);
  };

  const links = layout.cables.map((cable) => {
    const ends = [portAt(cable.from), portAt(cable.to)];
    const cls = linkClass(cable.kind, ends);
    const outside = cable.from.startsWith('@') || cable.to.startsWith('@');
    const base = { id: cable.id, from: endOf(cable.from), to: endOf(cable.to), signalClass: cls, bidirectional: false };
    const plug = (p: Port | undefined): string | null => IEC_PLUG[p?.connector ?? ''] ?? p?.connector ?? null;
    const connectors = { from: plug(ends[0]), to: plug(ends[1]) };
    // A peripheral's own lead has no second cable between it and the socket
    if (cable.joined || ends.some((p) => p?.id === 'Cable')) {
      return { ...base, cable: 'direct', lengthM: 0, lossDb: 0, lossBasis: 'assumed', connectors };
    }
    // Cables are made up to their ports, so a plug on the equipment meets a socket on the cable
    const genders = { from: ends[0]?.gender === 'male' ? 'female' : null, to: ends[1]?.gender === 'male' ? 'female' : null };
    // How far a cable goes on outside the room is not in the layout
    const drawn = lengths.get(cable.id);
    const run = outside ? station.outsideRun?.(cable) : undefined;
    const lengthM = run?.lengthM ?? (outside || drawn === undefined ? null : Math.round(drawn * 100) / 100);
    const mhz = topMhz(cable.kind, cls, cable.from, station.topMhz);
    let lossDb: number | null = null;
    if (run) {
      lossDb = run.lossDb ?? null;
    } else if (cable.kind === 'waveguide') {
      lossDb = Math.round(WAVEGUIDE_DB_PER_M * (lengthM ?? 0) * 100) / 100;
    } else if (mhz !== undefined && lengthM !== null) {
      lossDb = Math.round(coaxDbPerM(mhz) * lengthM * 100) / 100;
    }

    return {
      ...base,
      cable: cable.kind,
      ...(lengthM === null ? {} : { lengthM }),
      ...(lossDb === null ? {} : { lossDb }),
      lossBasis: lossDb === null ? 'not-stated' : 'assumed',
      connectors,
      genders,
    };
  });

  const linked = new Set(links.flatMap((l) => [`${l.from.unit}:${l.from.port}`, `${l.to.unit}:${l.to.port}`]));
  const unitList = [...units]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, model]) => ({
      id,
      model,
      settings: { ...station.settings[model]?.values, ...(station.roles[id] ? { role: station.roles[id] } : {}) },
      settingsBasis: station.settings[model]?.basis ?? {},
      requiredPorts: station.requiredPorts[id] ?? [],
      mustWorkWithAmplifierOff: station.worksWithAmplifierOff.has(id),
    }));
  const nothingGoesIn = (model: string, port: string): boolean => catalog[model]?.ports.some((p) => p.label === port && p.signals.length === 0) ?? false;
  const open = unitList.flatMap((u) =>
    models[u.model].ports
      // Listed also when a cable goes there, so that the check can report it
      .filter((p) => nothingGoesIn(u.model, p.id) || !linked.has(`${u.id}:${p.id}`))
      .map((p) => ({
        unit: u.id,
        port: p.id,
        declared: nothingGoesIn(u.model, p.id) || station.openOnPurpose.some(([m, pattern, , only]) => m === u.model && (!only || only.includes(u.id)) && full(pattern, p.id)),
      }))
  );
  const end = (ref: string): { unit: string; port: string } => endOf(ref);

  return {
    format: 'klgs-station-plan/1',
    station: layout.station,
    models,
    units: unitList,
    links,
    open,
    feeds: [],
    redundancy: station.redundancy.map(([role, primary, backup]) => ({ role, primary, backup })),
    requiredLinks: station.requiredLinks.map(([from, to, reason]) => ({ from: end(from), to: end(to), reason })),
  };
}
