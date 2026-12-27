import { describe, expect, it, vi } from 'vitest';
import { scenario17Data } from '../../src/campaigns/nats/scenario17';
import { skyBodies } from '../../src/cctv/sky-position';
import { ANTENNA_CONFIG_KEYS } from '../../src/equipment/antenna/antenna-config-keys';
import { AntennaCore } from '../../src/equipment/antenna/antenna-core';
import { SUN_RADIUS_DEG, solarFluxJy, sunSeparationDeg } from '../../src/weather/solar-noise';

vi.mock('../../src/simulation/simulation-manager', () => ({
  SimulationManager: { getInstance: vi.fn(() => ({ getSatByNoradId: vi.fn(), satellites: [], isDeveloperMode: false })), destroy: vi.fn() },
}));

const BOLTZMANN = 1.380649e-23;
const LIGHT = 299_792_458;
const RAD = Math.PI / 180;

class TestAntenna extends AntennaCore {
  protected override addListeners_(): void {}
  syncDomWithState(): void {}
  draw(): void {}
}

/** VT-01's 9 m dish, pointed at TIDEMARK-1 as in the mission */
function vt01(): AntennaCore {
  const antenna = new TestAntenna(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, {}, 1, 1);
  antenna.state.azimuth = 153.1 as never;
  antenna.state.elevation = 35.1 as never;

  return antenna;
}

const event = scenario17Data.settings.weatherEvents!.find((e) => e.id === 'tm1-sun-transit')!;

describe('solar flux', () => {
  it('returns the measured values and interpolates between them, and has no value outside them', () => {
    expect(solarFluxJy(4995e6)).toBeCloseTo(191e4, 0);
    expect(solarFluxJy(3.9125e9)! / 1e4).toBeCloseTo(179.4, 1);
    expect(solarFluxJy(200e6)).toBeUndefined();
    expect(solarFluxJy(20e9)).toBeUndefined();
  });

  it('makes the disc 56,000 K at the TM-1 carrier, the number in the mission text', () => {
    const wavelength = LIGHT / 3.9125e9;
    const discSr = Math.PI * (SUN_RADIUS_DEG * RAD) ** 2;
    const kelvin = (solarFluxJy(3.9125e9)! * 1e-26 * wavelength ** 2) / (2 * BOLTZMANN * discSr);
    expect(Math.round(kelvin / 1000)).toBe(56);
  });
});

describe('S17 sun transit at VT-01', () => {
  it('peaks at the dB the event tells, and matches a separate Gaussian-beam calculation', () => {
    const rise = vt01().solarNoiseRiseDb(event.closestApproachDeg!);
    expect(Math.round(rise)).toBe(event.linkMarginDegradation);
    // 20.09 dB: 179.4 sfu, 50.15 dBi, 0.541 deg beam, 0.437 dB feed, 89.5 K system, disc integrated by Monte Carlo
    expect(rise).toBeCloseTo(20.09, 1);
  });

  it('takes the carrier under the demod threshold for the window on the prediction sheet', () => {
    const antenna = vt01();
    const start = event.earliestStartTime!;
    const lost: number[] = [];
    for (let s = 0; s <= event.duration; s++) {
      if (antenna.solarNoiseRiseDb(sunSeparationDeg(s - event.duration / 2, event.closestApproachDeg!)) > 8.89) lost.push(start + s);
    }
    // Sheet: 10:32:30 to 10:37:30, from a 10:22:00 start
    expect(Math.abs(lost[0] - 630)).toBeLessThan(20);
    expect(Math.abs(lost[lost.length - 1] - 930)).toBeLessThan(20);
  });

  it('begins and ends with the Sun outside the main beam', () => {
    expect(vt01().solarNoiseRiseDb(sunSeparationDeg(event.duration / 2, event.closestApproachDeg!))).toBe(0);
  });

  it('has the time and closest approach of the real Sun on that date', () => {
    let best = { deg: 180, s: 0 };
    for (let s = 0; s <= 1800; s += 5) {
      const { sun } = skyBodies(44.5588, -72.5778, new Date(Date.UTC(2026, 2, 2, 15, 22, 0) + s * 1000));
      const cos = Math.sin(35.1 * RAD) * Math.sin(sun.elevation * RAD) + Math.cos(35.1 * RAD) * Math.cos(sun.elevation * RAD) * Math.cos((sun.azimuth - 153.1) * RAD);
      const deg = Math.acos(cos) / RAD;
      if (deg < best.deg) best = { deg, s };
    }
    expect(best.deg).toBeCloseTo(event.closestApproachDeg!, 1);
    expect(Math.abs(best.s - (event.earliestStartTime! + event.duration / 2))).toBeLessThan(15);
  });
});
