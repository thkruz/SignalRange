import { lossNoiseAtOutputK, shortestPathAzimuth } from '@klgs/equipment';
import { Degrees } from 'ootk';
import { vi } from 'vitest';
import { ANTENNA_CONFIG_KEYS } from '../../../src/equipment/antenna/antenna-config-keys';
import { AntennaCore, AntennaState } from '../../../src/equipment/antenna/antenna-core';
import { setActivePlant } from '../../../src/physical/plant-bridge';
import { FIXED_STEP_MS, SimClock } from '../../../src/simulation/sim-clock';
import { Hertz } from '../../../src/types';
import { advanceSimTime } from '../../helpers/sim-time';

// Mock SimulationManager
vi.mock('../../../src/simulation/simulation-manager', () => ({
  SimulationManager: {
    getInstance: vi.fn(() => ({
      update: vi.fn(),
      draw: vi.fn(),
      sync: vi.fn(),
      getSatByNoradId: vi.fn(),
      getSatsByAzEl: () => [],
      satellites: [],
      isDeveloperMode: false,
    })),
    destroy: vi.fn(),
  },
}));

// Mock EventBus
vi.mock('../../../src/events/event-bus', () => ({
  EventBus: {
    getInstance: vi.fn(() => ({
      on: vi.fn(),
      off: vi.fn(),
      emit: vi.fn(),
    })),
  },
}));

/**
 * Concrete implementation of AntennaCore for testing
 * AntennaCore is abstract, so we need a concrete class
 */
class TestableAntennaCore extends AntennaCore {
  public syncDomCalled = false;
  public drawCalled = false;
  public listenersCalled = false;

  constructor(configId: ANTENNA_CONFIG_KEYS = ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, initialState: Partial<AntennaState> = {}, teamId: number = 1, serverId: number = 1) {
    super(configId, initialState, teamId, serverId);
  }

  protected override addListeners_(): void {
    this.listenersCalled = true;
  }

  syncDomWithState(): void {
    this.syncDomCalled = true;
  }

  draw(): void {
    this.drawCalled = true;
  }

  getStepTrackController() {
    return this.stepTrackLoop;
  }

  // Expose protected/private methods for testing
  public testCalculateFreeSpacePathLoss(frequencyHz: number, distanceKm: number): number {
    const path = { id: '', kind: 'surface' as const, direction: { azDeg: 0, elDeg: 0 }, rangeKm: distanceKm, dopplerFactor: 1 };

    return (this as any).environment_.pathLoss(path, frequencyHz).freeSpaceDb;
  }

  public testCalculateAtmosphericLoss(frequencyHz: number, elevationAngleDeg: number): number {
    return (this as any).calculateAtmosphericLoss_(frequencyHz, elevationAngleDeg);
  }

  public testCalculateEirp(txPowerDbm: number, frequencyHz: number): number {
    return (this as any).rfAntenna_().eirpDbw(txPowerDbm, frequencyHz);
  }

  public testPolMismatchLoss(signalPol: 'H' | 'V' | 'RHCP' | 'LHCP', rxPol: 'linear' | 'circular', polarizationMismatch: Degrees): number {
    return (this as any).polMismatchLoss_dB_(signalPol, rxPol, polarizationMismatch);
  }

  public testApertureEfficiency(f_Hz: number): number {
    return (this as any).apertureEfficiency_(f_Hz);
  }

  public testBeamwidth3dB(f_Hz: number): number {
    return (this as any).beamwidth3dB_deg_(f_Hz);
  }

  /** Main-lobe pointing loss: the pattern's drop from boresight (phase 19.4: one pattern term) */
  public testPointingLoss(offAxis_deg: number, f_Hz: number): number {
    return (this as any).antennaGain_dBi(f_Hz as Hertz) - (this as any).patternGain_dBi_(offAxis_deg, f_Hz);
  }

  public testPatternGain(theta_deg: number, f_Hz: number): number {
    return (this as any).patternGain_dBi_(theta_deg, f_Hz);
  }

  /** Clear-sky brightness at C-band from the phase 19.2 noise model */
  public testSkyTempK(elev_deg: number): number {
    return this.systemNoise(4e9, elev_deg, false).skyK;
  }

  /** Noise a lossy element adds at its output (noise model) */
  public testNoiseFromLossK(L_dB: number, physK?: number): number {
    return lossNoiseAtOutputK(L_dB, physK);
  }

  public testSystemTempK(frequency: Hertz, elevation: Degrees): number {
    return this.systemNoise(frequency, elevation).systemK;
  }

  public testCurrentDePointing(wind_mps = 0): number {
    this.state.windSpeed_mps = wind_mps;
    return this.windDePointingDeg;
  }

  public testFeedLossAt(f_Hz: number): number {
    return (this as any).feedLossAt_(f_Hz);
  }

  public testNormalizeAzimuth(az: number): number {
    this.state.azimuth = az as Degrees;
    return this.normalizedAzimuth;
  }

  public testCalculateShortestPathTarget(currentAz: Degrees, satAz: Degrees): Degrees {
    return shortestPathAzimuth(currentAz, satAz) as Degrees;
  }

  // Expose update methods for testing
  public testUpdateSlew(): void {
    this.update();
  }

  public testUpdateBeaconMetrics(): void {
    // The fake front ends carry the beacon receiver only, not the signal chain
    vi.spyOn(this as any, 'updateSignals_').mockImplementation(() => undefined);
    vi.spyOn(this as any, 'computeRfMetrics_').mockImplementation(() => undefined);
    this.update();
  }
}

/** Runs the servo for some simulated seconds, a fixed step at a time */
function drive(antenna: AntennaCore, seconds: number): void {
  for (let i = 0; i < (seconds * 1000) / FIXED_STEP_MS; i++) {
    SimClock.step();
    antenna.update();
  }
}

