/**
 * @file station-build - Free bench wiring: add parts, lay cables, re-cut coax
 * @description Only available when the station config carries a `build` block; without one every
 * action here is refused and the station is exactly its authored wiring. Every function validates
 * first and returns a refusal without touching state. Added devices live in `state.built` so they
 * survive snapshot/restore (ports are regenerated through `portsFor`) and vanish on a rebuild from
 * the config. RF loss maths is not here: a longer or different coax changes the feed through
 * `resolveRfPath`, which is the only place the receive chain is derived.
 */

import type { BenchBuildConfig, HamDeviceConfig } from '../ham-station-config';
import type { PortDef } from '../ham-types';
import { type AdapterSides, planAdapter } from '../rf/adapter-plan';
import { COAX_TYPES, type CoaxTypeId, ftFromM } from '../rf/feedline';
import { canonicalConnectionId, orderedEnds } from './connection-id';
import { type ActionResult, type BuiltDevice, done, refuse, type StationCore } from './station-core';
import { connectionAt, createDeviceRuntime, portsFor } from './station-devices';
import type { PortRef } from './station-physical';

export const NOT_ALLOWED_TEXT = 'This bench has fixed wiring. Nothing can be added or changed.';
const KEYED_TEXT = 'Release the PTT before changing the RF wiring.';
/** Cable ends: the standard patch cable has a UHF plug (PL-259) at each end */
const CABLE_END = { family: 'UHF', gender: 'plug' } as const;
/** The end of a cable this module lays, as a port (what an adapter is planned against) */
export const CABLE_END_PORT: Readonly<PortDef> = Object.freeze({ id: 'a', label: 'End', family: CABLE_END.family, gender: CABLE_END.gender, role: 'rf' });
const FALLBACK_LENGTH_M = 3;
const FALLBACK_TYPE: CoaxTypeId = 'rg58';

export interface BuildDefaults {
  coaxType: CoaxTypeId;
  lengthM: number;
}

export interface CableSpec {
  type?: CoaxTypeId;
  lengthM?: number;
}

const buildOf = (core: StationCore): BenchBuildConfig | undefined => core.cfg.build;
const builtList = (core: StationCore): BuiltDevice[] => core.state.built ?? [];

/** Default coax type and length for a new cable (first allowed type, first length preset, else RG-58 and 3 m) */
export function buildDefaults(build: BenchBuildConfig): BuildDefaults {
  const lim = build.limits;
  const raw = build.lengthPresetsM?.[0] ?? FALLBACK_LENGTH_M;
  const lengthM = Math.min(lim?.maxCoaxM ?? Infinity, Math.max(lim?.minCoaxM ?? 0, raw));

  return { coaxType: build.coaxTypes?.[0] ?? FALLBACK_TYPE, lengthM };
}

export function lockedIds(core: StationCore): ReadonlySet<string> {
  return new Set(buildOf(core)?.lockedDeviceIds ?? core.cfg.devices.map((d) => d.id));
}

function gate(core: StationCore): ActionResult | null {
  if (!buildOf(core)) return refuse(NOT_ALLOWED_TEXT, 'not-allowed');
  if (core.state.keyed) return refuse(KEYED_TEXT, 'keyed');

  return null;
}

function nextId(core: StationCore, stem: string): string {
  let n = core.state.buildSeq ?? 0;
  let id: string;
  do {
    n += 1;
    id = `${stem}-${n}`;
  } while (core.state.devices[id]);
  core.state.buildSeq = n;

  return id;
}

function register(core: StationCore, cfg: HamDeviceConfig, meta: Omit<BuiltDevice, 'cfg'>): void {
  core.state.devices[cfg.id] = createDeviceRuntime(cfg);
  core.ports[cfg.id] = portsFor(cfg);
  (core.state.built ??= []).push({ cfg, ...meta });
  core.event(`build.add:${cfg.id}`);
}

function checkDeviceLimit(core: StationCore, extra: number): ActionResult | null {
  const max = buildOf(core)?.limits?.maxDevices;
  if (max !== undefined && builtList(core).length + extra > max) return refuse(`The bench has room for ${max} added parts.`, 'device-limit');

  return null;
}

