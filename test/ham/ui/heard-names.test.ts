import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../helpers/all-campaigns';
import { SCENARIOS } from '@app/campaigns/scenario-list';
import type { HamStationManager } from '../../../src/ham/ham-station-manager';
import { emitterLabel } from '../../../src/ham/ui/ui-kit';

afterEach(() => vi.restoreAllMocks());

// The list beside the radio and the station log name every signal the receiver copies. Saturn's
// screenshot of S10 (#559) showed the internal names "w0src", "hf-bg-cw" and "hf-bg-ft8".
describe('names of heard stations', () => {
  const missions = SCENARIOS.filter((s) => s.settings.hamStation);

  it('finds the Campaign 3 missions', () => {
    expect(missions.length).toBeGreaterThanOrEqual(19);
  });

  it.each(missions.map((s) => [s.id, s] as const))('%s never shows an internal name', (_id, scenario) => {
    const config = scenario.settings.hamStation!;
    const ids = [
      ...config.emitters.map((e) => e.id),
      ...(config.remoteStations?.stations.map((s) => s.id) ?? []),
      ...(config.repeater ? [config.repeater.id] : []),
      ...(config.dmr ? [config.dmr.id] : []),
      ...(config.net ? [config.net.ncs.id, config.net.receiver.id] : []),
      ...(config.packet ? [config.packet.node.id] : []),
      ...(config.satellite ? [config.satellite.id] : []),
      ...(config.hf ? [...config.hf.stations.map((s) => s.id), 'hf-bg-cw', 'hf-bg-ft8'] : []),
    ];
    const raw = ids.filter((id) => emitterLabel({ config } as HamStationManager, id) === id);
    expect(raw).toEqual([]);
  });
});