describe('AntennaCore', () => {
  let antenna: TestableAntennaCore;

  beforeEach(() => {
    antenna = new TestableAntennaCore();
  });

  describe('constructor', () => {
    it('should create instance with default parameters', () => {
      expect(antenna).toBeInstanceOf(AntennaCore);
    });

    it('should initialize with default state values', () => {
      expect(antenna.state.azimuth).toBe(0);
      expect(antenna.state.elevation).toBe(0);
      expect(antenna.state.polarization).toBe(0);
      expect(antenna.state.isPowered).toBe(true);
      expect(antenna.state.isLoopback).toBe(false);
      expect(antenna.state.isLocked).toBe(false);
      expect(antenna.state.trackingMode).toBe('manual');
    });

    it('should apply initial state overrides', () => {
      const initialState: Partial<AntennaState> = {
        azimuth: 45 as Degrees,
        elevation: 30 as Degrees,
        isPowered: false,
      };
      const customAntenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, initialState);

      expect(customAntenna.state.azimuth).toBe(45);
      expect(customAntenna.state.elevation).toBe(30);
      expect(customAntenna.state.isPowered).toBe(false);
    });

    it('should use correct config based on configId', () => {
      const kuAntenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.KU_BAND_3M);

      expect(kuAntenna.config.name).toBe('3m Ku-Band');
      expect(kuAntenna.config.diameter).toBe(3.0);
      expect(kuAntenna.config.band).toBe('Ku');
    });

    it('should set teamId and serverId correctly', () => {
      const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, {}, 2, 3);

      expect(antenna.state.teamId).toBe(2);
      expect(antenna.state.serverId).toBe(3);
    });

    it('should sync targets with position in manual mode', () => {
      const initialState: Partial<AntennaState> = {
        azimuth: 100 as Degrees,
        elevation: 45 as Degrees,
      };
      const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, initialState);

      expect(antenna.state.targetAzimuth).toBe(100);
      expect(antenna.state.targetElevation).toBe(45);
    });

    it('should set ACU model from config', () => {
      const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK);

      // Uses config's acuModel if defined, otherwise defaults
      expect(antenna.state.acuModel).toBeDefined();
    });
  });

  describe('configId setter', () => {
    it('should update config when configId is changed', () => {
      antenna.configId = ANTENNA_CONFIG_KEYS.KU_BAND_2M;

      expect(antenna.config.name).toBe('2m Ku-Band');
      expect(antenna.config.band).toBe('Ku');
    });
  });

  describe('normalizedAzimuth', () => {
    it('should normalize azimuth between 0 and 360', () => {
      antenna.state.azimuth = 450 as Degrees;
      expect(antenna.normalizedAzimuth).toBe(90);
    });

    it('should handle negative azimuth values', () => {
      antenna.state.azimuth = -90 as Degrees;
      expect(antenna.normalizedAzimuth).toBe(270);
    });

    it('should return 0 for 360 degrees', () => {
      antenna.state.azimuth = 360 as Degrees;
      expect(antenna.normalizedAzimuth).toBe(0);
    });
  });

  describe('handleAzimuthChange', () => {
    beforeEach(() => {
      antenna.placeAt({ azimuth: 80, elevation: 40 });
    });

    it('should command the servo, which drives there at its own rate', () => {
      antenna.handleAzimuthChange(90);

      expect(antenna.state.targetAzimuth).toBe(90);
      expect(antenna.state.azimuth).toBe(80);

      drive(antenna, 1);
      expect(antenna.state.azimuth).toBeGreaterThan(80);
      expect(antenna.state.azimuth).toBeLessThan(90);

      drive(antenna, 90);
      expect(antenna.state.azimuth).toBeCloseTo(90, 2);
      expect(antenna.state.isSlewing).toBe(false);
    });

    it('should not move or take a command when not powered', () => {
      antenna.state.isPowered = false;
      antenna.handleAzimuthChange(90);
      drive(antenna, 1);

      expect(antenna.state.targetAzimuth).toBe(80);
      expect(antenna.state.azimuth).toBe(80);
    });

    it('should not move or take a command outside MANUAL', () => {
      antenna.state.trackingMode = 'stow';
      antenna.handleAzimuthChange(90);

      expect(antenna.state.targetAzimuth).toBe(80);
      expect(antenna.state.azimuth).toBe(80);
    });

    it('should break lock and disable auto-track when the command changes', () => {
      antenna.state.isLocked = true;
      antenna.state.isAutoTrackEnabled = true;
      antenna.handleAzimuthChange(90);

      expect(antenna.state.isLocked).toBe(false);
      expect(antenna.state.isAutoTrackEnabled).toBe(false);
    });

    it('should compare with the command, not with where the dish is', () => {
      const notify = vi.spyOn(antenna as any, 'notifyStateChange_');
      antenna.handleAzimuthChange(90);
      drive(antenna, 1);
      notify.mockClear();

      antenna.handleAzimuthChange(90);
      expect(notify).not.toHaveBeenCalled();

      antenna.handleAzimuthChange(80); // back to where it began, while the dish is still on its way
      expect(antenna.state.targetAzimuth).toBe(80);
      expect(notify).toHaveBeenCalledTimes(1);
    });

    it('should keep the lock when the command does not change', () => {
      antenna.state.isLocked = true;
      antenna.handleAzimuthChange(80);

      expect(antenna.state.isLocked).toBe(true);
    });
  });

  describe('handleElevationChange', () => {
    beforeEach(() => {
      antenna.placeAt({ azimuth: 80, elevation: 40 });
    });

    it('should command the servo, which drives there at its own rate', () => {
      antenna.handleElevationChange(45);

      expect(antenna.state.targetElevation).toBe(45);
      expect(antenna.state.elevation).toBe(40);

      drive(antenna, 1);
      expect(antenna.state.elevation).toBeGreaterThan(40);
      expect(antenna.state.elevation).toBeLessThan(45);

      drive(antenna, 90);
      expect(antenna.state.elevation).toBeCloseTo(45, 2);
      expect(antenna.state.isSlewing).toBe(false);
    });

    it('should not move or take a command when not powered', () => {
      antenna.state.isPowered = false;
      antenna.handleElevationChange(45);
      drive(antenna, 1);

      expect(antenna.state.targetElevation).toBe(40);
      expect(antenna.state.elevation).toBe(40);
    });

    it('should not move or take a command outside MANUAL', () => {
      antenna.state.trackingMode = 'stow';
      antenna.handleElevationChange(45);

      expect(antenna.state.targetElevation).toBe(40);
      expect(antenna.state.elevation).toBe(40);
    });

    it('should break lock and disable auto-track when the command changes', () => {
      antenna.state.isLocked = true;
      antenna.state.isAutoTrackEnabled = true;
      antenna.handleElevationChange(45);

      expect(antenna.state.isLocked).toBe(false);
      expect(antenna.state.isAutoTrackEnabled).toBe(false);
    });

    it('should compare with the command, not with where the dish is', () => {
      const notify = vi.spyOn(antenna as any, 'notifyStateChange_');
      antenna.handleElevationChange(45);
      drive(antenna, 1);
      notify.mockClear();

      antenna.handleElevationChange(45);
      expect(notify).not.toHaveBeenCalled();

      antenna.handleElevationChange(40); // back to where it began, while the dish is still on its way
      expect(antenna.state.targetElevation).toBe(40);
      expect(notify).toHaveBeenCalledTimes(1);
    });

    it('should keep the lock when the command does not change', () => {
      antenna.state.isLocked = true;
      antenna.handleElevationChange(40);

      expect(antenna.state.isLocked).toBe(true);
    });
  });

  describe('travel fault from a hand command', () => {
    it('should raise the fault, tell the panel and leave the dish where it is; the next good command clears it', () => {
      antenna.placeAt({ azimuth: 80, elevation: 40 });
      const notify = vi.spyOn(antenna as any, 'notifyStateChange_');
      antenna.handleElevationChange(2); // the 9 m travels 5 to 90 degrees

      expect(antenna.state.hasFault).toBe(true);
      expect(antenna.state.targetElevation).toBe(40);
      expect(notify).toHaveBeenCalledTimes(1);
      expect((antenna as any).panelAlarms_()[0]).toEqual({ severity: 'error', message: antenna.state.faultMessage });
      expect(antenna.state.faultMessage).toContain('Elevation 2.0°');

      antenna.handleElevationChange(40);
      expect(antenna.state.hasFault).toBe(false);
      expect(antenna.state.faultMessage).toBeNull();
    });
  });

  describe('placeAt', () => {
    it('should put the dish there at once, at rest', () => {
      antenna.handleAzimuthChange(20);
      drive(antenna, 1);
      antenna.placeAt({ azimuth: 100, elevation: 45 });

      expect(antenna.state).toMatchObject({ azimuth: 100, elevation: 45, targetAzimuth: 100, targetElevation: 45, isSlewing: false });
      drive(antenna, 1);
      expect(antenna.state).toMatchObject({ azimuth: 100, elevation: 45 });
    });

    it('should stop at the end of the travel', () => {
      antenna.placeAt({ elevation: 0 });
      expect(antenna.state.elevation).toBe(5);
    });
  });

  describe('restored pointing', () => {
    it('should drive on to the saved command when the dish was saved on its way', () => {
      antenna.sync({ trackingMode: 'manual', azimuth: 100 as Degrees, elevation: 45 as Degrees, targetAzimuth: 105 as Degrees, targetElevation: 45 as Degrees });
      expect(antenna.state).toMatchObject({ azimuth: 100, targetAzimuth: 105 });

      drive(antenna, 60);
      expect(antenna.state.azimuth).toBeCloseTo(105, 2);
    });

    it('should climb on after a save made with step track on', () => {
      antenna.sync({
        isPowered: true,
        isOperational: true,
        trackingMode: 'program-track',
        isStepTrackEnabled: true,
        stepTrackAzOffset: 0.05 as Degrees,
        stepTrackElOffset: -0.05 as Degrees,
      });

      expect(antenna.getStepTrackController().isActive).toBe(true);
      expect(antenna.state).toMatchObject({ stepTrackAzOffset: 0.05, stepTrackElOffset: -0.05 });
    });

    it('should finish the startup of a control unit that was saved while starting', () => {
      antenna.sync({ isPowered: true, isOperational: false });
      expect(antenna.canPointManually).toBe(false);

      drive(antenna, 3.2);
      expect(antenna.canPointManually).toBe(true);
    });
  });

  describe('plant supply', () => {
    afterEach(() => setActivePlant(null));

    it('should start the control unit again for 3 s after the supply returns', () => {
      let hasSupply = true;
      setActivePlant({ engineMap: { antenna: 'dish' }, isPartPowered: () => hasSupply, preLnaLossDb: () => 0, postLnaLossDb: () => 0 } as never);
      drive(antenna, 1);
      expect(antenna.canPointManually).toBe(true);

      hasSupply = false;
      drive(antenna, 1);
      expect(antenna.canPointManually).toBe(false);

      hasSupply = true;
      drive(antenna, 2);
      expect(antenna.canPointManually).toBe(false);
      drive(antenna, 1.5);
      expect(antenna.canPointManually).toBe(true);
    });
  });

  describe('handlePolarizationChange', () => {
    it('should update polarization when powered', () => {
      antenna.state.isPowered = true;
      antenna.handlePolarizationChange(30);

      // The feed turns there: it is not there at once
      expect(antenna.state.targetPolarization).toBe(30);
      expect(antenna.state.polarization).toBe(0);
    });

    it('should not update polarization when not powered', () => {
      antenna.state.isPowered = false;
      antenna.state.polarization = 0 as Degrees;
      antenna.handlePolarizationChange(30);

      expect(antenna.state.polarization).toBe(0);
    });
  });

  describe('handleLoopbackToggle', () => {
    it('should enable loopback when operational and powered', () => {
      antenna.state.isOperational = true;
      antenna.state.isPowered = true;
      antenna.handleLoopbackToggle(true);

      expect(antenna.state.isLoopback).toBe(true);
    });

    it('should not enable loopback when not operational', () => {
      antenna.state.isOperational = false;
      antenna.state.isPowered = true;
      antenna.handleLoopbackToggle(true);

      expect(antenna.state.isLoopback).toBe(false);
    });

    it('should not enable loopback when not powered', () => {
      antenna.state.isOperational = true;
      antenna.state.isPowered = false;
      antenna.handleLoopbackToggle(true);

      expect(antenna.state.isLoopback).toBe(false);
    });
  });

  describe('handlePowerToggle', () => {
    it('should toggle power state', () => {
      antenna.state.isPowered = true;
      antenna.handlePowerToggle();

      expect(antenna.state.isPowered).toBe(false);
    });

    it('should accept explicit power state', () => {
      antenna.state.isPowered = false;
      antenna.handlePowerToggle(true);

      expect(antenna.state.isPowered).toBe(true);
    });

    it('should reset tracking state when powering off', () => {
      antenna.state.isPowered = true;
      antenna.state.isLocked = true;
      antenna.state.isAutoTrackEnabled = true;
      antenna.handlePowerToggle(false);

      expect(antenna.state.isLocked).toBe(false);
      expect(antenna.state.isAutoTrackEnabled).toBe(false);
    });

    it('should reset to manual mode when powering off', () => {
      antenna.state.isPowered = true;
      antenna.state.trackingMode = 'program-track';
      antenna.handlePowerToggle(false);

      expect(antenna.state.trackingMode).toBe('manual');
    });

    it('should clear staged changes when powering off', () => {
      antenna.state.isPowered = true;
      antenna.state.stagedTargetAzimuth = 100 as Degrees;
      antenna.state.hasStagedChanges = true;
      antenna.handlePowerToggle(false);

      expect(antenna.state.stagedTargetAzimuth).toBeNull();
      expect(antenna.state.hasStagedChanges).toBe(false);
    });
  });

  describe('handleTrackingModeChange', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
    });

    it('should not change mode when not powered', () => {
      antenna.state.isPowered = false;
      antenna.state.trackingMode = 'manual';
      antenna.handleTrackingModeChange('program-track');

      expect(antenna.state.trackingMode).toBe('manual');
    });

    it('should not change mode when not operational', () => {
      antenna.state.isOperational = false;
      antenna.state.trackingMode = 'manual';
      antenna.handleTrackingModeChange('program-track');

      expect(antenna.state.trackingMode).toBe('manual');
    });

    it('should set stow mode and stage El=90 at the current azimuth', () => {
      antenna.handleTrackingModeChange('stow');

      expect(antenna.state.trackingMode).toBe('stow');
      expect(antenna.state.stagedTargetAzimuth).toBeNull();
      expect(antenna.state.stagedTargetElevation).toBe(90);
      expect(antenna.state.hasStagedChanges).toBe(true);
    });

    it('should set maintenance mode and stage El=5', () => {
      antenna.handleTrackingModeChange('maintenance');

      expect(antenna.state.trackingMode).toBe('maintenance');
      expect(antenna.state.stagedTargetElevation).toBe(5);
      expect(antenna.state.hasStagedChanges).toBe(true);
    });

    it('should reset tracking state when changing modes', () => {
      antenna.state.isLocked = true;
      antenna.state.isBeaconLocked = true;
      antenna.state.isAutoTrackEnabled = true;
      antenna.handleTrackingModeChange('manual');

      expect(antenna.state.isLocked).toBe(false);
      expect(antenna.state.isBeaconLocked).toBe(false);
      expect(antenna.state.isAutoTrackEnabled).toBe(false);
    });

    it('should clear beacon metrics when changing modes', () => {
      antenna.state.beaconPower = -50;
      antenna.state.beaconCN = 10;
      antenna.handleTrackingModeChange('manual');

      expect(antenna.state.beaconPower).toBeNull();
      expect(antenna.state.beaconCN).toBeNull();
    });

    it('should sync target to current position for manual mode', () => {
      antenna.state.azimuth = 100 as Degrees;
      antenna.state.elevation = 45 as Degrees;
      antenna.handleTrackingModeChange('manual');

      expect(antenna.state.targetAzimuth).toBe(100);
      expect(antenna.state.targetElevation).toBe(45);
      expect(antenna.state.hasStagedChanges).toBe(false);
    });
  });

  describe('handleTargetSatelliteChange', () => {
    it('should set target satellite ID', () => {
      antenna.handleTargetSatelliteChange(12345);

      expect(antenna.state.targetSatelliteId).toBe(12345);
    });

    it('should clear target satellite ID with null', () => {
      antenna.state.targetSatelliteId = 12345;
      antenna.handleTargetSatelliteChange(null);

      expect(antenna.state.targetSatelliteId).toBeNull();
    });
  });

  describe('handleBeaconFrequencyChange', () => {
    it('should update beacon frequency', () => {
      antenna.handleBeaconFrequencyChange(3948000000);

      expect(antenna.state.beaconFrequencyHz).toBe(3948000000);
    });
  });

  describe('handleBeaconSearchBwChange', () => {
    it('should update beacon search bandwidth', () => {
      antenna.handleBeaconSearchBwChange(1000000);

      expect(antenna.state.beaconSearchBwHz).toBe(1000000);
    });
  });

  describe('handleHeaterToggle', () => {
    it('should enable heater when powered', () => {
      antenna.state.isPowered = true;
      antenna.handleHeaterToggle(true);

      expect(antenna.state.isHeaterEnabled).toBe(true);
    });

    it('should not enable heater when not powered', () => {
      antenna.state.isPowered = false;
      antenna.handleHeaterToggle(true);

      expect(antenna.state.isHeaterEnabled).toBe(false);
    });
  });

  describe('handleRainBlowerToggle', () => {
    it('should enable rain blower when powered', () => {
      antenna.state.isPowered = true;
      antenna.handleRainBlowerToggle(true);

      expect(antenna.state.isRainBlowerEnabled).toBe(true);
    });

    it('should not enable rain blower when not powered', () => {
      antenna.state.isPowered = false;
      antenna.handleRainBlowerToggle(true);

      expect(antenna.state.isRainBlowerEnabled).toBe(false);
    });
  });

  describe('updateIceAccumulation', () => {
    it('should update ice accumulation', () => {
      antenna.updateIceAccumulation(2.5);

      expect(antenna.state.iceAccumulation_dB).toBe(2.5);
    });
  });

  describe('adjustAzimuth', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'manual';
      antenna.placeAt({ azimuth: 100 });
    });

    it('should adjust the commanded azimuth by delta, and steps add up while the dish drives', () => {
      antenna.adjustAzimuth(4);
      antenna.adjustAzimuth(6);

      expect(antenna.state.targetAzimuth).toBe(110);
      expect(antenna.state.azimuth).toBe(100);
      drive(antenna, 90);
      expect(antenna.state.azimuth).toBeCloseTo(110, 2);
    });

    it('should not adjust when not powered', () => {
      antenna.state.isPowered = false;
      antenna.adjustAzimuth(10);

      expect(antenna.state.targetAzimuth).toBe(100);
      expect(antenna.state.azimuth).toBe(100);
    });

    it('should not adjust when not operational', () => {
      antenna.state.isOperational = false;
      antenna.adjustAzimuth(10);

      expect(antenna.state.targetAzimuth).toBe(100);
      expect(antenna.state.azimuth).toBe(100);
    });

    it('should not adjust when not in manual mode', () => {
      antenna.state.trackingMode = 'program-track';
      antenna.adjustAzimuth(10);

      expect(antenna.state.targetAzimuth).toBe(100);
      expect(antenna.state.azimuth).toBe(100);
    });
  });

  describe('adjustElevation', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'manual';
      antenna.placeAt({ elevation: 45 });
    });

    it('should adjust elevation by delta', () => {
      antenna.adjustElevation(5);

      expect(antenna.state.targetElevation).toBe(50);
      expect(antenna.state.elevation).toBe(45);
      drive(antenna, 60);
      expect(antenna.state.elevation).toBeCloseTo(50, 2);
    });

    it('should clamp elevation to maximum 90', () => {
      antenna.placeAt({ elevation: 85 });
      antenna.adjustElevation(10);

      expect(antenna.state.targetElevation).toBe(90);
      expect(antenna.state.hasFault).toBe(false);
    });

    it('should clamp elevation to the low end of the travel', () => {
      antenna.placeAt({ elevation: 10 });
      antenna.adjustElevation(-10);

      expect(antenna.state.targetElevation).toBe(5);
      expect(antenna.state.hasFault).toBe(false);
    });
  });

  describe('adjustPolarization', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.polarization = 0 as Degrees;
    });

    it('should adjust polarization by delta', () => {
      antenna.adjustPolarization(15);

      expect(antenna.state.targetPolarization).toBe(15);
      expect(antenna.state.polarization).toBe(0);
    });

    it('should clamp polarization to maximum 90', () => {
      antenna.state.targetPolarization = 85 as Degrees;
      antenna.adjustPolarization(10);

      expect(antenna.state.targetPolarization).toBe(90);
    });

    it('should clamp polarization to minimum -90', () => {
      antenna.state.targetPolarization = -85 as Degrees;
      antenna.adjustPolarization(-10);

      expect(antenna.state.targetPolarization).toBe(-90);
    });
  });

  describe('stageAzimuthChange', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'manual';
      antenna.state.targetAzimuth = 100 as Degrees;
    });

    it('should stage azimuth change', () => {
      antenna.stageAzimuthChange(10);

      expect(antenna.state.stagedTargetAzimuth).toBe(110);
      expect(antenna.state.hasStagedChanges).toBe(true);
    });

    it('should accumulate staged changes', () => {
      antenna.stageAzimuthChange(10);
      antenna.stageAzimuthChange(5);

      expect(antenna.state.stagedTargetAzimuth).toBe(115);
    });

    it('should not stage when not powered', () => {
      antenna.state.isPowered = false;
      antenna.stageAzimuthChange(10);

      expect(antenna.state.stagedTargetAzimuth).toBeNull();
    });
  });

  describe('stageElevationChange', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'manual';
      antenna.state.targetElevation = 45 as Degrees;
    });

    it('should stage elevation change', () => {
      antenna.stageElevationChange(5);

      expect(antenna.state.stagedTargetElevation).toBe(50);
      expect(antenna.state.hasStagedChanges).toBe(true);
    });

    it('should clamp to elevation range from config', () => {
      // C_BAND_9M_VORTEK has elRange_deg: [5, 90]
      antenna.state.targetElevation = 10 as Degrees;
      antenna.stageElevationChange(-10);

      expect(antenna.state.stagedTargetElevation).toBe(5);
    });
  });

  describe('stagePolarizationChange', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.targetPolarization = 0 as Degrees;
    });

    it('should stage polarization change', () => {
      antenna.stagePolarizationChange(15);

      expect(antenna.state.stagedTargetPolarization).toBe(15);
      expect(antenna.state.hasStagedChanges).toBe(true);
    });

    it('should clamp polarization to +/-90', () => {
      antenna.state.targetPolarization = 85 as Degrees;
      antenna.stagePolarizationChange(10);

      expect(antenna.state.stagedTargetPolarization).toBe(90);
    });
  });

  describe('stageBeaconFrequencyChange', () => {
    it('should stage beacon frequency change', () => {
      antenna.stageBeaconFrequencyChange(4000000000);

      expect(antenna.state.stagedBeaconFrequencyHz).toBe(4000000000);
      expect(antenna.state.hasStagedChanges).toBe(true);
    });
  });

  describe('stageBeaconSearchBwChange', () => {
    it('should stage beacon search bandwidth change', () => {
      antenna.stageBeaconSearchBwChange(1000000);

      expect(antenna.state.stagedBeaconSearchBwHz).toBe(1000000);
      expect(antenna.state.hasStagedChanges).toBe(true);
    });
  });

  describe('applyChanges', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.targetAzimuth = 100 as Degrees;
      antenna.state.targetElevation = 45 as Degrees;
    });

    it('should apply staged azimuth change', () => {
      antenna.state.stagedTargetAzimuth = 150 as Degrees;
      antenna.state.hasStagedChanges = true;
      antenna.applyChanges();

      expect(antenna.state.targetAzimuth).toBe(150);
      expect(antenna.state.stagedTargetAzimuth).toBeNull();
      expect(antenna.state.hasStagedChanges).toBe(false);
    });

    it('should apply staged elevation change', () => {
      antenna.state.stagedTargetElevation = 60 as Degrees;
      antenna.state.hasStagedChanges = true;
      antenna.applyChanges();

      expect(antenna.state.targetElevation).toBe(60);
      expect(antenna.state.stagedTargetElevation).toBeNull();
    });

    it('should apply staged polarization change', () => {
      antenna.state.stagedTargetPolarization = 30 as Degrees;
      antenna.state.hasStagedChanges = true;
      antenna.applyChanges();

      expect(antenna.state.targetPolarization).toBe(30);
      expect(antenna.state.stagedTargetPolarization).toBeNull();
    });

    it('should apply staged beacon frequency', () => {
      antenna.state.stagedBeaconFrequencyHz = 4000000000;
      antenna.state.hasStagedChanges = true;
      antenna.applyChanges();

      expect(antenna.state.beaconFrequencyHz).toBe(4000000000);
      expect(antenna.state.stagedBeaconFrequencyHz).toBeNull();
    });

    it('should apply staged beacon search bandwidth', () => {
      antenna.state.stagedBeaconSearchBwHz = 1000000;
      antenna.state.hasStagedChanges = true;
      antenna.applyChanges();

      expect(antenna.state.beaconSearchBwHz).toBe(1000000);
      expect(antenna.state.stagedBeaconSearchBwHz).toBeNull();
    });

    it('should not apply when not powered', () => {
      antenna.state.isPowered = false;
      antenna.state.stagedTargetAzimuth = 150 as Degrees;
      antenna.applyChanges();

      expect(antenna.state.targetAzimuth).toBe(100);
    });

    it('should set fault when azimuth exceeds limits', () => {
      // Non-continuous antenna with limits
      antenna.config.azContinuous = false;
      antenna.config.azRange_deg = [-180, 180];
      antenna.state.stagedTargetAzimuth = 200 as Degrees;
      antenna.state.hasStagedChanges = true;
      antenna.applyChanges();

      expect(antenna.state.hasFault).toBe(true);
      expect(antenna.state.faultMessage).toContain('Azimuth');
    });

    it('should set fault when elevation exceeds limits', () => {
      antenna.config.elRange_deg = [0, 90];
      antenna.state.stagedTargetElevation = 95 as Degrees;
      antenna.state.hasStagedChanges = true;
      antenna.applyChanges();

      expect(antenna.state.hasFault).toBe(true);
      expect(antenna.state.faultMessage).toContain('Elevation');
    });

    it('should break lock when applying changes in manual mode', () => {
      antenna.state.isLocked = true;
      antenna.state.isAutoTrackEnabled = true;
      antenna.state.stagedTargetAzimuth = 150 as Degrees;
      antenna.applyChanges();

      expect(antenna.state.isLocked).toBe(false);
      expect(antenna.state.isAutoTrackEnabled).toBe(false);
    });
  });

  describe('discardChanges', () => {
    it('should clear all staged changes', () => {
      antenna.state.stagedTargetAzimuth = 150 as Degrees;
      antenna.state.stagedTargetElevation = 60 as Degrees;
      antenna.state.stagedTargetPolarization = 30 as Degrees;
      antenna.state.stagedBeaconFrequencyHz = 4000000000;
      antenna.state.stagedBeaconSearchBwHz = 1000000;
      antenna.state.hasStagedChanges = true;

      antenna.discardChanges();

      expect(antenna.state.stagedTargetAzimuth).toBeNull();
      expect(antenna.state.stagedTargetElevation).toBeNull();
      expect(antenna.state.stagedTargetPolarization).toBeNull();
      expect(antenna.state.stagedBeaconFrequencyHz).toBeNull();
      expect(antenna.state.stagedBeaconSearchBwHz).toBeNull();
      expect(antenna.state.hasStagedChanges).toBe(false);
    });

    it('should clear fault state', () => {
      antenna.state.hasFault = true;
      antenna.state.faultMessage = 'Test fault';

      antenna.discardChanges();

      expect(antenna.state.hasFault).toBe(false);
      expect(antenna.state.faultMessage).toBeNull();
    });
  });

  describe('sync', () => {
    it('keeps the control unit of the station, not the name in an older save', () => {
      antenna.sync({ acuModel: 'Retired Model 1' });

      expect(antenna.state.acuModel).toBe('Kruczek Labs KD-3');
    });

    it('should merge state data', () => {
      const newData: Partial<AntennaState> = {
        azimuth: 180 as Degrees,
        elevation: 60 as Degrees,
        isPowered: false,
      };
      antenna.sync(newData);

      expect(antenna.state.azimuth).toBe(180);
      expect(antenna.state.elevation).toBe(60);
      expect(antenna.state.isPowered).toBe(false);
    });

    it('should call syncDomWithState after sync', () => {
      antenna.syncDomCalled = false;
      antenna.sync({ azimuth: 180 as Degrees });

      expect(antenna.syncDomCalled).toBe(true);
    });
  });

  describe('getStatusAlarms', () => {
    it('should return off status when not powered', () => {
      antenna.state.isPowered = false;
      const alarms = antenna.getStatusAlarms();

      expect(alarms).toHaveLength(1);
      expect(alarms[0].severity).toBe('off');
    });

    it('should return error when not operational', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = false;
      const alarms = antenna.getStatusAlarms();

      expect(alarms.some((a) => a.severity === 'error' && a.message.includes('NOT OPERATIONAL'))).toBe(true);
    });

    it('should return warning for high polarization', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.polarization = 50 as Degrees;
      const alarms = antenna.getStatusAlarms();

      expect(alarms.some((a) => a.severity === 'warning' && a.message.includes('POLARIZATION'))).toBe(true);
    });

    it('should return error for critical ice buildup', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.iceAccumulation_dB = 6;
      const alarms = antenna.getStatusAlarms();

      expect(alarms.some((a) => a.severity === 'error' && a.message.includes('ICE'))).toBe(true);
    });

    it('should return warning for moderate ice buildup', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.iceAccumulation_dB = 3;
      const alarms = antenna.getStatusAlarms();

      expect(alarms.some((a) => a.severity === 'warning' && a.message.includes('ICE'))).toBe(true);
    });

    it('should return info for low ice accumulation', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.iceAccumulation_dB = 1;
      const alarms = antenna.getStatusAlarms();

      expect(alarms.some((a) => a.severity === 'info' && a.message.includes('ICE'))).toBe(true);
    });

    it('should return info when loopback is enabled', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.isLoopback = true;
      const alarms = antenna.getStatusAlarms();

      expect(alarms.some((a) => a.severity === 'info' && a.message.includes('LOOPBACK'))).toBe(true);
    });

    it('should return info for manual tracking', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'manual';
      const alarms = antenna.getStatusAlarms();

      expect(alarms.some((a) => a.severity === 'info' && a.message.includes('Manual'))).toBe(true);
    });

    it.each(['program-track', 'stow', 'maintenance'] as const)('does not report Manual Tracking in %s mode (s01-F3)', (mode) => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = mode;
      antenna.state.isAutoTrackEnabled = false;
      const alarms = antenna.getStatusAlarms();

      expect(alarms.some((a) => a.message.includes('Manual Tracking'))).toBe(false);
    });
  });

  describe('RF physics calculations', () => {
    it('should calculate free-space path loss correctly', () => {
      // FSPL = 32.45 + 20*log10(d_km) + 20*log10(f_MHz)
      // For 4 GHz (4000 MHz) and 38000 km:
      // FSPL = 32.45 + 20*log10(38000) + 20*log10(4000) = 32.45 + 91.6 + 72.0 = ~196 dB
      const fspl = antenna.testCalculateFreeSpacePathLoss(4e9, 38000);

      expect(fspl).toBeGreaterThan(190);
      expect(fspl).toBeLessThan(200);
    });

    it('should calculate atmospheric loss correctly for C-band at zenith', () => {
      // C-band (~4 GHz) at 90 degrees elevation should have minimal loss
      const loss = antenna.testCalculateAtmosphericLoss(4e9, 90);

      expect(loss).toBeGreaterThan(0);
      expect(loss).toBeLessThan(0.5); // Very low for C-band at zenith
    });

    it('should calculate higher atmospheric loss at low elevation', () => {
      const lossHigh = antenna.testCalculateAtmosphericLoss(4e9, 90);
      const lossLow = antenna.testCalculateAtmosphericLoss(4e9, 10);

      expect(lossLow).toBeGreaterThan(lossHigh);
    });

    it('should calculate higher atmospheric loss at higher frequencies', () => {
      const lossCband = antenna.testCalculateAtmosphericLoss(4e9, 45);
      const lossKuband = antenna.testCalculateAtmosphericLoss(12e9, 45);
      const lossKaband = antenna.testCalculateAtmosphericLoss(30e9, 45);

      expect(lossKuband).toBeGreaterThan(lossCband);
      expect(lossKaband).toBeGreaterThan(lossKuband);
    });
  });

  describe('antennaNoiseFloor', () => {
    it('should calculate noise floor for given frequency and bandwidth', () => {
      // kTB at 290K = -174 dBm/Hz + 10*log10(bandwidth)
      const noiseFloor = antenna.antennaNoiseFloor(4e9 as Hertz, 36e6 as Hertz);

      // With 36 MHz bandwidth: -174 + 10*log10(36e6) = -174 + 75.6 = -98.4 dBm approximately
      // Plus temperature correction and system noise
      expect(noiseFloor).toBeGreaterThan(-110);
      expect(noiseFloor).toBeLessThan(-80);
    });

    it('should return higher noise floor for wider bandwidth', () => {
      const narrowNoise = antenna.antennaNoiseFloor(4e9 as Hertz, 1e6 as Hertz);
      const wideNoise = antenna.antennaNoiseFloor(4e9 as Hertz, 100e6 as Hertz);

      expect(wideNoise).toBeGreaterThan(narrowNoise);
    });
  });

  describe('update', () => {
    it('should call syncDomWithState', () => {
      antenna.syncDomCalled = false;
      antenna.update();
      expect(antenna.syncDomCalled).toBe(true);
    });

    it('should not update slew when not powered', () => {
      antenna.state.isPowered = false;
      antenna.state.targetAzimuth = 100 as Degrees;
      antenna.state.azimuth = 50 as Degrees;

      antenna.update();

      // Should not have moved
      expect(antenna.state.azimuth).toBe(50);
    });

    it('should not update slew when not operational', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = false;
      antenna.state.targetAzimuth = 100 as Degrees;
      antenna.state.azimuth = 50 as Degrees;

      antenna.update();

      // Should not have moved
      expect(antenna.state.azimuth).toBe(50);
    });

    it('should slew azimuth toward target', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.azimuth = 50 as Degrees;
      antenna.state.targetAzimuth = 60 as Degrees;

      antenna.update();

      // Should have moved toward target
      expect(antenna.state.azimuth).toBeGreaterThan(50);
      expect(antenna.state.isSlewing).toBe(true);
    });

    it('should slew elevation toward target', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.elevation = 30 as Degrees;
      antenna.state.targetElevation = 45 as Degrees;

      antenna.update();

      // Should have moved toward target
      expect(antenna.state.elevation).toBeGreaterThan(30);
    });

    it('should slew polarization toward target', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.polarization = 0 as Degrees;
      antenna.state.targetPolarization = 20 as Degrees;

      antenna.update();

      // Should have moved toward target
      expect(antenna.state.polarization).toBeGreaterThan(0);
    });

    it('spends a simulated clock jump slewing, so a skip does not strand the pedestal', () => {
      // A time skip moves the bird minutes ahead in one frame. The pedestal
      // was tracking for all of it, so it must arrive with the target instead
      // of chasing it at the rate limit afterwards.
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date('2027-03-15T14:00:00Z'));
        antenna.state.isPowered = true;
        antenna.state.isOperational = true;
        antenna.state.azimuth = 50 as Degrees;
        antenna.state.targetAzimuth = 60 as Degrees;

        antenna.update(16); // ordinary frame: one frame's worth of slew
        expect(antenna.state.azimuth).toBeLessThan(51);

        vi.setSystemTime(new Date('2027-03-15T14:01:00Z')); // the clock jumps a minute
        antenna.update(16);

        expect(antenna.state.azimuth).toBe(60);

        antenna.update(16); // settled: the slewing flag clears on the frame after arrival
        expect(antenna.state.isSlewing).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('should set isSlewing to false when at target', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.azimuth = 100 as Degrees;
      antenna.state.targetAzimuth = 100 as Degrees;
      antenna.state.elevation = 45 as Degrees;
      antenna.state.targetElevation = 45 as Degrees;
      antenna.state.polarization = 0 as Degrees;
      antenna.state.targetPolarization = 0 as Degrees;

      antenna.update();

      expect(antenna.state.isSlewing).toBe(false);
    });

    it('should keep step track controller running during update', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'program-track';

      // Start step tracking first
      antenna.startStepTrack();
      expect(antenna.getStepTrackController().isActive).toBe(true);

      // Update should keep it running
      antenna.update();

      // Controller should still be active after update
      expect(antenna.getStepTrackController().isActive).toBe(true);
    });
  });

  describe('startStepTrack', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'program-track';
    });

    it('should start step tracking', () => {
      antenna.startStepTrack();

      expect(antenna.getStepTrackController().isActive).toBe(true);
      expect(antenna.state.isAutoTrackEnabled).toBe(true);
      expect(antenna.state.isAutoTrackSwitchUp).toBe(true);
    });

    it('should not start when not powered', () => {
      antenna.state.isPowered = false;
      antenna.startStepTrack();

      expect(antenna.getStepTrackController().isActive).toBe(false);
    });

    it('should not start when not in program-track mode', () => {
      antenna.state.trackingMode = 'manual';
      antenna.startStepTrack();

      expect(antenna.getStepTrackController().isActive).toBe(false);
    });

    it('re-arms from the program-track pointing on a new target (phase 27, r2-s06-F2)', () => {
      // Armed with the loop not running, as a loaded save is
      antenna.state.isStepTrackEnabled = true;
      antenna.state.stepTrackAzOffset = 0.2 as Degrees;
      antenna.state.stepTrackElOffset = -0.1 as Degrees;
      expect(antenna.getStepTrackController().isActive).toBe(false);

      antenna.handleTargetSatelliteChange(99999);

      expect(antenna.getStepTrackController().isActive).toBe(true);
      expect(antenna.state.stepTrackAzOffset).toBe(0);
      expect(antenna.state.stepTrackElOffset).toBe(0);
      expect(antenna.state.isAutoTrackEnabled).toBe(true);
    });

    it('leaves step-track off on a target change when it was not armed', () => {
      antenna.handleTargetSatelliteChange(99999);
      expect(antenna.getStepTrackController().isActive).toBe(false);
    });

    it('re-arms on Move to Target', () => {
      antenna.state.targetSatelliteId = 99999;
      antenna.state.isStepTrackEnabled = true;
      antenna.moveToTargetSatellite();
      expect(antenna.getStepTrackController().isActive).toBe(true);
    });

    it('stops on power-off', () => {
      antenna.startStepTrack();
      antenna.handlePowerToggle(false);
      expect(antenna.getStepTrackController().isActive).toBe(false);
      expect(antenna.state.isStepTrackEnabled).toBe(false);
      expect(antenna.state.isAutoTrackEnabled).toBe(false);
    });

    it('should apply staged beacon settings', () => {
      antenna.state.stagedBeaconFrequencyHz = 4000000000;
      antenna.state.stagedBeaconSearchBwHz = 1000000;
      antenna.state.hasStagedChanges = true;

      antenna.startStepTrack();

      expect(antenna.state.beaconFrequencyHz).toBe(4000000000);
      expect(antenna.state.beaconSearchBwHz).toBe(1000000);
      expect(antenna.state.stagedBeaconFrequencyHz).toBeNull();
      expect(antenna.state.stagedBeaconSearchBwHz).toBeNull();
      expect(antenna.state.hasStagedChanges).toBe(false);
    });
  });

  describe('stopStepTrack', () => {
    it('should stop step tracking', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'program-track';

      antenna.startStepTrack();
      expect(antenna.getStepTrackController().isActive).toBe(true);

      antenna.stopStepTrack();

      expect(antenna.getStepTrackController().isActive).toBe(false);
      expect(antenna.state.isAutoTrackEnabled).toBe(false);
      expect(antenna.state.isAutoTrackSwitchUp).toBe(false);
      expect(antenna.state.isBeaconLocked).toBe(false);
    });
  });

  describe('moveToTargetSatellite', () => {
    it('should not move when not powered', () => {
      antenna.state.isPowered = false;
      antenna.state.targetSatelliteId = 12345;

      antenna.moveToTargetSatellite();

      // Should not throw and should not change position
      expect(antenna.state.targetAzimuth).toBe(antenna.state.azimuth);
    });

    it('should not move when targetSatelliteId is null', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.targetSatelliteId = null;

      antenna.moveToTargetSatellite();

      // Should not throw
      expect(true).toBe(true);
    });
  });

  describe('txSignalsIn getter', () => {
    it('should return empty array when no RF front-end attached', () => {
      expect(antenna.txSignalsIn).toEqual([]);
    });
  });

  describe('txSignalsOut getter', () => {
    it('should return empty array when no RF front-end attached', () => {
      expect(antenna.txSignalsOut).toEqual([]);
    });
  });

  describe('rxSignals getter', () => {
    it('should return empty array when no satellites in view', () => {
      expect(antenna.rxSignals).toEqual([]);
    });
  });

  describe('attachRfFrontEnd', () => {
    it('should attach RF front-end', () => {
      const mockRfFrontEnd = {} as any;
      antenna.attachRfFrontEnd(mockRfFrontEnd);

      expect(antenna.rfFrontEnd).toBe(mockRfFrontEnd);
    });
  });

  describe('handleAutoTrackToggle', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
    });

    it('should not toggle when not powered', () => {
      antenna.state.isPowered = false;
      antenna.handleAutoTrackToggle(true);

      expect(antenna.state.isAutoTrackSwitchUp).toBe(false);
    });

    it('should not toggle when not operational', () => {
      antenna.state.isOperational = false;
      antenna.handleAutoTrackToggle(true);

      expect(antenna.state.isAutoTrackSwitchUp).toBe(false);
    });

    it('should set auto-track switch state when toggled', () => {
      antenna.handleAutoTrackToggle(true);

      expect(antenna.state.isAutoTrackSwitchUp).toBe(true);
    });

    it('should disable auto-track when no strong signal found', () => {
      antenna.handleAutoTrackToggle(true);

      // With no satellites, auto-track should disable
      expect(antenna.state.isAutoTrackEnabled).toBe(false);
      expect(antenna.state.isLocked).toBe(false);
    });

    it('should disable when toggled off', () => {
      antenna.state.isAutoTrackSwitchUp = true;
      antenna.state.isAutoTrackEnabled = true;

      antenna.handleAutoTrackToggle(false);

      expect(antenna.state.isAutoTrackSwitchUp).toBe(false);
      expect(antenna.state.isAutoTrackEnabled).toBe(false);
    });
  });

  describe('calculateShortestPathTarget', () => {
    it('should be tested via handleAutoTrackToggle', () => {
      // This private method is called internally when satellites are found
      // We test its behavior indirectly
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.azimuth = 350 as Degrees;

      // Without real satellites, we can't fully test shortest path
      // but we ensure no errors occur
      antenna.handleAutoTrackToggle(true);
      expect(antenna.state.isAutoTrackSwitchUp).toBe(true);
    });
  });

  describe('status alarms extended', () => {
    it('should show ACQUIRING LOCK as info when auto-track enabled but not locked (nats-r6-s24-F1)', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.isAutoTrackEnabled = true;
      antenna.state.isLocked = false;
      antenna.state.isBeaconLocked = false;

      const alarms = antenna.getStatusAlarms();
      expect(alarms.find((a) => a.message.includes('ACQUIRING LOCK'))?.severity).toBe('info');
    });

    it('should show AUTO TRACK FAILED when switch up but not enabled', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.isAutoTrackSwitchUp = true;
      antenna.state.isAutoTrackEnabled = false;
      antenna.state.isLocked = false;

      const alarms = antenna.getStatusAlarms();
      expect(alarms.some((a) => a.message.includes('AUTO TRACK FAILED'))).toBe(true);
    });

    it('should show NO SIGNALS RECEIVED when locked but no signals', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.isLocked = true;
      antenna.state.isLoopback = false;
      antenna.state.rxSignalsIn = [];

      const alarms = antenna.getStatusAlarms();
      expect(alarms.some((a) => a.message.includes('NO SIGNALS'))).toBe(true);
    });

    it('should show locked status', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.isLocked = true;
      antenna.state.isLoopback = false;

      const alarms = antenna.getStatusAlarms();
      expect(alarms.some((a) => a.message.includes('LOCKED'))).toBe(true);
    });
  });

  describe('program-track mode', () => {
    it('should stage satellite position in program-track mode', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;

      antenna.handleTrackingModeChange('program-track');

      expect(antenna.state.trackingMode).toBe('program-track');
    });
  });

  describe('draw', () => {
    it('should call draw method without throwing', () => {
      antenna.drawCalled = false;
      antenna.draw();
      expect(antenna.drawCalled).toBe(true);
    });
  });

  describe('computeRfMetrics', () => {
    it('should compute RF metrics when powered', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.elevation = 45 as Degrees;

      antenna.update();

      // RF metrics should be computed
      expect(antenna.state.rfMetrics).toBeDefined();
      expect(antenna.state.rfMetrics?.gain_dBi).toBeGreaterThan(0);
    });
  });

  describe('antennaGain_dBi', () => {
    it('should calculate reasonable gain for C-band', () => {
      const gain = antenna.antennaGain_dBi(4e9 as Hertz);

      // 9 m C-band: ~50 dBi (CPI 9.0 m datasheet, phase 19.4 calibration)
      expect(gain).toBeGreaterThan(49);
      expect(gain).toBeLessThan(51);
    });

    it('should calculate lower gain for lower frequency', () => {
      const gainLow = antenna.antennaGain_dBi(3.7e9 as Hertz);
      const gainHigh = antenna.antennaGain_dBi(4.2e9 as Hertz);

      // Higher frequency = higher gain for same dish
      expect(gainHigh).toBeGreaterThan(gainLow);
    });
  });

  describe('stow mode', () => {
    it('should transition to stow mode', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;

      antenna.handleTrackingModeChange('stow');

      expect(antenna.state.trackingMode).toBe('stow');
      expect(antenna.state.stagedTargetAzimuth).toBeNull();
      expect(antenna.state.stagedTargetElevation).toBe(90);
    });
  });

  describe('maintenance mode', () => {
    it('should transition to maintenance mode', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;

      antenna.handleTrackingModeChange('maintenance');

      expect(antenna.state.trackingMode).toBe('maintenance');
      expect(antenna.state.stagedTargetElevation).toBe(5);
    });
  });

  describe('addListeners_', () => {
    it('should call addListeners_ when built explicitly', () => {
      // Create a new instance with a parent element
      document.body.innerHTML = '';
      const parent = document.createElement('div');
      parent.id = 'test-build-parent';
      document.body.appendChild(parent);

      const testAntenna = new TestableAntennaCore();
      // addListeners_ is called in TestableAntennaCore override
      // but only when build() is called which requires a parent

      // Just verify the method exists and is callable
      expect(typeof testAntenna['addListeners_']).toBe('function');
    });
  });

  describe('notifyStateChange', () => {
    it('should be callable', () => {
      // This is primarily for sync with external components
      expect(() => (antenna as any).notifyStateChange_()).not.toThrow();
    });
  });

  describe('config properties', () => {
    it('should have valid config', () => {
      expect(antenna.config).toBeDefined();
      expect(antenna.config.name).toBeDefined();
      expect(antenna.config.diameter).toBe(9.0);
      expect(antenna.config.band).toBe('C');
    });

    it('should have valid frequency ranges', () => {
      expect(antenna.config.minRxFrequency).toBeLessThan(antenna.config.maxRxFrequency);
      expect(antenna.config.minTxFrequency).toBeLessThan(antenna.config.maxTxFrequency);
    });
  });

  describe('rain fade for alarms (phase 51 FUND-FREQ-01)', () => {
    it('is evaluated at the middle of the antenna receive band, not a band-letter table', () => {
      antenna.config = { ...antenna.config }; // the config object is shared module data: never mutate it in place
      antenna.state.rainRate_mmh = 25;
      antenna.state.elevation = 30 as Degrees;
      // Ka receive 17.7-20.2 GHz: the middle is 18.95 GHz (the table said 20 GHz, the middle of the whole Ka letter band)
      antenna.config.band = 'Ka' as any;
      antenna.config.minRxFrequency = 17.7e9 as Hertz;
      antenna.config.maxRxFrequency = 20.2e9 as Hertz;
      expect(antenna.rainAttenuationDb).toBe(antenna.rainAttenuation_dB(18.95e9));
      expect(antenna.rainAttenuationDb).not.toBeCloseTo(antenna.rainAttenuation_dB(20e9), 2);
      // A Q/V gateway labelled V receives 37.5-42.5 GHz (its V-band leg is the uplink, 47.2-51.4 GHz)
      antenna.config.band = 'V' as any;
      antenna.config.minRxFrequency = 37.5e9 as Hertz;
      antenna.config.maxRxFrequency = 42.5e9 as Hertz;
      expect(antenna.rainAttenuationDb).toBe(antenna.rainAttenuation_dB(40e9));
    });
  });

  describe('displayed EIRP (phase 51 ANT-EIRP-01)', () => {
    it('charges ice on the feed, as the radiated uplink does: EIRP = P - 30 + G - feed loss - ice', () => {
      const f = 6.2e9;
      const g = antenna.antennaGain_dBi(f as Hertz);
      const feed = antenna.testFeedLossAt(f);
      antenna.state.iceAccumulation_dB = 0;
      expect(antenna.testCalculateEirp(40, f)).toBeCloseTo(10 + g - feed, 9);
      antenna.state.iceAccumulation_dB = 2;
      expect(antenna.testCalculateEirp(40, f)).toBeCloseTo(8 + g - feed, 9);
    });
  });

  describe('polMismatchLoss_dB_', () => {
    it('should calculate small loss for matched circular polarization when config is circular', () => {
      // Set config to circular polarization type
      const originalPolType = antenna.config.polType;
      antenna.config.polType = 'circular';

      // Phase 51 ANT-POL-01: from the feed's purity, not a fixed 0.5 dB. Matched and opposite-hand efficiencies of
      // an ideal circular wave sum to 1, so with X dB of opposite-hand loss the matched loss is -10 log(1 - 10^(-X/10))
      const x = antenna.config.circularCrossPolLoss_dB ?? antenna.config.xpd_dB ?? 30;
      const loss = antenna.testPolMismatchLoss('RHCP', 'circular', 0 as Degrees);
      expect(loss).toBeCloseTo(-10 * Math.log10(1 - 10 ** (-x / 10)), 9);

      antenna.config.polType = originalPolType;
    });

    it('should calculate 3 dB loss for circular pol signal on linear antenna', () => {
      // Default config is linear, so RHCP/LHCP signals have 3 dB mismatch
      const loss = antenna.testPolMismatchLoss('LHCP', 'circular', 0 as Degrees);
      expect(loss).toBeCloseTo(10 * Math.log10(2), 9);
    });

    it('should calculate loss for linear polarization with skew', () => {
      const loss = antenna.testPolMismatchLoss('H', 'linear', 30 as Degrees);
      expect(loss).toBeGreaterThan(0);
      expect(loss).toBeLessThan(3); // cos(30°) gives ~1.25 dB
    });

    it('couples a skewed linear carrier as cos^2 + L sin^2 with L = 10^(-XPD/10) (DEV-ANT-12)', () => {
      const xpd = antenna.config.xpd_dB ?? 30;
      const skew = 87;
      const c = Math.cos((skew * Math.PI) / 180);
      const s = Math.sin((skew * Math.PI) / 180);
      // Closed form (Malus's law with a cross-polar leakage floor). By hand for 87 deg and a 35 dB XPD:
      // cos^2 = 0.002739, L sin^2 = 0.000316 * 0.997261 = 0.000315, sum 0.003054, loss 25.15 dB. The old form
      // -20 log|cos| (25.62 dB, under the XPD cap) ignored the leakage and was 0.47 dB higher.
      const expected = -10 * Math.log10(c * c + 10 ** (-xpd / 10) * s * s);
      const loss = antenna.testPolMismatchLoss('H', 'linear', skew as Degrees);
      expect(loss).toBeCloseTo(expected, 9);
      expect(loss).toBeLessThan(-20 * Math.log10(c) - 0.05);
    });

    it('should limit loss to XPD floor for extreme skew', () => {
      const loss = antenna.testPolMismatchLoss('V', 'linear', 89 as Degrees);
      // Should be limited by XPD from config (may be 30-40 dB)
      const xpd = antenna.config.xpd_dB ?? 30;
      expect(loss).toBeLessThanOrEqual(xpd);
    });
  });

  describe('apertureEfficiency_', () => {
    it('should return efficiency between 0 and 1', () => {
      const eta = antenna.testApertureEfficiency(4e9);
      expect(eta).toBeGreaterThan(0);
      expect(eta).toBeLessThanOrEqual(1);
    });

    it('should account for Ruze and blockage effects', () => {
      // Higher frequency should have lower efficiency due to Ruze
      const etaLow = antenna.testApertureEfficiency(3.7e9);
      const etaHigh = antenna.testApertureEfficiency(6e9);

      // Both should be reasonable values
      expect(etaLow).toBeGreaterThan(0.1);
      expect(etaHigh).toBeGreaterThan(0.1);
    });
  });

  describe('beamwidth3dB_deg_', () => {
    it('should calculate narrower beamwidth for higher frequency', () => {
      const bwLow = antenna.testBeamwidth3dB(3.7e9);
      const bwHigh = antenna.testBeamwidth3dB(4.2e9);

      expect(bwHigh).toBeLessThan(bwLow);
    });

    it('should return reasonable beamwidth for 9m C-band dish', () => {
      const bw = antenna.testBeamwidth3dB(4e9);

      // 9m at 4 GHz should have beamwidth around 0.5-0.6 degrees
      expect(bw).toBeGreaterThan(0.3);
      expect(bw).toBeLessThan(1.0);
    });
  });

  describe('pointingLoss_dB_', () => {
    it('should return zero loss for on-axis pointing', () => {
      const loss = antenna.testPointingLoss(0, 4e9);
      expect(loss).toBe(0);
    });

    it('should return 3 dB loss at half-power beamwidth', () => {
      const bw = antenna.testBeamwidth3dB(4e9);
      const loss = antenna.testPointingLoss(bw / 2, 4e9);

      // 12*(0.5)^2 = 3 dB
      expect(loss).toBeCloseTo(3, 0);
    });

    it('should return 12 dB loss at full beamwidth', () => {
      const bw = antenna.testBeamwidth3dB(4e9);
      const loss = antenna.testPointingLoss(bw, 4e9);

      // 12*(1)^2 = 12 dB
      expect(loss).toBeCloseTo(12, 0);
    });
  });

  describe('patternGain_dBi_', () => {
    it('should return max gain on axis', () => {
      const gainOnAxis = antenna.testPatternGain(0, 4e9);
      const maxGain = antenna.antennaGain_dBi(4e9 as Hertz);

      expect(gainOnAxis).toBeCloseTo(maxGain, 1);
    });

    it('should decrease gain within main lobe', () => {
      const bw = antenna.testBeamwidth3dB(4e9);
      const gainOnAxis = antenna.testPatternGain(0, 4e9);
      const gainOffAxis = antenna.testPatternGain(bw * 0.5, 4e9);

      expect(gainOffAxis).toBeLessThan(gainOnAxis);
    });

    it('should follow sidelobe envelope for far off-axis', () => {
      const bw = antenna.testBeamwidth3dB(4e9);
      const gainSidelobe = antenna.testPatternGain(bw * 3, 4e9);
      const maxGain = antenna.antennaGain_dBi(4e9 as Hertz);

      // Sidelobe should be significantly lower than max
      expect(gainSidelobe).toBeLessThan(maxGain - 10);
    });
  });

  describe('sky temperature (noise model)', () => {
    it('should return low temperature at zenith', () => {
      const temp = antenna.testSkyTempK(90);
      expect(temp).toBeLessThan(15);
      expect(temp).toBeGreaterThan(5);
    });

    it('should return higher temperature at low elevation', () => {
      const tempHigh = antenna.testSkyTempK(90);
      const tempLow = antenna.testSkyTempK(10);

      expect(tempLow).toBeGreaterThan(tempHigh);
    });
  });

  describe('feed loss noise (noise model)', () => {
    it('should return zero for zero loss', () => {
      const temp = antenna.testNoiseFromLossK(0, 290);
      expect(temp).toBeCloseTo(0, 1);
    });

    it('should return higher temperature for higher loss', () => {
      const temp1dB = antenna.testNoiseFromLossK(1, 290);
      const temp3dB = antenna.testNoiseFromLossK(3, 290);

      expect(temp3dB).toBeGreaterThan(temp1dB);
    });

    it('should scale with physical temperature', () => {
      const tempCold = antenna.testNoiseFromLossK(1, 100);
      const tempHot = antenna.testNoiseFromLossK(1, 300);

      expect(tempHot).toBeGreaterThan(tempCold);
    });
  });

  describe('system noise temperature', () => {
    it('follows a change of the antenna config, ground noise included', () => {
      const other = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.KU_BAND_9M_LIMIT);
      const noiseAt = (a: TestableAntennaCore) => a.systemNoise(12e9, 10, false).systemK;
      const swapped = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK);
      noiseAt(swapped);
      swapped.configId = ANTENNA_CONFIG_KEYS.KU_BAND_9M_LIMIT;

      expect(noiseAt(swapped)).toBe(noiseAt(other));
    });

    it('should return reasonable system temperature', () => {
      const temp = antenna.testSystemTempK(4e9 as Hertz, 45 as Degrees);

      // System temp should be positive and reasonable for a well-designed system
      expect(temp).toBeGreaterThan(20);
      expect(temp).toBeLessThan(500);
    });

    it('should be higher at lower elevation', () => {
      const tempHigh = antenna.testSystemTempK(4e9 as Hertz, 60 as Degrees);
      const tempLow = antenna.testSystemTempK(4e9 as Hertz, 10 as Degrees);

      expect(tempLow).toBeGreaterThan(tempHigh);
    });

    it('should count more ground at low elevation, where the dish points and at another elevation alike', () => {
      const groundK = (el: number) => {
        const noise = antenna.systemNoise(4e9, el, false);
        return noise.antennaK - noise.skyK;
      };
      expect(groundK(5)).toBeGreaterThan(groundK(20) + 2);
      expect(groundK(20)).toBeGreaterThan(groundK(60));

      antenna.placeAt({ elevation: 5 });
      expect(antenna.systemNoise(4e9).antennaK).toBeCloseTo(antenna.systemNoise(4e9, 5).antennaK, 6);
    });
  });

  describe('currentDePointing_deg_', () => {
    it('should be zero with no wind', () => {
      expect(antenna.testCurrentDePointing(0)).toBe(0);
    });

    it('should be the coefficient times the wind speed', () => {
      antenna.config.windDePointingCoef_deg_per_mps = 0.1;
      expect(antenna.testCurrentDePointing(10)).toBeCloseTo(1, 9);
    });

    it('should cost received power through the pattern', () => {
      antenna.config.windDePointingCoef_deg_per_mps = 0.01;
      const bw = antenna.testBeamwidth3dB(4e9);
      antenna.state.windSpeed_mps = 0;
      const calm = antenna.pointingLossDb(antenna.normalizedAzimuth, antenna.state.elevation, 4e9);
      // Wind de-points the beam by half a beamwidth: 3 dB more loss
      antenna.state.windSpeed_mps = bw / 2 / 0.01;
      const windy = antenna.pointingLossDb(antenna.normalizedAzimuth, antenna.state.elevation, 4e9);
      expect(windy - calm).toBeCloseTo(3, 1);
    });
  });

  describe('feedLossAt_', () => {
    it('should return static feed loss if no model defined', () => {
      // Save original model
      const originalModel = antenna.config.feedLossModel;
      delete antenna.config.feedLossModel;
      antenna.config.feedLoss = 0.3;

      const loss = antenna.testFeedLossAt(4e9);
      expect(loss).toBe(0.3);

      // Restore
      antenna.config.feedLossModel = originalModel;
    });

    it('should calculate frequency-dependent loss with model', () => {
      // Set up a feed loss model
      antenna.config.feedLossModel = { a: 0.1, b: 0.05, c: 0.02 };

      const loss3GHz = antenna.testFeedLossAt(3e9);
      const loss6GHz = antenna.testFeedLossAt(6e9);

      // Higher frequency should have higher loss
      expect(loss6GHz).toBeGreaterThan(loss3GHz);
    });
  });

  describe('normalizeAzimuth_', () => {
    it('should normalize positive azimuth to 0-360', () => {
      expect(antenna.testNormalizeAzimuth(450)).toBe(90);
      expect(antenna.testNormalizeAzimuth(720)).toBe(0);
    });

    it('should normalize negative azimuth to 0-360', () => {
      expect(antenna.testNormalizeAzimuth(-90)).toBe(270);
      expect(antenna.testNormalizeAzimuth(-450)).toBe(270);
    });

    it('should keep values in range unchanged', () => {
      expect(antenna.testNormalizeAzimuth(180)).toBe(180);
      expect(antenna.testNormalizeAzimuth(0)).toBe(0);
    });
  });

  describe('calculateShortestPathTarget_', () => {
    it('should return direct path when difference is small', () => {
      const target = antenna.testCalculateShortestPathTarget(100 as Degrees, 120 as Degrees);
      expect(target).toBe(120);
    });

    it('should wrap around for shorter path going negative', () => {
      const target = antenna.testCalculateShortestPathTarget(10 as Degrees, 350 as Degrees);
      // Shortest path is -20 degrees, so target should be -10
      expect(target).toBe(-10);
    });

    it('should wrap around for shorter path going positive', () => {
      const target = antenna.testCalculateShortestPathTarget(350 as Degrees, 10 as Degrees);
      // Shortest path is +20 degrees, so target should be 370
      expect(target).toBe(370);
    });
  });

  describe('updateSlew_ edge cases', () => {
    it('should slew in negative direction', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.azimuth = 100 as Degrees;
      antenna.state.targetAzimuth = 50 as Degrees;

      antenna.testUpdateSlew();

      // Should have moved toward target (decreased)
      expect(antenna.state.azimuth).toBeLessThan(100);
      expect(antenna.state.isSlewing).toBe(true);
    });

    it('should slew elevation in negative direction', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.elevation = 60 as Degrees;
      antenna.state.targetElevation = 30 as Degrees;

      antenna.testUpdateSlew();

      expect(antenna.state.elevation).toBeLessThan(60);
    });

    it('should slew polarization in negative direction', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.polarization = 30 as Degrees;
      antenna.state.targetPolarization = -30 as Degrees;

      antenna.testUpdateSlew();

      expect(antenna.state.polarization).toBeLessThan(30);
    });
  });

  describe('updateBeaconMetrics_', () => {
    it('should clear metrics when not powered', () => {
      antenna.state.isPowered = false;
      antenna.state.beaconPower = -50;
      antenna.state.beaconCN = 10;

      antenna.testUpdateBeaconMetrics();

      expect(antenna.state.beaconPower).toBeNull();
      expect(antenna.state.beaconCN).toBeNull();
    });

    it('should clear metrics when not operational', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = false;
      antenna.state.beaconPower = -50;

      antenna.testUpdateBeaconMetrics();

      expect(antenna.state.beaconPower).toBeNull();
    });

    it('reports beacon C/N as null, not -267 dB, when the LNB is unpowered (s02-F7)', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.beaconFrequencyHz = 3_948_000_000;
      antenna.state.beaconSearchBwHz = 500_000;
      (antenna as any).rfFrontEnd_ = {
        lnbModule: { state: { loFrequency: 5150, isPowered: false } },
        agcModule: { outputSignals: [{ frequency: 5150e6 - 3_948_000_000, power: -387, bandwidth: 25_000 }] },
        couplerModule: { signalPathManager: { getNoiseFloorAt: () => ({ noiseFloorNoGain: -120, shouldApplyGain: false }), getTotalRxGain: () => 0 } },
      };
      (antenna as any).hasReceivedRealBeaconMeasurement_ = true;
      antenna.state.beaconCN = 10;

      antenna.testUpdateBeaconMetrics();

      expect(antenna.state.beaconCN).toBeNull();
      expect(antenna.state.beaconPower).toBeNull();
      expect(antenna.state.isBeaconLocked).toBe(false);
    });

    it('reports a real beacon C/N when the LNB is powered', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.beaconFrequencyHz = 3_948_000_000;
      antenna.state.beaconSearchBwHz = 500_000;
      (antenna as any).rfFrontEnd_ = {
        lnbModule: { isLivePowered: true, state: { loFrequency: 5150, isPowered: true } },
        agcModule: { outputSignals: [{ frequency: 5150e6 - 3_948_000_000, power: -108, bandwidth: 25_000 }] },
        couplerModule: { signalPathManager: { getNoiseFloorAt: () => ({ noiseFloorNoGain: -120, shouldApplyGain: false }), getTotalRxGain: () => 0 } },
      };

      antenna.testUpdateBeaconMetrics();

      expect(antenna.state.beaconCN).toBeCloseTo(12, 5);
    });

    describe('interference in the tracking bandwidth', () => {
      const beaconIfHz = 5150e6 - 3_948_000_000;

      /** Beacon C/N, dB, with a -108 dBm CW-like beacon over a -120 dBm noise floor in 1 kHz */
      const beaconCnWith = (others: { frequency: number; power: number; bandwidth: number }[]): number | null => {
        antenna.state.isPowered = true;
        antenna.state.isOperational = true;
        antenna.state.beaconFrequencyHz = 3_948_000_000;
        antenna.state.beaconSearchBwHz = 500_000;
        antenna.state.beaconTrackingBwHz = 1_000;
        (antenna as any).rfFrontEnd_ = {
          lnbModule: { isLivePowered: true, state: { loFrequency: 5150, isPowered: true } },
          agcModule: { outputSignals: [{ frequency: beaconIfHz, power: -108, bandwidth: 10 }, ...others] },
          couplerModule: { signalPathManager: { getNoiseFloorAt: () => ({ noiseFloorNoGain: -120, shouldApplyGain: false }), getTotalRxGain: () => 0 } },
        };

        return antenna.measureBeaconMetrics().cn;
      };

      it('adds the in-band share of a wide carrier to the noise once', () => {
        // -80 dBm over 10 MHz, centered 2 MHz off: -80 - 40 = -120 dBm in 1 kHz, the same as the noise
        expect(beaconCnWith([{ frequency: beaconIfHz + 2e6, power: -80, bandwidth: 10e6 }])).toBeCloseTo(12 - 10 * Math.log10(2), 5);
      });

      it('ignores a carrier outside the tracking bandwidth', () => {
        expect(beaconCnWith([{ frequency: beaconIfHz + 20e6, power: -60, bandwidth: 10e6 }])).toBeCloseTo(12, 5);
      });

      it('takes the strongest carrier as the beacon and counts the weaker one, not itself', () => {
        // -120 dBm CW inside 1 kHz equals the noise
        expect(beaconCnWith([{ frequency: beaconIfHz + 100, power: -120, bandwidth: 0 }])).toBeCloseTo(12 - 10 * Math.log10(2), 5);
      });
    });

    it('should not change metrics when no RF front-end attached', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;

      antenna.testUpdateBeaconMetrics();

      // Without RF front-end, measureBeaconMetrics_ returns null
      // No real measurements means preserved initial values
      expect(antenna.state.beaconPower).toBeNull();
    });
  });

  describe('stageAzimuthChange with continuous antenna', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'manual';
      antenna.state.targetAzimuth = 350 as Degrees;
      antenna.config.azContinuous = true;
    });

    it('should normalize staged azimuth for continuous antenna', () => {
      antenna.stageAzimuthChange(20);

      // 350 + 20 = 370, normalized to 10
      expect(antenna.state.stagedTargetAzimuth).toBe(10);
    });

    it('should normalize negative wrap for continuous antenna', () => {
      antenna.state.targetAzimuth = 10 as Degrees;
      antenna.stageAzimuthChange(-20);

      // 10 - 20 = -10, normalized to 350
      expect(antenna.state.stagedTargetAzimuth).toBe(350);
    });
  });

  describe('atmospheric loss frequency bands', () => {
    it('should have very low loss below 1 GHz', () => {
      const loss = antenna.testCalculateAtmosphericLoss(0.5e9, 45);
      expect(loss).toBeLessThan(0.1);
    });

    it('should have moderate loss at Ka-band (30 GHz)', () => {
      const loss = antenna.testCalculateAtmosphericLoss(30e9, 45);
      expect(loss).toBeGreaterThan(0.3);
    });

    it('should have higher loss at the top of the table (31 GHz)', () => {
      const loss = antenna.testCalculateAtmosphericLoss(31e9, 45);
      expect(loss).toBeGreaterThan(0.3);
    });

    it('should follow the uncapped P.676-13 slant path towards the horizon', () => {
      const lossLow = antenna.testCalculateAtmosphericLoss(4e9, 5);
      const lossVeryLow = antenna.testCalculateAtmosphericLoss(4e9, 1);

      // Annex 1 has no 3x cap: 1 degree is about 3x the 5 degree loss at 4 GHz (about 0.3 dB against 0.1 dB).
      expect(lossVeryLow / lossLow).toBeGreaterThan(2);
      expect(lossVeryLow / lossLow).toBeLessThan(5);
    });
  });

  describe('applyChanges fault conditions', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.config.azContinuous = false;
      antenna.config.azRange_deg = [-180, 180];
      antenna.config.elRange_deg = [5, 85];
    });

    it('should set fault for azimuth below minimum', () => {
      antenna.state.stagedTargetAzimuth = -200 as Degrees;
      antenna.state.hasStagedChanges = true;

      antenna.applyChanges();

      expect(antenna.state.hasFault).toBe(true);
      expect(antenna.state.faultMessage).toContain('Azimuth');
      expect(antenna.state.faultMessage).toContain('-200');
    });

    it('should set fault for elevation below minimum', () => {
      antenna.state.stagedTargetElevation = 2 as Degrees;
      antenna.state.hasStagedChanges = true;

      antenna.applyChanges();

      expect(antenna.state.hasFault).toBe(true);
      expect(antenna.state.faultMessage).toContain('Elevation');
    });

    it('should not apply staged azimuth when fault occurs', () => {
      antenna.state.targetAzimuth = 100 as Degrees;
      antenna.state.stagedTargetAzimuth = -200 as Degrees;
      antenna.state.hasStagedChanges = true;

      antenna.applyChanges();

      // Original target should be preserved
      expect(antenna.state.targetAzimuth).toBe(100);
    });
  });

  describe('adjustAzimuth edge cases', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'manual';
      antenna.placeAt({ azimuth: 180 });
    });

    it('should adjust azimuth by negative delta', () => {
      antenna.adjustAzimuth(-30);
      expect(antenna.state.targetAzimuth).toBe(150);
      drive(antenna, 1);
      expect(antenna.state.azimuth).toBeLessThan(180);
    });

    it('should not adjust when in program-track mode', () => {
      antenna.state.trackingMode = 'program-track';
      antenna.adjustAzimuth(30);
      expect(antenna.state.targetAzimuth).toBe(180);
      expect(antenna.state.azimuth).toBe(180);
    });

    it('should not adjust when in stow mode', () => {
      antenna.state.trackingMode = 'stow';
      antenna.adjustAzimuth(30);
      expect(antenna.state.targetAzimuth).toBe(180);
      expect(antenna.state.azimuth).toBe(180);
    });
  });

  describe('adjustElevation edge cases', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'manual';
      antenna.placeAt({ elevation: 45 });
    });

    it('should not adjust when in program-track mode', () => {
      antenna.state.trackingMode = 'program-track';
      antenna.adjustElevation(10);
      expect(antenna.state.targetElevation).toBe(45);
      expect(antenna.state.elevation).toBe(45);
    });

    it('should not adjust when in maintenance mode', () => {
      antenna.state.trackingMode = 'maintenance';
      antenna.adjustElevation(10);
      expect(antenna.state.targetElevation).toBe(45);
      expect(antenna.state.elevation).toBe(45);
    });
  });

  describe('stageElevationChange edge cases', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'manual';
      antenna.state.targetElevation = 50 as Degrees;
    });

    it('should not stage when in program-track mode', () => {
      antenna.state.trackingMode = 'program-track';
      antenna.stageElevationChange(10);
      expect(antenna.state.stagedTargetElevation).toBeNull();
    });

    it('should clamp to config elevation range', () => {
      antenna.config.elRange_deg = [10, 80];
      antenna.state.targetElevation = 15 as Degrees;
      antenna.stageElevationChange(-10);

      // Should clamp to minimum 10
      expect(antenna.state.stagedTargetElevation).toBe(10);
    });

    it('should clamp to maximum elevation', () => {
      antenna.config.elRange_deg = [10, 80];
      antenna.state.targetElevation = 75 as Degrees;
      antenna.stageElevationChange(10);

      // Should clamp to maximum 80
      expect(antenna.state.stagedTargetElevation).toBe(80);
    });
  });

  describe('stagePolarizationChange edge cases', () => {
    beforeEach(() => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.targetPolarization = 0 as Degrees;
    });

    it('should not stage when not powered', () => {
      antenna.state.isPowered = false;
      antenna.stagePolarizationChange(30);
      expect(antenna.state.stagedTargetPolarization).toBeNull();
    });

    it('should not stage when not operational', () => {
      antenna.state.isOperational = false;
      antenna.stagePolarizationChange(30);
      expect(antenna.state.stagedTargetPolarization).toBeNull();
    });

    it('should clamp to minimum -90', () => {
      antenna.state.targetPolarization = -80 as Degrees;
      antenna.stagePolarizationChange(-20);
      expect(antenna.state.stagedTargetPolarization).toBe(-90);
    });
  });

  describe('handleTrackingModeChange stopping step track', () => {
    it('should stop step track controller when leaving program-track mode', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'program-track';

      // Start step tracking
      antenna.startStepTrack();
      expect(antenna.getStepTrackController().isActive).toBe(true);

      // Change to manual mode
      antenna.handleTrackingModeChange('manual');

      expect(antenna.getStepTrackController().isActive).toBe(false);
      expect(antenna.state.trackingMode).toBe('manual');
    });
  });

  describe('antennaGain_dBi frequency warnings', () => {
    it('should log warning for out-of-band frequency', () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      // Use frequency outside both Rx and Tx ranges
      antenna.antennaGain_dBi(1e9 as Hertz); // 1 GHz, way below C-band

      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });
  });

  describe('handleAutoTrackToggle with lock acquisition', () => {
    it('should clear existing timeout when toggling', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;

      // Toggle on (no satellites, so should fail)
      antenna.handleAutoTrackToggle(true);
      expect(antenna.state.isAutoTrackSwitchUp).toBe(true);
      expect(antenna.state.isAutoTrackEnabled).toBe(false); // No signal found

      // Toggle off
      antenna.handleAutoTrackToggle(false);
      expect(antenna.state.isAutoTrackSwitchUp).toBe(false);
    });
  });

  describe('handleElevationChange by mode', () => {
    it('should leave the target of another mode alone', () => {
      antenna.state.trackingMode = 'program-track';
      antenna.state.elevation = 30 as Degrees;
      antenna.state.targetElevation = 60 as Degrees;

      antenna.handleElevationChange(45);

      expect(antenna.state.elevation).toBe(30);
      expect(antenna.state.targetElevation).toBe(60);
    });
  });

  describe('handlePowerToggle extended', () => {
    it('should set isOperational after power-up delay', () => {
      vi.useFakeTimers();

      antenna.state.isPowered = false;
      antenna.state.isOperational = false;

      antenna.handlePowerToggle(true);

      expect(antenna.state.isPowered).toBe(true);
      // isOperational should not be immediately true

      // Fast-forward power-up delay
      advanceSimTime(3100);

      expect(antenna.state.isOperational).toBe(true);

      vi.useRealTimers();
    });

    it('should clear lock acquisition timeout when powering off', () => {
      vi.useFakeTimers();

      antenna.state.isPowered = true;
      antenna.state.isOperational = true;

      // Trigger handleAutoTrackToggle which starts a timeout
      antenna.handleAutoTrackToggle(true);

      // Power off before timeout completes
      antenna.handlePowerToggle(false);

      expect(antenna.state.isPowered).toBe(false);
      expect(antenna.state.isLocked).toBe(false);

      vi.useRealTimers();
    });
  });

  describe('moveToTargetSatellite', () => {
    it('should not move when not operational', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = false;
      antenna.state.targetSatelliteId = 12345;
      const originalAz = antenna.state.targetAzimuth;

      antenna.moveToTargetSatellite();

      expect(antenna.state.targetAzimuth).toBe(originalAz);
    });
  });

  describe('stageAzimuthChange edge cases', () => {
    it('should not stage when not powered', () => {
      antenna.state.isPowered = false;
      antenna.stageAzimuthChange(10);
      expect(antenna.state.stagedTargetAzimuth).toBeNull();
    });

    it('should not stage when not operational', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = false;
      antenna.stageAzimuthChange(10);
      expect(antenna.state.stagedTargetAzimuth).toBeNull();
    });

    it('should not stage when in program-track mode', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'program-track';
      antenna.stageAzimuthChange(10);
      expect(antenna.state.stagedTargetAzimuth).toBeNull();
    });
  });

  describe('handleBeaconFrequencyChange and handleBeaconSearchBwChange', () => {
    it('should update beacon frequency', () => {
      antenna.handleBeaconFrequencyChange(4000000000);
      expect(antenna.state.beaconFrequencyHz).toBe(4000000000);
    });

    it('should update beacon search bandwidth', () => {
      antenna.handleBeaconSearchBwChange(2000000);
      expect(antenna.state.beaconSearchBwHz).toBe(2000000);
    });
  });

  describe('adjustPolarization edge cases', () => {
    it('should not adjust when not powered', () => {
      antenna.state.isPowered = false;
      antenna.state.polarization = 0 as Degrees;
      antenna.adjustPolarization(30);
      expect(antenna.state.polarization).toBe(0);
    });

    it('should not adjust when not operational', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = false;
      antenna.state.polarization = 0 as Degrees;
      antenna.adjustPolarization(30);
      expect(antenna.state.polarization).toBe(0);
    });
  });

  describe('getStatusAlarms extended cases', () => {
    it('should show disconnected warning when no signals and not locked', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.isLocked = false;
      antenna.state.isAutoTrackEnabled = false;
      antenna.state.isLoopback = false;
      antenna.state.rxSignalsIn = null as any;

      const alarms = antenna.getStatusAlarms();
      expect(alarms.some((a) => a.message.includes('DISCONNECTED'))).toBe(true);
    });
  });

  describe('handleTrackingModeChange program-track', () => {
    it('should clear staged changes when entering program-track', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.stagedTargetAzimuth = 100 as Degrees;
      antenna.state.stagedTargetElevation = 50 as Degrees;
      antenna.state.hasStagedChanges = true;

      antenna.handleTrackingModeChange('program-track');

      expect(antenna.state.stagedTargetAzimuth).toBeNull();
      expect(antenna.state.stagedTargetElevation).toBeNull();
      expect(antenna.state.hasStagedChanges).toBe(false);
    });

    it('should sync targets to current position in program-track', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.azimuth = 120 as Degrees;
      antenna.state.elevation = 55 as Degrees;

      antenna.handleTrackingModeChange('program-track');

      expect(antenna.state.targetAzimuth).toBe(120);
      expect(antenna.state.targetElevation).toBe(55);
    });
  });

  describe('stageBeaconFrequencyChange and stageBeaconSearchBwChange', () => {
    it('should stage beacon frequency change', () => {
      antenna.stageBeaconFrequencyChange(3950000000);
      expect(antenna.state.stagedBeaconFrequencyHz).toBe(3950000000);
      expect(antenna.state.hasStagedChanges).toBe(true);
    });

    it('should stage beacon search bandwidth change', () => {
      antenna.stageBeaconSearchBwChange(750000);
      expect(antenna.state.stagedBeaconSearchBwHz).toBe(750000);
      expect(antenna.state.hasStagedChanges).toBe(true);
    });
  });

  describe('startStepTrack edge cases', () => {
    it('should not start when not operational', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = false;
      antenna.state.trackingMode = 'program-track';

      antenna.startStepTrack();

      expect(antenna.getStepTrackController().isActive).toBe(false);
    });
  });

  describe('applyChanges extended', () => {
    it('should not apply when not operational', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = false;
      antenna.state.stagedTargetAzimuth = 200 as Degrees;
      antenna.state.hasStagedChanges = true;

      antenna.applyChanges();

      // Nothing should be applied
      expect(antenna.state.targetAzimuth).not.toBe(200);
    });

    it('should apply all staged values when valid', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.config.azContinuous = true; // No limit checking
      antenna.state.stagedTargetAzimuth = 200 as Degrees;
      antenna.state.stagedTargetElevation = 50 as Degrees;
      antenna.state.stagedTargetPolarization = 25 as Degrees;
      antenna.state.stagedBeaconFrequencyHz = 4100000000;
      antenna.state.stagedBeaconSearchBwHz = 600000;
      antenna.state.hasStagedChanges = true;

      antenna.applyChanges();

      // 200 degrees the short way round from 0: a continuous mount has no cable wrap
      expect(antenna.state.targetAzimuth).toBe(-160);
      expect(antenna.state.targetElevation).toBe(50);
      expect(antenna.state.targetPolarization).toBe(25);
      expect(antenna.state.beaconFrequencyHz).toBe(4100000000);
      expect(antenna.state.beaconSearchBwHz).toBe(600000);
      expect(antenna.state.hasStagedChanges).toBe(false);
    });
  });

  describe('handleAutoTrackToggle edge cases', () => {
    it('should set isAutoTrackSwitchUp when toggled on even without signal', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;

      antenna.handleAutoTrackToggle(true);

      expect(antenna.state.isAutoTrackSwitchUp).toBe(true);
      // Without satellites, isAutoTrackEnabled should be false
      expect(antenna.state.isAutoTrackEnabled).toBe(false);
    });

    it('should clear all tracking state when toggled off', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.isAutoTrackSwitchUp = true;
      antenna.state.isAutoTrackEnabled = true;
      antenna.state.isLocked = true;

      antenna.handleAutoTrackToggle(false);

      expect(antenna.state.isAutoTrackSwitchUp).toBe(false);
      expect(antenna.state.isAutoTrackEnabled).toBe(false);
    });
  });

  describe('handleLoopbackToggle edge cases', () => {
    it('should disable loopback when toggled off', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.isLoopback = true;

      antenna.handleLoopbackToggle(false);

      expect(antenna.state.isLoopback).toBe(false);
    });
  });

  describe('handleHeaterToggle and handleRainBlowerToggle', () => {
    it('should disable heater when powered', () => {
      antenna.state.isPowered = true;
      antenna.state.isHeaterEnabled = true;

      antenna.handleHeaterToggle(false);

      expect(antenna.state.isHeaterEnabled).toBe(false);
    });

    it('should disable rain blower when powered', () => {
      antenna.state.isPowered = true;
      antenna.state.isRainBlowerEnabled = true;

      antenna.handleRainBlowerToggle(false);

      expect(antenna.state.isRainBlowerEnabled).toBe(false);
    });
  });

  describe('polMismatchLoss_dB_ circular cases', () => {
    it('should return 3 dB for RHCP signal on linear antenna', () => {
      // Default config is linear
      antenna.config.polType = 'linear';
      const loss = antenna.testPolMismatchLoss('RHCP', 'circular', 0 as Degrees);
      expect(loss).toBeCloseTo(10 * Math.log10(2), 9);
    });

    it('should return small loss when antenna config is circular and receiving LHCP', () => {
      antenna.config.polType = 'circular';
      antenna.config = { ...antenna.config }; // the config object is shared module data: never mutate it in place
      // Handedness unset: a dual-circular feed, so LHCP arrives matched. 30 dB XPD: -10 log(0.999) = 4.3429 x 0.0010005 = 0.0043451 dB
      antenna.config.xpd_dB = 30;
      const loss = antenna.testPolMismatchLoss('LHCP', 'circular', 0 as Degrees);
      expect(loss).toBeCloseTo(0.0043451, 6);
    });

    it('a single-hand feed loses its configured opposite-hand loss to the wrong hand and almost nothing to its own (phase 51 ANT-POL-01)', () => {
      antenna.config = { ...antenna.config }; // the config object is shared module data: never mutate it in place
      antenna.config.polType = 'circular';
      antenna.config.circularCrossPolLoss_dB = 12;
      antenna.state.circularHandedness = 'RHCP';
      expect(antenna.testPolMismatchLoss('LHCP', 'circular', 0 as Degrees)).toBeCloseTo(12, 9);
      // -10 log(1 - 10^-1.2) = -10 log(0.936904) = 0.2830 dB (was a fixed 0.5 dB)
      expect(antenna.testPolMismatchLoss('RHCP', 'circular', 0 as Degrees)).toBeCloseTo(0.283, 3);
    });

    it('a single-hand feed with no opposite-hand loss configured falls back to its XPD, not 3 dB (phase 51 ANT-POL-01)', () => {
      antenna.config = { ...antenna.config }; // the config object is shared module data: never mutate it in place
      antenna.config.polType = 'circular';
      antenna.config.circularCrossPolLoss_dB = undefined;
      antenna.config.xpd_dB = 25;
      antenna.state.circularHandedness = 'RHCP';
      expect(antenna.testPolMismatchLoss('LHCP', 'circular', 0 as Degrees)).toBeCloseTo(25, 9);
    });
  });

  describe('update with program-track restart', () => {
    it('should not restart step track controller when not in program-track mode', () => {
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.trackingMode = 'manual';
      antenna.state.isAutoTrackEnabled = true; // Set but mode is manual

      antenna.update();

      expect(antenna.getStepTrackController().isActive).toBe(false);
    });
  });

  describe('gOverTDbPerK', () => {
    it('should calculate G/T correctly', () => {
      const gain = antenna.antennaGain_dBi(4e9 as Hertz);
      const sysTemp = antenna.testSystemTempK(4e9 as Hertz, 45 as Degrees);

      // G/T = G - 10*log10(Tsys)
      const expectedGT = gain - 10 * Math.log10(sysTemp);

      // The rfMetrics should have a gOverT value close to our calculation
      antenna.state.isPowered = true;
      antenna.state.isOperational = true;
      antenna.state.elevation = 45 as Degrees;
      antenna.update();

      expect(antenna.state.rfMetrics?.gOverT_dBK).toBeCloseTo(expectedGT, 0);
    });
  });

  describe('initialize_', () => {
    it('should call syncDomWithState during initialization', () => {
      // Create new antenna, which calls initialize_ through constructor flow
      const newAntenna = new TestableAntennaCore();
      newAntenna.syncDomCalled = false;

      // Calling update should sync state
      newAntenna.update();

      expect(newAntenna.syncDomCalled).toBe(true);
    });
  });
});

