/**
 * @file station-physical - Hands-on actions: cabling, seating, inspecting, repairing, swapping spares, power, moving
 * @description Every function validates first and returns a refusal without touching state, so a
 * refused action never changes the station. Config-changing actions bump the revision.
 */

import { boardTestPointNode } from '../dc/circuit-board';
import type { HamConnection, HamLocationId, PortDef } from '../ham-types';
import { validateConnection } from '../rf/rf-path';
import { canonicalConnectionId, orderedEnds } from './connection-id';
import { type ActionResult, done, type FaultRuntime, refuse, type StationCore } from './station-core';
import { connectionAt, isPortable, isRadioKind, profileOf } from './station-devices';
import { measurementSeq } from './station-log';
import { endTx } from './station-tx';

export interface PortRef {
  deviceId: string;
  portId: string;
}

const KEYED_TEXT = 'Release the PTT before changing the RF wiring.';

function portOf(core: StationCore, ref: PortRef): ActionResult | null {
  const d = core.inService(ref.deviceId);
  if (!d) return refuse(`There is no ${ref.deviceId} in service.`, 'unknown-device');
  if (!(core.ports[ref.deviceId] ?? []).some((p) => p.id === ref.portId)) return refuse(`${d.label} has no ${ref.portId} port.`, 'unknown-port');

  return core.reachable(ref.deviceId);
}

type Device = NonNullable<ReturnType<StationCore['device']>>;

/** A radio and an SDR that feed line joins, or null. Antennas end a path; a duplexer only keeps its two band ports apart. */
function transmitterReachingSdr(core: StationCore, joined: ReadonlyArray<readonly PortRef[]>): [Device, Device] | null {
  const rfPortIds = (deviceId: string): string[] => (core.ports[deviceId] ?? []).filter((p) => p.role === 'rf').map((p) => p.id);
  for (const start of joined.flat()) {
    const radio = core.device(start.deviceId);
    if (!radio || !isRadioKind(radio.kind) || !rfPortIds(start.deviceId).includes(start.portId)) continue;
    const seen = new Set<string>([`${start.deviceId} ${start.portId}`]);
    const queue: PortRef[] = [start];
    for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
      for (const [x, y] of joined) {
        const far = x.deviceId === at.deviceId && x.portId === at.portId ? y : y.deviceId === at.deviceId && y.portId === at.portId ? x : null;
        const device = far && core.device(far.deviceId);
        if (!far || !device) continue;
        if (device.kind === 'sdr') return [radio, device];
        if (device.kind === 'antenna' || isRadioKind(device.kind)) continue;
        // Through the device to its other RF ports
        for (const portId of rfPortIds(far.deviceId)) {
          if (portId === far.portId) continue;
          if (device.kind === 'duplexer' && far.portId !== 'common' && portId !== 'common') continue;
          const key = `${far.deviceId} ${portId}`;
          if (!seen.has(key)) {
            seen.add(key);
            queue.push({ deviceId: far.deviceId, portId });
          }
        }
      }
    }
  }

  return null;
}

/** Ports the player may never join: capped jacks, and anything that would put a transmitter on a receive-only SDR */
export function receiverRefusal(core: StationCore, a: PortRef, b: PortRef, pa: PortDef, pb: PortDef): ActionResult | null {
  if (pa.covered || pb.covered) return refuse('That jack has a cap on it. This receiver runs on its own clock: leave the cap on.', 'covered');
  if (pa.role !== 'rf' || pb.role !== 'rf') return null;
  const joined = [[a, b], ...core.state.connections.map((c) => [c.a, c.b])] as const;
  const found = transmitterReachingSdr(core, joined);
  if (!found) return null;
  const [radio, sdr] = found;
  const limit = profileOf(sdr)?.maxInputDbm;
  const why = limit === undefined ? 'A transmitter destroys a receiver input' : `Its input takes ${limit} dBm at most, under a thousandth of a watt, and a transmitter destroys it`;

  return refuse(`Not connected: that would put the ${radio.label} on the ${sdr.label}. ${why}. Only the two band ports of a duplexer keep them apart.`, 'tx-to-sdr');
}

