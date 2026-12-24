import { CAMPAIGN_IDS, loadAllCampaigns, registerCampaignCard } from '@app/campaigns/campaign-loader';
import { talon2Satellite } from '@app/campaigns/ccs/satellites';
import { SCENARIOS } from '@app/campaigns/scenario-list';
import type { OrbitalSatellite } from '@app/equipment/satellite/orbital-satellite';
import type { ScenarioData } from '@app/ScenarioData';
import { ScenarioManager, type SimulationSettings } from '@app/scenario-manager';
import { assertSpectrumIsClear, checkSpectrum, spectrumOf } from '@app/spectrum/spectrum-check';
import { beforeAll, describe, expect, it } from 'vitest';

const mission = (id: string): ScenarioData => SCENARIOS.find((s) => s.id === id)!;
/** A shallow copy, so that a test can change the settings */
const settingsOf = (id: string): SimulationSettings => ({ ...mission(id).settings });

beforeAll(async () => {
  for (const id of CAMPAIGN_IDS) registerCampaignCard(id);
  await loadAllCampaigns();
}, 120_000);

describe('spectrum of the shipped missions', () => {
  it('has no conflict without a note, and no note without a conflict', () => {
    expect(SCENARIOS.length).toBeGreaterThan(90);
    const wrong = SCENARIOS.flatMap((s) => {
      const { conflicts, unusedNotes } = checkSpectrum(s.settings);
      const unused = unusedNotes.filter((n) => n.kind === 'on-purpose');
      return conflicts.length || unused.length ? [{ mission: s.id, conflicts, unused }] : [];
    });
    expect(wrong).toEqual([]);
  }, 60_000);

  it('looks at the carriers of the missions', () => {
    const withCarriers = SCENARIOS.filter((s) => spectrumOf(s.settings).carriers.length > 0).map((s) => s.id);
    expect(withCarriers.filter((id) => id.startsWith('nats-')).length).toBeGreaterThan(15);
  });
});

describe('a mission with a conflict', () => {
  it('does not load without its note, and the message names both carriers', () => {
    const settings = { ...settingsOf('nats-scenario5'), spectrumNotes: undefined };
    expect(() => assertSpectrumIsClear('nats-scenario5', settings)).toThrow(
      /nats-scenario5 has frequency conflicts: carrier-overlap \(VT-01 TIDEMARK-1-Teleport, TIDEMARK-1 cross-pol-interference\) at 5949\.5 to 5950\.5 MHz/u
    );
    const { conflicts } = checkSpectrum(settings);
    expect(conflicts.map((f) => f.code)).toEqual(['carrier-overlap', 'quality-below-required']);
  });

  it('is stopped by ScenarioManager on both ways in', () => {
    const original = mission('nats-scenario5');
    const at = SCENARIOS.indexOf(original);
    const broken = { ...original, settings: { ...original.settings, spectrumNotes: [] } };
    const manager = ScenarioManager.getInstance();
    expect(() => manager.loadDetachedScenario(broken)).toThrow('frequency conflicts');
    SCENARIOS[at] = broken;
    try {
      expect(() => {
        manager.scenario = 'nats-scenario5';
      }).toThrow('frequency conflicts');
    } finally {
      SCENARIOS[at] = original;
    }
    manager.scenario = 'nats-scenario5';
    expect(manager.data?.id).toBe('nats-scenario5');
  });

  it('is not made by interference that the mission played before left on a shared satellite', () => {
    const settings = settingsOf('nats-scenario9');
    const bird = settings.satellites.find((s) => s.name === 'TIDEMARK-2')!;
    const [own] = bird.externalSignal;
    bird.externalSignal.push({ ...own!, signalId: 'INTERFERER-left-over', frequency: 6005e6 as never, bandwidth: 6e6 as never });
    try {
      expect(() => assertSpectrumIsClear('nats-scenario9', settings)).not.toThrow();
    } finally {
      bird.externalSignal.pop();
    }
  });

  it('is not excused by a note for other carriers or for the other kind', () => {
    const settings = settingsOf('nats-scenario5');
    const note = settings.spectrumNotes![0]!;
    const conflictsWith = (change: object) => checkSpectrum({ ...settings, spectrumNotes: [{ ...note, ...change }] });
    expect(conflictsWith({}).conflicts).toEqual([]);
    expect(conflictsWith({ carriers: ['VT-01 something-else'] }).conflicts).toHaveLength(2);
    expect(conflictsWith({ kind: 'coordinated' }).conflicts).toHaveLength(2);
    expect(conflictsWith({ satellites: ['TIDEMARK-2'] }).unusedNotes).toHaveLength(1);
  });
});

describe('satellites that move', () => {
  /** The same satellite, in the same place, under another name */
  const twinOf = (sat: OrbitalSatellite): OrbitalSatellite => Object.create(sat, { name: { value: `${sat.name}-TWIN` }, noradId: { value: 90099 } });

  it('conflict when one dish has both in its beam on the same frequency', () => {
    const settings = settingsOf('ccs-scenario3');
    const { conflicts } = checkSpectrum({ ...settings, satellites: [talon2Satellite, twinOf(talon2Satellite)] });
    expect(conflicts.map((f) => f.code)).toContain('carrier-overlap');
  });

  it('may share a frequency when no dish sees both at once', () => {
    // The beacon of SAR-2 is inside the video band of SAR-1, but in this mission they are never close in the sky
    const settings = settingsOf('nats-eu-scenario16');
    const sar = settings.satellites.filter((s) => s.name === 'MERIDIAN-SAR-1' || s.name === 'MERIDIAN-SAR-2') as OrbitalSatellite[];
    expect(sar).toHaveLength(2);
    expect(checkSpectrum({ ...settings, satellites: sar }).conflicts).toEqual([]);
    // Side by side, the same two satellites are in conflict
    const beside = Object.create(sar[1]!, { ootkSatellite: { value: sar[0]!.ootkSatellite } }) as OrbitalSatellite;
    expect(checkSpectrum({ ...settings, satellites: [sar[0]!, beside] }).conflicts.map((f) => f.code)).toContain('carrier-overlap');
  });
});