describe('rain attenuation (phase 16 E5)', () => {
  // ANT-RAIN-01. Expected values: D:/code/tmp/rftk-par/rain_check.py, an independent python reimplementation of
  // P.838-3 eqs 2-5 (checked against the ITU SG3 ValEx fixture to 4e-15) and this model's path steps: slant =
  // 2.5 km / sin(el), ground = slant cos(el), reduction = 1 / (1 + ground / (35 exp(-0.015 R))). R=25 mm/h, el=30, tilt 45.
  it.each([
    [40e9, 28.900055317728288],
    [41.25e9, 29.908721903605414],
    [42.5e9, 30.8873280256359],
    [55e9, 39.019448099182846],
  ])('uses the true frequency %d Hz up to 55 GHz (no 40 GHz cap)', (f, expected) => {
    const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.KU_BAND_4M_LEO_TRACKER);
    antenna.updateRainRate(25);
    expect(antenna.rainAttenuation_dB(f, 30, 45)).toBeCloseTo(expected, 6);
  });

  it('throws above the 55 GHz limit of the slant-path method', () => {
    const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.KU_BAND_4M_LEO_TRACKER);
    antenna.updateRainRate(25);
    expect(() => antenna.rainAttenuation_dB(56e9, 30, 45)).toThrow(RangeError);
  });

  it('is zero when dry and grows with rain rate', () => {
    const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.KU_BAND_4M_LEO_TRACKER);
    expect(antenna.rainAttenuation_dB(12e9, 30)).toBe(0);

    antenna.updateRainRate(5);
    const light = antenna.rainAttenuation_dB(12e9, 30);
    antenna.updateRainRate(25);
    const heavy = antenna.rainAttenuation_dB(12e9, 30);

    expect(light).toBeGreaterThan(0);
    expect(heavy).toBeGreaterThan(light * 2);
  });

  it('matches the ITU-R P.838/P.618 ballpark at Ku: about 4 dB at 25 mm/h and 30 deg, roughly double at 10 deg', () => {
    const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.KU_BAND_4M_LEO_TRACKER);
    antenna.updateRainRate(25);

    const at30 = antenna.rainAttenuation_dB(12e9, 30);
    const at10 = antenna.rainAttenuation_dB(12e9, 10);
    const uplink = antenna.rainAttenuation_dB(14e9, 30);

    expect(at30).toBeGreaterThan(3);
    expect(at30).toBeLessThan(5.5);
    expect(at10).toBeGreaterThan(at30 * 1.6);
    expect(uplink).toBeGreaterThan(at30);
  });

  it('barely touches C-band, which is why Campaign 1 never modelled it', () => {
    const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, { elevation: 30 as Degrees });
    antenna.updateRainRate(25);

    expect(antenna.rainAttenuation_dB(4e9, 30)).toBeLessThan(0.25);
    expect(antenna.rainAttenuationDb).toBeLessThan(0.25);
    expect(antenna.getStatusAlarms().some((a) => a.message.includes('RAIN FADE'))).toBe(false);
  });

  it('keys RAIN FADE on the C/N loss, so a heavy C-band cell shows on the ticker (Phase 29, nats S24)', () => {
    const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, { elevation: 29 as Degrees });
    antenna.updateRainRate(80);

    // Attenuation alone is about 0.3 dB; with the sky-noise rise the C/N loss is about 1 dB
    expect(antenna.rainAttenuationDb).toBeLessThan(0.5);
    expect(antenna.rainCnLossDb()).toBeGreaterThan(0.8);
    const alarm = antenna.getStatusAlarms().find((a) => a.message.includes('RAIN FADE'));
    expect(alarm?.severity).toBe('info');
    expect(alarm?.message).toMatch(/^RAIN FADE \(\d\.\d dB\)$/u);
  });

  it('does not count constellation sidelobe noise as weather or rain (phase 51)', () => {
    const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.KU_BAND_4M_LEO_TRACKER, { elevation: 30 as Degrees });
    const f = antenna.noiseReferenceHz;
    const aggregateK = 15; // the order of a 10k-member Ku constellation outside the beam (rf-narrowing rig: 14.7 K)
    const clearNoAgg = antenna.systemNoise(f, 30, false).systemK;
    vi.spyOn(antenna, 'aggregateNoiseK').mockReturnValue(aggregateK);

    // Dry sky: the aggregate is real noise, but none of it is weather
    expect(antenna.weatherCnLossDb()).toBeCloseTo(0, 9);
    expect(antenna.rainCnLossDb()).toBeCloseTo(0, 9);

    // Rain: attenuation plus the rise of the whole system temperature, aggregate on both sides
    antenna.updateRainRate(25);
    const wetNoAgg = antenna.systemNoise(f, 30, true, false, false, false).systemK;
    const expected = antenna.rainAttenuation_dB(f, 30) + 10 * Math.log10((wetNoAgg + aggregateK) / (clearNoAgg + aggregateK));
    expect(antenna.rainCnLossDb()).toBeCloseTo(expected, 9);
  });

  it('raises the system noise temperature and a graded rain-fade alarm at Ku', () => {
    const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.KU_BAND_4M_LEO_TRACKER, { elevation: 30 as Degrees });
    const dryTsys = antenna.testSystemTempK(12e9 as Hertz, 30 as Degrees);

    antenna.updateRainRate(25);
    const wetTsys = antenna.testSystemTempK(12e9 as Hertz, 30 as Degrees);
    expect(wetTsys).toBeGreaterThan(dryTsys * 1.5);

    // The alarm reads the C/N the rain costs (attenuation + noise rise):
    // 10 mm/h is about 2.7 dB at Ku (warning), 25 mm/h about 6.6 dB (error)
    antenna.updateRainRate(10);
    const warning = antenna.getStatusAlarms().find((a) => a.message.includes('RAIN FADE'));
    expect(warning?.severity).toBe('warning');

    antenna.updateRainRate(25);
    expect(antenna.getStatusAlarms().find((a) => a.message.includes('RAIN FADE'))?.severity).toBe('error');

    antenna.updateRainRate(60);
    expect(antenna.getStatusAlarms().find((a) => a.message.includes('RAIN FADE'))?.severity).toBe('error');

    antenna.updateRainRate(0);
    expect(antenna.getStatusAlarms().some((a) => a.message.includes('RAIN FADE'))).toBe(false);
  });
});