function checkCoax(build: BenchBuildConfig, type: CoaxTypeId, lengthM: number): ActionResult | null {
  if (!COAX_TYPES[type] || (build.coaxTypes && !build.coaxTypes.includes(type))) return refuse(`${type} coax is not available.`, 'bad-coax-type');
  const { minCoaxM, maxCoaxM } = build.limits ?? {};
  if (!Number.isFinite(lengthM) || lengthM <= 0) return refuse('Coax length must be more than zero.', 'bad-length');
  if (minCoaxM !== undefined && lengthM < minCoaxM) return refuse(`Coax cannot be shorter than ${minCoaxM} m.`, 'bad-length');
  if (maxCoaxM !== undefined && lengthM > maxCoaxM) return refuse(`Coax cannot be longer than ${maxCoaxM} m.`, 'bad-length');

  return null;
}

export function buildAdd(core: StationCore, partId: string): ActionResult {
  const blocked = gate(core);
  if (blocked) return blocked;
  const part = buildOf(core)?.parts.find((p) => p.partId === partId);
  if (!part) return refuse(`There is no part called ${partId}.`, 'unknown-part');
  if (part.template.dcSystem || part.template.board) return refuse(`${part.label} cannot be added to the bench.`, 'unsupported-part');
  if (builtList(core).filter((b) => b.partId === partId).length >= part.max) return refuse(`No more ${part.label} are available.`, 'part-limit');
  const limit = checkDeviceLimit(core, 1);
  if (limit) return limit;
  const cfg: HamDeviceConfig = { ...part.template, id: nextId(core, partId), label: part.label, location: core.state.location };
  register(core, cfg, { partId });
  core.bump();

  return done(`Added ${part.label}.`, { deviceId: cfg.id });
}

function dropDevice(core: StationCore, id: string): void {
  core.state.connections = core.state.connections.filter((c) => c.a.deviceId !== id && c.b.deviceId !== id);
  delete core.state.devices[id];
  delete core.ports[id];
  core.state.built = builtList(core).filter((b) => b.cfg.id !== id);
  core.event(`build.remove:${id}`);
}

export function buildRemove(core: StationCore, deviceId: string): ActionResult {
  const blocked = gate(core);
  if (blocked) return blocked;
  const entry = builtList(core).find((b) => b.cfg.id === deviceId);
  if (!core.device(deviceId)) return refuse(`There is no ${deviceId} on the bench.`, 'unknown-device');
  if (lockedIds(core).has(deviceId)) return refuse(`${core.device(deviceId)?.label} is fixed to the bench.`, 'locked');
  if (!entry) return refuse(`${core.device(deviceId)?.label} was not added by you.`, 'not-built');
  const gone = [
    deviceId,
    ...builtList(core)
      .filter((b) => b.autoFor === deviceId)
      .map((b) => b.cfg.id),
  ];
  for (const id of gone) dropDevice(core, id);
  core.bump();

  return done(`Removed ${entry.cfg.label}.`, { removed: gone });
}

function endPort(core: StationCore, ref: PortRef): { port: PortDef } | ActionResult {
  const d = core.inService(ref.deviceId);
  if (!d) return refuse(`There is no ${ref.deviceId} in service.`, 'unknown-device');
  const port = (core.ports[ref.deviceId] ?? []).find((p) => p.id === ref.portId);
  if (!port) return refuse(`${d.label} has no ${ref.portId} port.`, 'unknown-port');
  if (connectionAt(core.state.connections, ref.deviceId, ref.portId)) {
    return refuse(`${d.label} ${ref.portId} already has something connected. Disconnect it first.`, 'port-busy');
  }

  return { port };
}

const isRefusal = (x: { port: PortDef } | ActionResult): x is ActionResult => 'ok' in x;

function mate(core: StationCore, a: PortRef, b: PortRef): string {
  const pa = core.ports[a.deviceId].find((p) => p.id === a.portId) as PortDef;
  const pb = core.ports[b.deviceId].find((p) => p.id === b.portId) as PortDef;
  const [first, second] = orderedEnds(core, a, b, pa, pb);
  const id = canonicalConnectionId(first, second);
  core.state.connections.push({ id, a: first, b: second, seated: true });
  core.event(`connect:${id}`);

  return id;
}

/**
 * Lay a coax between two device ports. Needed adapters are made too ('auto'; with 'offer' they need
 * `withAdapters`). Everything is checked before anything is created.
 */
