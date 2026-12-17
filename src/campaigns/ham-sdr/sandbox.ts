import { techHomeStation } from '@app/campaigns/ham-sdr/tech/tech-ground-station';
import { openBenchAntennas } from '@app/experiments/open-bench-antennas';
import type { ScenarioData } from '@app/ScenarioData';

/**
 * Campaign 3 (Backyard Operator) - Sandbox: "Riley's Backyard"
 *
 * Free play on the same receive bench as the open-bench experiment (PDKW4): laptop, USB SDR, SMA adapter,
 * coax and antenna, all powered and connected, with the newer SDR program (SdrApp) on the laptop. There is no
 * mission, objective, dialog or gating. missionType 'Sandbox' keeps it out of campaign progress.
 *
 * The bench comes from the open-bench station factory so the sandbox and the experiment cannot drift apart.
 * The factory returns new objects on every call.
 */
export const hamSdrSandboxData: ScenarioData = {
  id: 'ham-sdr-sandbox',
  url: 'ham-sdr/scenarios/ham-sdr-sandbox',
  imageUrl: 'home-sdr/sandbox/card.png',
  number: 0,
  isDisabled: false,
  difficulty: 'beginner',
  title: "Riley's Backyard",
  subtitle: 'Open Receive Bench',
  duration: 'Unlimited',
  missionType: 'Sandbox',
  description: `Riley's workbench in the family backyard in Burlington: a USB SDR dongle, a laptop running SkyWatcher, a short coax run and a simple vertical antenna, all plugged in and ready.
  <br/><br/>No mission control, no objectives - free play. Open the SDR program on the laptop and tune around, change mode and filter, and use the trace and waterfall controls. Swap the antenna, adapters and cable at the bench and watch the receiver respond.`,
  equipment: ['USB SDR Receiver', 'Laptop with SkyWatcher SDR', 'SMA Adapter and Coax', 'Simple Vertical Antenna'],
  seed: openBenchAntennas.seed,
  settings: {
    isSync: false,
    groundStations: [structuredClone(techHomeStation)],
    satellites: [],
    isExtraSatellitesVisible: false,
    scenarioStartDate: openBenchAntennas.scenarioStartDate,
    scenarioStartWallTime: openBenchAntennas.scenarioStartWallTime,
    hamStation: openBenchAntennas.stationFactory(openBenchAntennas.defaultParams),
  },
};