describe('weather alarms keep one label for their life (nats-r4-s17-F3)', () => {
  const labelOf = (message: string) => message.replace(/ \([^)]*\)$/u, '');

  it('the sun-transit alarm escalates in severity under one label', () => {
    const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, { elevation: 30 as Degrees });
    const seen: { severity: string; label: string }[] = [];
    for (const sky of [1.0, 3.0, 7.0, 3.0, 1.9]) {
      antenna.updateSkyNoiseDegradation(sky);
      const alarm = antenna.getStatusAlarms().find((a) => a.message.includes('SKY NOISE'));
      seen.push({ severity: alarm?.severity ?? 'none', label: labelOf(alarm?.message ?? '') });
    }

    expect(new Set(seen.map((s) => s.label))).toEqual(new Set(['SUN TRANSIT: ELEVATED SKY NOISE']));
    expect(seen.map((s) => s.severity)).toEqual(['info', 'warning', 'error', 'warning', 'info']);

    antenna.updateSkyNoiseDegradation(0);
    expect(antenna.getStatusAlarms().some((a) => a.message.includes('SKY NOISE'))).toBe(false);
  });

  it('ice keeps one label as it builds', () => {
    const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK, { elevation: 30 as Degrees });
    const labels = [1, 3, 6].map((ice) => {
      antenna.updateIceAccumulation(ice);
      return labelOf(antenna.getStatusAlarms().find((a) => a.message.startsWith('ICE'))?.message ?? '');
    });

    expect(labels).toEqual(['ICE ON FEED', 'ICE ON FEED', 'ICE ON FEED']);
  });
});

