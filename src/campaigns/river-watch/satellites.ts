import { OrbitalSatellite } from '@app/equipment/satellite/orbital-satellite';
import type { Degrees, Kilometers, TleLine1, TleLine2 } from 'ootk';
import { vermontGroundStation } from '../nats/ground-stations';

/** Lowest elevation Vermont works REED-1 at. */
export const REED1_MASK_DEG = 5;

/**
 * The orbit the spacecraft in lib/klsat flies. The pass clock, the sky views and
 * the time skip read it here; test/campaigns/river-watch.test.ts holds it equal
 * to KLSAT_TLE.
 */
export const REED1_TLE = {
  tle1: '1 99001U 26001A   26353.00000000  .00000000  00000-0  00000-0 0  9997' as TleLine1,
  tle2: '2 99001  51.6000  20.0000 0001000  90.0000   0.0000 15.19995049    18' as TleLine2,
};

/** REED-1 for the pass clock and the sky views. Its radio and camera run in the payload session, so it has no transponder here. */
export const reed1Satellite = new OrbitalSatellite('REED-1', Number(REED1_TLE.tle1.slice(2, 7)), [], [], {
  ...REED1_TLE,
  observer: {
    name: vermontGroundStation.name,
    lat: vermontGroundStation.location.latitude as Degrees,
    lon: vermontGroundStation.location.longitude as Degrees,
    alt: (vermontGroundStation.location.elevation / 1000) as Kilometers,
  },
  minElevation: REED1_MASK_DEG as Degrees,
});
