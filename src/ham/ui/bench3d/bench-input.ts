/**
 * @file bench-input - What the 3D bench has to show, read from the bench model
 */

import type { HamStationManager } from '@app/ham/ham-station-manager';
import type { AntennaPlace } from '@app/ham/ham-types';
import { sdrEngine } from '@app/sdr/engine/engine-client';
import type { BenchModel } from '../bench/bench-model';
import type { BenchInput, CableEndInput, PulledPlug } from './bench-layout-3d';
import { litLamps } from './sdr-parts';

/** The receiver the running simulation stands for */
const RECEIVES: Readonly<Record<string, string>> = { rtlsdr: 'usb-sdr', hackrf: 'wideband-sdr' };

/** Leads that are a device of the station and drawn as cables */
const LEADS: ReadonlySet<string> = new Set(['usb-cable']);

export function readBench(model: BenchModel, manager: HamStationManager, places: readonly AntennaPlace[] = [], pulled: PulledPlug | null = null): BenchInput {
  const all = model.things().filter((t) => t.what === 'part');
  // No engine to ask where there is no page
  const engine = typeof window === 'undefined' ? null : sdrEngine();
  const receives = engine?.state === 'running' && engine.radioKind ? RECEIVES[engine.radioKind] : null;
  const parts = all.filter((t) => !LEADS.has(t.kind));
  const leads = all.filter((t) => LEADS.has(t.kind));
  const receiver = parts.find((t) => t.kind === 'sdr' && manager.energized(t.id) && manager.device(t.id)?.profileId === receives);
  const end = (plug: CableEndInput['plug'], side: 'a' | 'b', mate: CableEndInput['mate'], connId: string | null): CableEndInput => {
    const def = model.portDef(plug);

    return { side, plug, mate, connId, family: def?.family ?? 'UHF', gender: def?.gender };
  };

  // The simulation has a supply lead only as `dcSystem` of the supply
  const dcLeads = manager.config.devices.flatMap(({ id, dcSystem }) =>
    dcSystem && parts.some((p) => p.id === id) && parts.some((p) => p.id === dcSystem.radioId)
      ? [{ from: { deviceId: id, portId: 'dc-out' }, to: { deviceId: dcSystem.radioId, portId: 'dc' } }]
      : []
  );

  return {
    dcLeads,
    parts: parts.map(({ id, kind, name }) => {
      const device = manager.device(id);
      const isOn = manager.energized(id) || (kind === 'laptop' && device?.powered === true);

      return {
        id,
        kind,
        profileId: device?.profileId,
        label: name,
        ports: manager.ports(id),
        isOn,
        antennaKind: device?.antenna?.kind,
        elementsM: device?.antenna?.elementLengthsM,
        isOutside: manager.config.outside3d?.includes(id),
        orientation: device?.antenna?.orientation,
        azDeg: device?.antenna?.azDeg,
        antennaPlace: device?.antenna?.place,
        lit: kind === 'sdr' ? litLamps(isOn, receiver?.id === id) : undefined,
      };
    }),
    seats: model.seats(),
    pins: model.pins,
    loose: model.loose,
    cables: [
      ...model.cables().map(({ coaxId, ends }) => ({
        id: coaxId,
        ends: ends.map(({ side, plug, mate, connId }) => end(plug, side, mate, connId ?? null)),
      })),
      ...leads.map(({ id }) => ({
        id,
        ends: manager.ports(id).map((port) => {
          const c = manager.connectionAt(id, port.id);
          const mate = c ? (c.a.deviceId === id && c.a.portId === port.id ? c.b : c.a) : null;

          return end({ deviceId: id, portId: port.id }, port.id === 'a' ? 'a' : 'b', mate, c?.id ?? null);
        }),
      })),
    ],
    links: model.links().map(({ id, a, b }) => ({ id, a, b, seated: manager.connection(id)?.seated !== false })),
    places,
    pulled,
  };
}