export function connect(core: StationCore, a: PortRef, b: PortRef): ActionResult {
  if (core.state.keyed) return refuse(KEYED_TEXT, 'keyed');
  const bad = portOf(core, a) ?? portOf(core, b);
  if (bad) return bad;
  if (a.deviceId === b.deviceId) return refuse('A device cannot be connected to itself.', 'same-device');
  for (const r of [a, b]) {
    if (connectionAt(core.state.connections, r.deviceId, r.portId)) {
      return refuse(`${core.device(r.deviceId)?.label ?? r.deviceId} ${r.portId} already has something connected. Disconnect it first.`, 'port-busy');
    }
  }
  const pa = core.ports[a.deviceId].find((p) => p.id === a.portId);
  const pb = core.ports[b.deviceId].find((p) => p.id === b.portId);
  if (!pa || !pb) return refuse('Unknown port.', 'unknown-port');
  const check = validateConnection(pa, pb);
  if (check.ok === false) return refuse(check.reason, 'mismatch');
  const unsafe = receiverRefusal(core, a, b, pa, pb);
  if (unsafe) return unsafe;
  const [first, second] = orderedEnds(core, a, b, pa, pb);
  const id = canonicalConnectionId(first, second);
  const c: HamConnection = { id, a: { ...first }, b: { ...second }, seated: true };
  core.state.connections.push(c);
  core.bump();
  core.event(`connect:${id}`);

  const named = (ref: PortRef, port: PortDef): string => `${core.device(ref.deviceId)?.label} (${port.label})`;

  return done(`Connected ${named(a, pa)} to ${named(b, pb)}.`, { connectionId: id });
}

export function disconnect(core: StationCore, connectionId: string): ActionResult {
  if (core.state.keyed) return refuse(KEYED_TEXT, 'keyed');
  const c = core.state.connections.find((x) => x.id === connectionId);
  if (!c) return refuse('There is no such connection.', 'unknown-connection');
  const away = core.reachable(c.a.deviceId) && core.reachable(c.b.deviceId);
  if (away) return away;
  core.state.connections = core.state.connections.filter((x) => x.id !== connectionId);
  core.bump();
  core.event(`disconnect:${connectionId}`);

  return done('Disconnected.');
}

export function seat(core: StationCore, connectionId: string): ActionResult {
  const c = core.state.connections.find((x) => x.id === connectionId);
  if (!c) return refuse('There is no such connection.', 'unknown-connection');
  const away = core.reachable(c.a.deviceId) && core.reachable(c.b.deviceId);
  if (away) return away;
  if (c.seated) {
    core.event(`tight:${connectionId}`);

    return done('That connector is already fully seated.');
  }
  const live = core.cfg.seatRequiresPowerOff ? [c.a.deviceId, c.b.deviceId].find((id) => core.isPowered(id)) : undefined;
  if (live) {
    if (core.device(live)?.kind === 'sdr') return refuse('The receiver is powered from the laptop. Unplug its USB cable first, then tighten the plug.', 'powered');

    return refuse('Power the equipment down before reseating connectors.', 'powered');
  }
  c.seated = true;
  core.bump();
  core.event(`seat:${connectionId}`);

  return done('Connector pushed home and tightened.');
}

export function inspect(core: StationCore, targetId: string): ActionResult {
  const conn = core.state.connections.find((x) => x.id === targetId);
  if (!conn) {
    const away = core.reachable(targetId);
    if (away) return away;
  }
  const faults = core.state.faults.filter((f) => !f.cleared && f.target === targetId);
  core.event(`inspect:${targetId}`, { faults: faults.length, energized: targetEnergized(core, targetId) });
  if (faults.length > 0) return done(faults.map((f) => faultClue(core, f)).join(' '), { faultIds: faults.map((f) => f.id) });
  const note = core.cfg.devices.find((d) => d.id === targetId)?.inspectNote;
  if (conn && !conn.seated) return done('The connector is not fully home: you can see thread showing.');

  return done(note ?? (conn ? 'Nothing looks wrong. The connector is tight.' : 'Nothing looks wrong.'));
}

/** Pull, look at, or refit the inline fuse of a DC supply or battery. */
export function fuseAction(core: StationCore, deviceId: string, op: 'pull' | 'inspect' | 'refit'): ActionResult {
  const dc = core.dcSystems.get(deviceId);
  if (!dc) return refuse(`${deviceId} has no inline fuse.`, 'no-fuse');
  const away = core.reachable(deviceId);
  if (away) return away;
  if (core.state.keyed) return refuse('Release the PTT before touching the fuse.', 'keyed');
  const s = dc.state;
  if (op === 'inspect') {
    core.event(`fuse.inspect:${deviceId}`, { blown: s.fuseBlown });
    const where = s.fuseOut ? 'Out of the holder' : 'In the holder';
    const element = s.fuseBlown ? 'the element is broken' : 'the element is intact';

    return done(`${where}: a ${s.fuseRatingA} A fuse, ${element}.`, { ratingA: s.fuseRatingA, blown: s.fuseBlown, out: s.fuseOut });
  }
  if (op === 'pull') {
    if (s.fuseOut) return done('The fuse is already out.');
    dc.pullFuse();
    core.bump();
    core.event(`fuse.pull:${deviceId}`);

    return done('Fuse pulled. The radio has no power.');
  }
  if (!s.fuseOut) return done('The fuse is already in the holder.');
  dc.refitFuse();
  core.bump();
  core.event(`fuse.refit:${deviceId}`, { blown: s.fuseBlown });

  return done(s.fuseBlown ? 'Fuse back in the holder, but its element is still broken.' : 'Fuse back in the holder.');
}

