import { type ElectronicAttackConfig, ElectronicAttackManager, type JamAntennaState, type JamOutput } from '../../src/electronic-attack/electronic-attack-manager';

/**
 * Unit coverage for the pure J/S / pointing / in-band assessment that drives
 * the jamming-uplink-active and jamming-effective objective conditions.
 */
describe('ElectronicAttackManager.assess', () => {
  const config: ElectronicAttackConfig = {
    groundStationId: 'SS-01',
    targetNoradId: 90042,
    jamAntennaIndex: 0,
    victimCarrierPowerDbm: 6,
    targetUplinkLowHz: 8100e6,
    targetUplinkHighHz: 8150e6,
    targetPolarization: 'H',
    pointingToleranceDeg: 5,
    effectiveJtoSDb: 6,
  };

  const onTarget: JamAntennaState = { isPowered: true, azimuthDeg: 175, elevationDeg: 30 };
  const target = { azimuthDeg: 175, elevationDeg: 30 };
  const inBandJam: JamOutput = { frequency: 8125e6, bandwidth: 5e6, power: 50 };

  it('reports no jam when there are no outputs', () => {
    const a = ElectronicAttackManager.assess([], onTarget, target, config, 30);

    expect(a.isRadiatingInBand).toBe(false);
    expect(a.jamPowerDbm).toBeNull();
    expect(a.jToSDb).toBeNull();
    expect(a.isEffective).toBe(false);
  });

  it('computes J/S and denies the link when on target with sufficient power', () => {
    const a = ElectronicAttackManager.assess([inBandJam], onTarget, target, config, 30);

    expect(a.isRadiatingInBand).toBe(true);
    expect(a.isOnTarget).toBe(true);
    // J is the EIRP handed in (30), S 6: J/S = 24
    expect(a.jamPowerDbm).toBe(30);
    expect(a.jToSDb).toBe(24);
    expect(a.isEffective).toBe(true);
  });

  it('is radiating but not effective when the antenna is off target', () => {
    const offTarget: JamAntennaState = { isPowered: true, azimuthDeg: 175, elevationDeg: 10 };
    const a = ElectronicAttackManager.assess([inBandJam], offTarget, target, config, 30);

    expect(a.isRadiatingInBand).toBe(true);
    expect(a.isOnTarget).toBe(false);
    expect(a.jToSDb).toBe(24); // still computed
    expect(a.isEffective).toBe(false); // gated by pointing
  });

  it('does not radiate when the jam is out of the target uplink band', () => {
    const outOfBand: JamOutput = { frequency: 8200e6, bandwidth: 5e6, power: 50 };
    const a = ElectronicAttackManager.assess([outOfBand], onTarget, target, config, 30);

    expect(a.isRadiatingInBand).toBe(false);
    expect(a.isEffective).toBe(false);
  });

  it('ignores jam output below the radiating floor', () => {
    const weak: JamOutput = { frequency: 8125e6, bandwidth: 5e6, power: -60 };
    const a = ElectronicAttackManager.assess([weak], onTarget, target, config, 30);

    expect(a.isRadiatingInBand).toBe(false);
  });

  it('is on target but not effective when J/S is below threshold', () => {
    const lowPower: JamOutput = { frequency: 8125e6, bandwidth: 5e6, power: 25 };
    const a = ElectronicAttackManager.assess([lowPower], onTarget, target, config, 5);

    // J = 5; J/S = 5 - 6 = -1 < 6
    expect(a.isRadiatingInBand).toBe(true);
    expect(a.isOnTarget).toBe(true);
    expect(a.jToSDb).toBe(-1);
    expect(a.isEffective).toBe(false);
  });

  it('handles azimuth wrap-around when checking pointing', () => {
    const nearNorth: JamAntennaState = { isPowered: true, azimuthDeg: 358, elevationDeg: 30 };
    const targetNorth = { azimuthDeg: 1, elevationDeg: 30 };
    const a = ElectronicAttackManager.assess([{ frequency: 8125e6, bandwidth: 5e6, power: 50 }], nearNorth, targetNorth, config, 30);

    // 358 vs 1 deg is 3 deg of azimuth at el 30: cos(psi) = sin^2(30) + cos^2(30) cos(3), psi = 2.598 deg
    const d2r = Math.PI / 180;
    const expected = Math.acos(Math.sin(30 * d2r) ** 2 + Math.cos(30 * d2r) ** 2 * Math.cos(3 * d2r)) / d2r;
    expect(a.pointingErrorDeg).toBeCloseTo(expected, 5);
    expect(a.isOnTarget).toBe(true);
  });

  it('measures pointing as the great-circle angle, so azimuth error shrinks with elevation (phase 51 INTF-EA-01)', () => {
    // el 60, 8 deg of azimuth: cos(psi) = sin^2(60) + cos^2(60) cos(8) gives psi = 3.9976 deg, inside 5 deg
    const high: JamAntennaState = { isPowered: true, azimuthDeg: 183, elevationDeg: 60 };
    const a = ElectronicAttackManager.assess([{ frequency: 8125e6, bandwidth: 5e6, power: 50 }], high, { azimuthDeg: 175, elevationDeg: 60 }, config, 30);
    expect(a.pointingErrorDeg).toBeCloseTo(3.9976, 3);
    expect(a.isOnTarget).toBe(true);
  });

  it('reports no J/S when the jam is radiating but none of it reaches the target', () => {
    const a = ElectronicAttackManager.assess([inBandJam], onTarget, target, config, null);

    expect(a.isRadiatingInBand).toBe(true);
    expect(a.jToSDb).toBeNull();
    expect(a.isEffective).toBe(false);
  });

  it('is not on target when the jam antenna is unpowered', () => {
    const unpowered: JamAntennaState = { isPowered: false, azimuthDeg: 175, elevationDeg: 30 };
    const a = ElectronicAttackManager.assess([inBandJam], unpowered, target, config, 30);

    expect(a.isOnTarget).toBe(false);
    expect(a.isEffective).toBe(false);
  });
});
