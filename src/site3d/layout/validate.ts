import { canConnect } from './connect';
import { outsidePort } from './outside-ports';
import { isMild, type Problem, type ProblemCode } from './problems';
import { outsideWalls, shapeTrouble } from './room-shape';
import { routeTrouble } from './routes';
import type { CableKind, CableRoute, PartsCatalog, SiteLayout } from './site-layout';
import { checkEnd, heightOf, partTransform, portType } from './transform';

type Rule = (value: unknown, where: string, found: Problem[]) => void;
type Rules = Readonly<Record<string, Rule>>;

const must =
  (needs: string, isGood: (value: unknown) => boolean): Rule =>
  (value, where, found) => {
    if (!isGood(value)) found.push({ code: 'bad-shape', subject: where, where: needs });
  };
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): boolean => Number.isFinite(v);

const text = must('text', (v) => typeof v === 'string' && v !== '');
const key = must('a name without a colon or @', (v) => typeof v === 'string' && /^[^:@]+$/u.test(v));
const number = must('a number', isNumber);
const whole = must('a whole number', Number.isInteger);
const flag = must('true or false', (v) => typeof v === 'boolean');
const vector = must('three numbers', (v) => Array.isArray(v) && v.length === 3 && v.every(isNumber));
const list =
  (rule: Rule): Rule =>
  (value, where, found) => {
    if (Array.isArray(value)) for (const [i, v] of value.entries()) rule(v, `${where}[${i}]`, found);
    else found.push({ code: 'bad-shape', subject: where, where: 'a list' });
  };
const record =
  (needed: Rules, optional: Rules = {}): Rule =>
  (value, where, found) => {
    if (!isRecord(value)) {
      found.push({ code: 'bad-shape', subject: where, where: 'an object' });

      return;
    }
    const inside = (name: string): string => (where ? `${where}.${name}` : name);
    for (const [name, rule] of Object.entries(needed)) rule(value[name], inside(name), found);
    for (const [name, rule] of Object.entries(optional)) if (value[name] !== undefined) rule(value[name], inside(name), found);
  };
const table =
  (rule: Rule): Rule =>
  (value, where, found) => {
    if (isRecord(value)) for (const [name, v] of Object.entries(value)) rule(v, `${where}.${name}`, found);
    else found.push({ code: 'bad-shape', subject: where, where: 'an object' });
  };

const KINDS: Record<CableKind, true> = {
  data: true,
  tx: true,
  power: true,
  waveguide: true,
  rx: true,
  ref: true,
  control: true,
  lan: true,
  stack: true,
  fiber: true,
  rf: true,
  dc: true,
  ground: true,
  video: true,
  usb: true,
  audio: true,
  probe: true,
};

const ROUTES: Record<CableRoute['type'], true> = { tray: true, ladder: true, lacing: true, pass: true, duct: true, floor: true };
const cableKind = must('a kind of cable', (v) => typeof v === 'string' && Object.hasOwn(KINDS, v));

const pair = must('two numbers', (v) => Array.isArray(v) && v.length === 2 && v.every(isNumber));
const box: Rules = { west: number, east: number, north: number, south: number, height: number };
const shell: Rules = {
  equipment: record(box),
  ops: record({ ...box, entryZ: number }),
  window: record({ left: number, right: number, sill: number, head: number, glassZ: number }),
  door: record({ x: number, z: number, width: number }),
  ceilingX: list(number),
  opsLamps: list(pair),
};
const shapeRule = record({
  ...shell,
  modeled: record(shell),
  rackLightX: list(number),
  roundRacks: list(vector),
  reflections: record({ equipment: vector, operations: vector }, { behind: vector }),
  rackX: number,
  screens: must('two corners', (v) => Array.isArray(v) && v.length === 2 && v.every((at) => Array.isArray(at) && at.length === 3 && at.every(isNumber))),
  hangs: table(vector),
  written: table(vector),
});

const layoutRule = record(
  {
    version: must('1', (v) => v === 1),
    station: text,
    rooms: list(record({ id: text, shell: key, at: vector, turn: number })),
    racks: list(
      record(
        {
          id: key,
          room: text,
          at: vector,
          turn: number,
          label: text,
          height: whole,
          closed: flag,
          units: list(record({ part: key, model: text, u: whole }, { color: text })),
        },
        { width: number }
      )
    ),
    items: list(record({ part: key, model: text, room: text, at: vector, rot: vector }, { on: text, prop: flag, baked: flag, mirrored: flag, spare: text })),
    cables: list(record({ id: text, from: text, to: text, kind: cableKind, carries: text }, { via: list(vector), joined: flag })),
    routes: list(
      record(
        {
          id: text,
          room: text,
          type: must('a type of route', (v) => typeof v === 'string' && Object.hasOwn(ROUTES, v)),
          path: list(vector),
          width: number,
          depth: number,
          kinds: list(cableKind),
        },
        { on: text, joins: list(text) }
      )
    ),
    outside: table(record({ name: text, where: text }, { model: text })),
    spots: list(record({ id: text, room: text, name: text, eye: vector, look: vector }, { part: text })),
  },
  { shape: shapeRule }
);

const repeated = (names: readonly string[]): string[] => [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];