function targetEnergized(core: StationCore, targetId: string): boolean {
  const dc = core.dcSystems.get(targetId);
  if (dc) return dc.isEnergized();
  const board = core.boards.get(targetId);
  if (board) return board.state.powered;

  return Boolean(core.device(targetId)?.powered);
}

/** Has the meter located this fault yet? Faults with no `locate` rule always are. */
export function faultLocated(core: StationCore, f: FaultRuntime): boolean {
  const l = f.locate;
  if (!l || f.located) return true;
  const after = core.log.afterSeq(l.afterEvent);
  if (after === null) return false;
  const node = (p: string | undefined): string | undefined => (p === undefined ? undefined : (boardTestPointNode(p) ?? p));
  const [a, b] = [node(l.probes[0]), node(l.probes[1])];

  const found = core.log.state.measurements.some((m) => {
    if (measurementSeq(m) <= after || m.instrument !== 'multimeter' || m.quantity !== l.quantity || m.placement.target !== f.target) return false;
    const [r, k] = [node(m.placement.red), node(m.placement.black)];
    const onProbes = (r === a && k === b) || (r === b && k === a);

    return onProbes && (l.sw1On === undefined || m.context?.sw1On === l.sw1On) && (l.minValue === undefined || m.value >= l.minValue);
  });
  if (found) f.located = true;

  return found;
}

/** What inspect and the repair panels say about a fault right now */
export function faultClue(core: StationCore, f: FaultRuntime): string {
  return f.locate && !faultLocated(core, f) ? f.locate.hiddenClue : f.inspectClue;
}

export function repair(core: StationCore, faultId: string): ActionResult {
  const f = core.state.faults.find((x) => x.id === faultId);
  if (!f) return refuse('There is no such fault.', 'unknown-fault');
  if (f.cleared) return done('That is already fixed.');
  if (core.device(f.target)) {
    const away = core.reachable(f.target);
    if (away) return away;
  }
  if (!faultLocated(core, f)) return refuse('You have not found where it is broken yet. Test the board with the meter before you take anything apart.', 'not-located');
  if (f.clearedBy.action !== 'repair') {
    const how = f.clearedBy.action === 'install' ? 'Swap in a spare part.' : f.clearedBy.action === 'seat' ? 'Reseat the connector.' : 'Correct the setting that causes it.';

    return refuse(`That cannot be repaired in place. ${how}`, 'not-repairable');
  }
  if (f.deenergizeToRepair && targetEnergized(core, f.target)) return refuse('Switch it off and disconnect the supply before you work on it.', 'energized');
  const why = core.repairModel(f);
  if (why) return refuse(why, 'repair-refused');
  core.bump();
  core.clearFault(f, 'repair');

  return done('Repaired.');
}

