/**
 * @file bench-input - What the 3D bench has to show, read from the bench model
 */

import type { HamStationManager } from '@app/ham/ham-station-manager';
import type { BenchModel } from '../bench/bench-model';
import type { BenchInput } from './bench-layout-3d';

export function readBench(model: BenchModel, manager: HamStationManager): BenchInput {
  const parts = model.things().filter((t) => t.what === 'part');

  return {
    parts: parts.map(({ id, kind, name }) => ({
      id,
      kind,
      profileId: manager.device(id)?.profileId,
      label: name,
      ports: manager.ports(id),
      isOn: manager.energized(id) || (kind === 'laptop' && manager.device(id)?.powered === true),
    })),
    seats: model.seats(),
    pins: model.pins,
    loose: model.loose,
    cables: model.cables().map(({ coaxId, ends }) => ({
      id: coaxId,
      ends: ends.map(({ side, plug, mate, connId }) => ({ side, plug, mate, connId: connId ?? null, family: model.portDef(plug)?.family ?? 'UHF' })),
    })),
    links: model.links().map(({ id, a, b }) => ({ id, a, b, seated: manager.connection(id)?.seated !== false })),
  };
}
