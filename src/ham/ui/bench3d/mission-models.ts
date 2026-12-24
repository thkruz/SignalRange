/** @file mission-models - The 3D models of the equipment a mission has, one for each device in its order */

import type { HamStationConfig } from '@app/ham/ham-station-config';
import type { HamDeviceKind, PortDef } from '@app/ham/ham-types';
import type { PartsCatalog } from '@app/site3d/layout/site-layout';
import { modelFor } from './bench-models';

interface Device {
  readonly id: string;
  readonly kind: HamDeviceKind;
  readonly profileId?: string;
  readonly antenna?: { readonly kind: string; readonly elementLengthsM?: [number, number] };
}

export const missionModels = (
  devices: readonly Device[],
  { outside3d }: Pick<HamStationConfig, 'outside3d'>,
  portsOf: (id: string) => readonly PortDef[],
  catalog: PartsCatalog
): (string | null)[] =>
  devices.map(
    ({ id, kind, profileId, antenna }) =>
      modelFor({ kind, profileId, antennaKind: antenna?.kind, elementsM: antenna?.elementLengthsM, isOutside: outside3d?.includes(id), ports: portsOf(id) }, catalog).model
  );