export function install(core: StationCore, spareId: string, replaces: string): ActionResult {
  const spare = core.device(spareId);
  if (!spare?.spare || spare.removed) return refuse('That spare is not available.', 'no-spare');
  const target = core.inService(replaces);
  const dc = core.dcSystems.get(replaces);
  const board = core.boards.get(replaces);
  if (!target && !dc && !board) return refuse(`There is no ${replaces} to replace.`, 'unknown-device');
  const away = core.reachable(replaces);
  if (away) return away;
  const s = core.state;
  const installFaults = (kinds?: FaultRuntime['kind'][]): void => {
    for (const f of s.faults) {
      if (f.cleared || f.target !== replaces || f.clearedBy.action !== 'install') continue;
      if (kinds && !kinds.includes(f.kind)) continue;
      if (f.clearedBy.spareKind && f.clearedBy.spareKind !== spare.kind) continue;
      core.clearFault(f, 'install');
    }
  };

  if (spare.fuseRatingA !== undefined) {
    if (!board && !dc) return refuse(`${target?.label ?? replaces} has no fuse holder.`, 'no-fuse');
    if (board && board.state.powered) return refuse('Remove power from the board before changing the fuse.', 'energized');
    const r = board ? board.installFuse(spare.fuseRatingA) : (dc?.replaceFuse(spare.fuseRatingA) ?? { ok: false });
    if (!r.ok) return refuse(r.reason ?? 'That fuse does not fit.', 'wrong-fuse');
    spare.removed = true;
    core.bump();
    installFaults(['blown-fuse']);
    core.event(`install:${spareId}`, { replaces });

    return done(`Fitted a ${spare.fuseRatingA} A fuse.`);
  }

  if (!target) return refuse(`There is no ${replaces} to replace.`, 'unknown-device');
  if (s.keyed?.deviceId === replaces) return refuse('Release the PTT first.', 'keyed');
  if (spare.kind === 'battery' && target.kind !== 'battery') {
    spare.removed = true;
    core.bump();
    installFaults(['battery-unseated', 'battery-depleted']);
    core.event(`install:${spareId}`, { replaces });

    return done(`Fitted the spare battery to ${target.label}.`);
  }
  if (spare.kind !== target.kind) return refuse(`A ${spare.label} cannot replace ${target.label}.`, 'wrong-kind');
  const sparePorts = new Set((core.ports[spareId] ?? []).map((p) => p.id));
  const moved = s.connections.filter((c) => c.a.deviceId === replaces || c.b.deviceId === replaces);
  for (const c of moved) {
    for (const end of [c.a, c.b]) {
      if (end.deviceId === replaces && sparePorts.has(end.portId)) end.deviceId = spareId;
    }
  }
  s.connections = s.connections.filter((c) => c.a.deviceId !== replaces && c.b.deviceId !== replaces);
  spare.spare = false;
  spare.location = target.location;
  if (target.position) spare.position = target.position;
  target.removed = true;
  core.bump();
  installFaults();
  core.event(`install:${spareId}`, { replaces });

  return done(`${spare.label} installed in place of ${target.label}.`);
}

export function move(core: StationCore, deviceId: string, location: HamLocationId): ActionResult {
  const d = core.inService(deviceId);
  if (!d) return refuse(`There is no ${deviceId} in service.`, 'unknown-device');
  if (!core.cfg.locations.some((l) => l.id === location)) return refuse(`There is no ${location} location.`, 'unknown-location');
  const away = core.reachable(deviceId);
  if (away) return away;
  if (!isPortable(d.kind) && core.state.connections.some((c) => c.a.deviceId === deviceId || c.b.deviceId === deviceId)) {
    return refuse(`Disconnect ${d.label} before moving it.`, 'connected');
  }
  d.location = location;
  d.position = core.cfg.locations.find((l) => l.id === location)?.position;
  core.bump();
  core.event(`move:${deviceId}`, { location });

  return done(`${d.label} moved to the ${location}.`);
}

export function power(core: StationCore, deviceId: string, on: boolean): ActionResult {
  const d = core.inService(deviceId);
  if (!d) return refuse(`There is no ${deviceId} in service.`, 'unknown-device');
  const away = core.reachable(deviceId);
  if (away) return away;
  if (d.kind === 'sdr') return refuse(`${d.label} has no power switch. It runs while its USB plug is in a running laptop: unplug the USB cable to power it down.`, 'no-switch');
  const board = core.boards.get(deviceId);
  if (board) board.setPower(on);
  const dc = core.dcSystems.get(deviceId);
  if (dc) dc.setSourceConnected(on);
  d.powered = on;
  for (const cfg of core.cfg.devices) {
    const feed = cfg.dcSystem?.radioId === deviceId ? core.dcSystems.get(cfg.id) : undefined;
    if (feed) feed.state.radioSwitchedOff = !on;
  }
  if (!on && core.state.keyed && (core.state.keyed.deviceId === deviceId || !core.energized(core.state.keyed.deviceId))) endTx(core, false);
  core.bump();
  core.event(`power:${deviceId}`, { on });

  return done(`${d.label} switched ${on ? 'on' : 'off'}.`);
}

export function boardSwitch(core: StationCore, deviceId: string, on: boolean): ActionResult {
  const board = core.boards.get(deviceId);
  if (!board) return refuse(`${deviceId} has no switch.`, 'no-switch');
  const away = core.reachable(deviceId);
  if (away) return away;
  board.setSwitch(on);
  core.bump();

  return done(`SW1 ${on ? 'closed' : 'open'}.`);
}

export function go(core: StationCore, location: HamLocationId): ActionResult {
  const loc = core.cfg.locations.find((l) => l.id === location);
  if (!loc) return refuse(`There is no ${location} location.`, 'unknown-location');
  if (core.state.keyed) return refuse('Release the PTT before walking away.', 'keyed');
  core.state.location = location;
  core.event(`go:${location}`);

  return done(`You are at the ${loc.label}.`);
}
