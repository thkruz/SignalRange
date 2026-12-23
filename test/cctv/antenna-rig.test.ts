import { AntennaRig } from '@app/cctv/scene/antenna-rig';
import { Object3D, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';

const JACK = { jackLowForward: 1.2, jackLowUp: -1.5, jackTopForward: 0.6, jackTopUp: -0.4 };

/** Joints only: Azimuth > (Elevation > Polarization, JackBody > JackScrew) */
function model(hasJack = true): Object3D {
  const named = (name: string, ...children: Object3D[]): Object3D => {
    const o = new Object3D();
    o.name = name;
    if (children.length > 0) o.add(...children);
    return o;
  };
  const parts = [named('Elevation', named('Polarization'))];
  if (hasJack) {
    const body = named('JackBody', named('JackScrew'));
    body.userData = JACK;
    parts.push(body);
  }

  return named('Antenna', named('Azimuth', ...parts));
}

/** Compass azimuth and elevation of the boresight, which is -Z at rest */
function boresight(root: Object3D): { az: number; el: number } {
  root.updateMatrixWorld(true);
  const d = new Vector3(0, 0, -1).transformDirection(root.getObjectByName('Elevation')!.matrixWorld);

  return { az: ((Math.atan2(d.x, -d.z) * 180) / Math.PI + 360) % 360, el: (Math.asin(d.y) * 180) / Math.PI };
}

describe('AntennaRig', () => {
  it.each([
    [0, 5],
    [90, 45],
    [153.2, 35.2],
    [270, 80],
  ])('points the dish at azimuth %d, elevation %d', (az, el) => {
    const root = model();
    new AntennaRig(root).setPose(az, el, 0);
    const actual = boresight(root);

    expect(actual.az).toBeCloseTo(az, 4);
    expect(actual.el).toBeCloseTo(el, 4);
  });

  it('keeps the jackscrew on the hub at every elevation', () => {
    const root = model();
    const rig = new AntennaRig(root);
    const body = root.getObjectByName('JackBody')!;
    const restAngle = Math.atan2(JACK.jackTopUp - JACK.jackLowUp, JACK.jackTopForward - JACK.jackLowForward);
    const restLength = Math.hypot(JACK.jackTopUp - JACK.jackLowUp, JACK.jackTopForward - JACK.jackLowForward);
    for (const el of [5, 30, 60, 88]) {
      rig.setPose(0, el, 0);
      const screw = root.getObjectByName('JackScrew')!.position;
      const tip = new Vector3(0, Math.sin(restAngle) * restLength, -Math.cos(restAngle) * restLength).add(screw).applyEuler(body.rotation);
      const e = (el * Math.PI) / 180;
      expect(JACK.jackLowForward - tip.z).toBeCloseTo(JACK.jackTopForward * Math.cos(e) - JACK.jackTopUp * Math.sin(e), 5);
      expect(JACK.jackLowUp + tip.y).toBeCloseTo(JACK.jackTopForward * Math.sin(e) + JACK.jackTopUp * Math.cos(e), 5);
    }
  });

  it('works without a jack and says which joint is missing', () => {
    expect(() => new AntennaRig(model(false)).setPose(10, 10, 10)).not.toThrow();
    expect(() => new AntennaRig(new Object3D())).toThrow('Azimuth');
  });
});
