import '../helpers/all-campaigns';
import { TelemetryManager } from '@app/telemetry/telemetry-manager';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { endMission, startMission } from '../helpers/real-mission';

vi.setConfig({ testTimeout: 60_000 });

/** DEV-MEAS-03: a dish on the satellite is not enough, the receiver has to decode the telemetry carrier. */
describe('telemetry needs a receiver in frame sync', () => {
  afterEach(endMission);

  // Missions 3 to 5 of campaign 4 are the only ones with a telemetry stream
  it.each(['ccs-scenario3', 'ccs-scenario4', 'ccs-scenario5'])('%s: no frames until the staged receiver decodes, ten soon after', async (id) => {
    const { stations, run } = await startMission(id);
    const [station] = stations;
    // Where the "Monitor Antenna on TALON-2" objective sends the dish
    Object.assign(station.antennas[1].state, { azimuth: 166, elevation: 50, targetAzimuth: 166, targetElevation: 50 });
    const telemetry = TelemetryManager.getInstance();
    const receiver = station.receivers[2];
    const modem = receiver.state.modems[0];

    modem.isPowered = false;
    run(5);
    expect(telemetry.isLinked()).toBe(false);
    expect(telemetry.frameCount).toBe(0);

    modem.isPowered = true;
    run(15);
    expect(receiver.getSignalsInBandwidth(modem).hasLock).toBe(true);
    expect(telemetry.isLinked()).toBe(true);
    expect(telemetry.frameCount).toBeGreaterThanOrEqual(10);

    // Off the carrier: the values stay on the screen and go stale
    receiver.state.modems[0] = { ...modem, frequency: 1450 as typeof modem.frequency };
    run(1);
    const frames = telemetry.frameCount;
    run(12);
    expect(telemetry.frameCount).toBe(frames);
    expect(telemetry.isStale).toBe(true);
  });
});