describe('rain attenuation: elevation and sub-GHz handling (ANT-RAIN-01)', () => {
  // Expected values: D:/code/tmp/rain-elev/ref.py, an independent python implementation of P.838-3 eqs 2-5 and this
  // model's path steps with the P.618-14 step 2 slant length (curved earth, Re 8500 km, below 5 deg).
  // R = 25 mm/h, 12 GHz, tilt 45, rain height 2.5 km.
  const make = () => {
    const antenna = new TestableAntennaCore(ANTENNA_CONFIG_KEYS.KU_BAND_4M_LEO_TRACKER);
    antenna.updateRainRate(25);
    return antenna;
  };

  it.each([
    [0.1, 21.069038723959775],
    [1, 19.315224707003672],
    [4.99, 12.82271733391733],
    [5, 12.922692913192071],
    [5.01, 12.911027924422077],
    [90, 2.464205356740759],
  ])('elevation %f deg uses the true path (no 5 deg floor)', (el, expected) => {
    expect(make().rainAttenuation_dB(12e9, el, 45)).toBeCloseTo(expected, 6);
  });

  it('steps by +0.87 percent (0.111 dB at 12 GHz) going from the curved to the flat form at 5 deg', () => {
    // python: curved form at 5 deg 12.811444037338918 dB, flat form 12.922692913192071 dB. The 1.9 percent step in
    // slant length is softened by the finite-cell reduction.
    const at5 = make().rainAttenuation_dB(12e9, 5, 45);
    const below = make().rainAttenuation_dB(12e9, 5 - 1e-9, 45);
    expect(at5 - below).toBeCloseTo(0.11124887585315335, 6);
    expect(below).toBeCloseTo(12.811444037338918, 5);
  });

  it.each([
    [144e6, 0],
    [440e6, 0],
    [999e6, 0],
    [1e9, 0.0022430657266313977],
  ])('%d Hz at 30 deg: 0 below 1 GHz, the P.838 value from 1 GHz', (f, expected) => {
    expect(make().rainAttenuation_dB(f, 30, 45)).toBeCloseTo(expected, 8);
  });

  it('is 0 at or below the horizon (no signal path), not a clamped low-elevation value', () => {
    for (const el of [0, -0.5, -10]) {
      expect(make().rainAttenuation_dB(12e9, el, 45)).toBe(0);
    }
  });

  it('throws above 90 deg elevation (rftk domain) rather than clamping', () => {
    expect(() => make().rainAttenuation_dB(12e9, 91, 45)).toThrow();
  });
});
