import { techHomeStation } from '@app/campaigns/ham-sdr/tech/tech-ground-station';
import { OPEN_BENCH_BUILD, openBenchAntennas } from '@app/experiments/open-bench-antennas';
import type { BenchBuildConfig } from '@app/ham/ham-station-config';
import type { ScenarioData } from '@app/ScenarioData';
import { SIGNALBENCH_NAME } from '@app/sdr/app/signalbench';

/**
 * Campaign 3 (Backyard Operator) - Sandbox: "Riley's Backyard"
 *
 * Free play on the same receive bench as the open-bench experiment (PDKW4): laptop, USB SDR, SMA adapter,
 * coax and antenna, all powered and connected, with the newer SDR program (SdrApp) on the laptop. There is no
 * mission, objective, dialog or gating. missionType 'Sandbox' keeps it out of campaign progress.
 *
 * Receiver audio: the open-bench transmission (recorded Pine Ridge bulletin on 146.550 MHz FM) plays through the SDR
 * program's StationSdrAudioPort, exactly as in the experiment; `settings.hamReceiverAudio` wires it (ham-sdr-console-tab.ts).
 * The bench comes from the open-bench station factory so the sandbox and the experiment cannot drift apart.
 * The factory returns new objects on every call.
 */
function sandboxReceiverAudio(): NonNullable<ScenarioData['settings']['hamReceiverAudio']> {
  const { transmission: t, receiver } = openBenchAntennas;
  if (!t.recording) throw new Error('The open-bench transmission has no recording');

  return { deviceId: receiver.deviceId, transmission: { emitterId: t.id, carrierHz: t.frequencyHz, recording: t.recording, schedule: t.schedule } };
}

/**
 * The sandbox shelf is the open bench's, plus an adjustable dipole to turn and re-cut. It starts horizontal (a horizontal dipole
 * has a pattern to aim: broadside is strong, end-on a deep null); its elements and aim are set in the antenna panel.
 * The open-bench experiment keeps its own shelf.
 */
export const SANDBOX_BUILD: BenchBuildConfig = {
  ...OPEN_BENCH_BUILD,
  parts: [
    ...OPEN_BENCH_BUILD.parts,
    {
      partId: 'dipole',
      label: 'Adjustable dipole',
      max: 1,
      template: { kind: 'antenna', label: 'Adjustable dipole', antenna: { kind: 'adjustable-dipole', overrides: { orientation: 'horizontal', azDeg: 0 } } },
    },
  ],
};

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
  description: `Riley's workbench in the family backyard in Burlington: a USB SDR dongle, a laptop running ${SIGNALBENCH_NAME}, a short coax run and a simple vertical antenna, all plugged in and ready.
  <br/><br/>No mission control, no objectives - free play. Open ${SIGNALBENCH_NAME} on the laptop and tune around, change mode and filter, and use the trace and waterfall controls. Swap the antenna, adapters and cable at the bench and watch the receiver respond.`,
  equipment: ['USB SDR Receiver', `Laptop with ${SIGNALBENCH_NAME}`, 'SMA Adapter and Coax', 'Simple Vertical Antenna'],
  seed: openBenchAntennas.seed,
  settings: {
    isSync: false,
    groundStations: [structuredClone(techHomeStation)],
    satellites: [],
    isExtraSatellitesVisible: false,
    scenarioStartDate: openBenchAntennas.scenarioStartDate,
    scenarioStartWallTime: openBenchAntennas.scenarioStartWallTime,
    hamStation: { ...openBenchAntennas.stationFactory(openBenchAntennas.defaultParams), build: SANDBOX_BUILD },
    // The same bulletin and receiver the experiment plays, through the same audio port
    hamReceiverAudio: sandboxReceiverAudio(),
    // With no radio plugged in, the SDR program receives from the simulated RTL-SDR Blog V3 (FM broadcast band and the
    // bulletin on 146.55 MHz)
    // antennaModel: the bench's antenna, coax and connections set every station's level, in the simulated and the real radio
    hamSimulatedRadio: { seed: openBenchAntennas.seed, antennaModel: true },
  },
};