/** Cables that no connector takes, and connectors with more cables than they hold. An end that is not known is no problem. */
export function cableTrouble(layout: SiteLayout, catalog: PartsCatalog): Problem[] {
  const found: Problem[] = [];
  const at = new Map<string, string[]>();
  for (const { id, from, to, kind } of layout.cables) {
    for (const end of [from, to]) {
      const outside = outsidePort(layout, end);
      if (outside && 'cable' in outside && outside.cable !== kind) {
        found.push({ code: 'does-not-connect', subject: id, where: `${from} > ${to}`, why: `${end} takes a ${outside.cable} cable, not a ${kind} one` });
      }
    }
    const [a, b] = [portType(layout, catalog, from), portType(layout, catalog, to)];
    if (a && b) {
      const joined = canConnect(a, b);
      if (joined.ok === false) found.push({ code: 'does-not-connect', subject: id, where: `${from} > ${to}`, why: joined.reason });
    }
    for (const [ref, port, other] of [
      [from, a, b],
      [to, b, a],
    ] as const) {
      // The feed of an outlet box does not use up an outlet
      if (port && (other?.connector !== 'panel' || port.connector === 'panel')) at.set(ref, [...(at.get(ref) ?? []), id]);
    }
  }
  for (const [ref, cables] of at) if (cables.length > (portType(layout, catalog, ref)?.capacity ?? 1)) found.push({ code: 'port-full', subject: ref, parts: cables });

  return found;
}

/** Everything wrong with a layout of the right shape. Cable trouble does not keep it from being built. */
export function validate(layout: SiteLayout, catalog: PartsCatalog): Problem[] {
  const found: Problem[] = [];
  const say = (code: ProblemCode, subject: string, more: Omit<Problem, 'code' | 'subject'> = {}): void => {
    found.push({ code, subject, ...more });
  };
  const rooms = new Set(layout.rooms.map((r) => r.id));
  const inRoom = (room: string, where: string): void => {
    if (!rooms.has(room)) say('unknown-room', room, { where });
  };
  const known = (model: string, where: string): boolean => {
    const isKnown = Object.hasOwn(catalog, model);
    if (!isKnown) say('unknown-model', model, { where });

    return isKnown;
  };

  for (const kind of ['rooms', 'cables', 'routes', 'spots'] as const) for (const id of repeated(layout[kind].map((x) => x.id))) say('duplicate-id', id, { where: kind });
  // Racks and shells share the names of parts: things stand on a rack, and cables end at a shell
  const names = [...layout.rooms.map((r) => r.shell), ...layout.racks.flatMap((r) => [r.id, ...r.units.map((u) => u.part)]), ...layout.items.map((i) => i.part)];
  for (const name of repeated(names)) say('duplicate-part', name);

  for (const room of layout.rooms) known(room.shell, room.id);
  for (const rack of layout.racks) {
    inRoom(rack.room, rack.id);
    const taken: (string | undefined)[] = [];
    for (const { part, model, u } of rack.units) {
      if (!known(model, part)) continue;
      const height = heightOf(catalog, model);
      if (height === undefined) {
        say('not-a-rack-unit', model, { where: part });
        continue;
      }
      if (u < 0 || u + height > rack.height) say('outside-rack', part, { where: rack.id });
      const others = new Set<string>();
      for (let i = u; i < u + height; i++) {
        const other = taken[i];
        if (other === undefined) taken[i] = part;
        else others.add(other);
      }
      if (others.size > 0) say('overlap', part, { where: rack.id, parts: [...others] });
    }
  }
  for (const { part, model, room, on } of layout.items) {
    known(model, part);
    inRoom(room, part);
    if (on === undefined) continue;
    const place = partTransform(layout, catalog, part);
    if (place.ok === false) found.push({ ...place.reason, where: place.reason.where ?? part });
    else if (place.room !== room) say('wrong-room', part, { where: on });
  }
  for (const { id, from, to } of layout.cables) {
    for (const end of [from, to]) {
      const refusal = checkEnd(layout, catalog, end);
      if (refusal) found.push({ ...refusal.reason, where: id });
    }
  }
  for (const route of layout.routes) found.push(...routeTrouble(layout, catalog, route));
  for (const [id, { model }] of Object.entries(layout.outside)) if (model !== undefined) known(model, `@${id}`);
  for (const { id, room, part } of layout.spots) {
    inRoom(room, id);
    if (part !== undefined && !names.includes(part)) say('unknown-part', part, { where: id });
  }

  if (layout.shape) found.push(...shapeTrouble(layout.shape), ...outsideWalls(layout, catalog));

  return [...found, ...cableTrouble(layout, catalog)];
}

export type Parsed =
  /** `warnings` are troubles with cables */
  { readonly ok: true; readonly layout: SiteLayout; readonly warnings: readonly Problem[] } | { readonly ok: false; readonly problems: readonly Problem[] };

/** Takes what was read from a file or a server. Nothing after this has to check a layout again. */
export function parseLayout(value: unknown, catalog: PartsCatalog): Parsed {
  const problems: Problem[] = [];
  layoutRule(value, '', problems);
  if (problems.length === 0) problems.push(...validate(value as SiteLayout, catalog));

  const warnings = problems.filter(isMild);

  return warnings.length === problems.length ? { ok: true, layout: value as SiteLayout, warnings } : { ok: false, problems };
}