export function buildCable(core: StationCore, a: PortRef, b: PortRef, coax?: CableSpec, withAdapters = false): ActionResult {
  const blocked = gate(core);
  if (blocked) return blocked;
  const build = buildOf(core) as BenchBuildConfig;
  if (a.deviceId === b.deviceId) return refuse('A cable cannot loop back to the same device.', 'same-device');
  const ea = endPort(core, a);
  if (isRefusal(ea)) return ea;
  const eb = endPort(core, b);
  if (isRefusal(eb)) return eb;
  const def = buildDefaults(build);
  const type = coax?.type ?? def.coaxType;
  const lengthM = coax?.lengthM ?? def.lengthM;
  const badCoax = checkCoax(build, type, lengthM);
  if (badCoax) return badCoax;

  const mode = build.autoAdapter ?? 'auto';
  const cableEnd = CABLE_END_PORT;
  const adapters: (AdapterSides | null)[] = [];
  for (const p of [ea.port, eb.port]) {
    const plan = planAdapter(p, cableEnd, mode);
    if (plan.ok === false) return refuse(plan.reason, plan.code === 'adapters-off' ? 'adapters-off' : 'mismatch');
    adapters.push(plan.adapters.length ? plan.adapters[0] : null);
  }
  const needed = adapters.filter((x): x is AdapterSides => x !== null);
  if (needed.length && mode === 'offer' && !withAdapters) {
    return { ...refuse(`This cable needs: ${needed.map((n) => n.label).join(', ')}.`, 'adapter-needed'), data: { adapters: needed.map((n) => n.label) } };
  }
  const limit = checkDeviceLimit(core, 1 + needed.length);
  if (limit) return limit;

  const coaxCfg: HamDeviceConfig = {
    id: nextId(core, 'cable'),
    kind: 'coax',
    label: `${COAX_TYPES[type].label} coax, ${Math.round(lengthM * 100) / 100} m`,
    location: core.state.location,
    coax: { type, length: lengthM, unit: 'm', endA: { ...CABLE_END }, endB: { ...CABLE_END } },
  };
  register(core, coaxCfg, {});
  const adapterIds: string[] = [];
  const mates: string[] = [];
  const ends: [PortRef, string][] = [
    [a, 'a'],
    [b, 'b'],
  ];
  ends.forEach(([ref, coaxPort], i) => {
    const ad = adapters[i];
    if (!ad) {
      mates.push(mate(core, ref, { deviceId: coaxCfg.id, portId: coaxPort }));
      return;
    }
    const adCfg: HamDeviceConfig = { id: nextId(core, 'adapter'), kind: 'adapter', label: ad.label, location: core.state.location, adapter: { a: ad.a, b: ad.b } };
    register(core, adCfg, { autoFor: coaxCfg.id });
    adapterIds.push(adCfg.id);
    mates.push(mate(core, ref, { deviceId: adCfg.id, portId: 'a' }), mate(core, { deviceId: adCfg.id, portId: 'b' }, { deviceId: coaxCfg.id, portId: coaxPort }));
  });
  core.bump();

  return done(`Cable laid: ${coaxCfg.label}.`, { coaxId: coaxCfg.id, adapterIds, connectionIds: mates });
}

export function coaxSet(core: StationCore, deviceId: string, coaxType?: CoaxTypeId, lengthM?: number): ActionResult {
  const blocked = gate(core);
  if (blocked) return blocked;
  const build = buildOf(core) as BenchBuildConfig;
  const d = core.inService(deviceId);
  if (!d) return refuse(`There is no ${deviceId} on the bench.`, 'unknown-device');
  if (!d.coax) return refuse(`${d.label} is not a coax cable.`, 'not-coax');
  if (lockedIds(core).has(deviceId)) return refuse(`${d.label} is fixed to the bench.`, 'locked');
  const type = coaxType ?? d.coax.type;
  const len = lengthM ?? d.coax.lengthFt * 0.3048;
  const bad = checkCoax(build, type, len);
  if (bad) return bad;
  d.coax.type = type;
  if (lengthM !== undefined) d.coax.lengthFt = ftFromM(lengthM);
  core.bump();
  core.event(`coax.set:${deviceId}`);

  return done(`${d.label} set to ${COAX_TYPES[type].label}, ${Math.round(len * 100) / 100} m.`, { type, lengthM: len });
}
