import type { CctvConditions } from '../cctv-conditions';

export type Light = readonly [number, number, number];

/** Light of the sky and of the sun or moon outside, in the units of the yard scene */
export interface OutdoorLight {
  sky: Light;
  direct: Light;
  /** Sine of the elevation of the sun or moon */
  height: number;
}

export interface RoomLight {
  /** What the window sends in, as brightness of the view through it */
  daylight: Light;
  /** The beam of the sun or moon where nothing stands in its way */
  beam: Light;
  /** Office lights against their full brightness */
  lamps: number;
}

/**
 * Yard light to room light. The yard is exposed for noon, and outdoors is many times brighter than an office. The eye
 * takes most of that away, as it does here; what is left makes a clear noon outshine the lamps near the window.
 */
const DAYLIGHT = 4.5;
const BEAM = 2.2;
/** Part of the light on the ground that comes back up to the window */
const GROUND = 0.12;
const SNOW = 0.55;

/** How the weather and the time of day light the operations room. `open` is the part of the sun that passing clouds let through. */
export function roomLight(c: Pick<CctvConditions, 'overcast' | 'fog' | 'snowCover' | 'areLampsOn'>, { sky, direct, height }: OutdoorLight, open = 1): RoomLight {
  const beam = (1 - 0.96 * c.overcast) * (1 - c.fog) * open;
  const ground = GROUND + (SNOW - GROUND) * c.snowCover;
  const up = Math.max(0, height);
  const each = (light: (i: number) => number): Light => [light(0), light(1), light(2)];

  return {
    // Half of the view is sky, the other half ground lit by sky and sun
    daylight: each((i) => DAYLIGHT * 0.5 * (sky[i] + ground * (sky[i] + direct[i] * up * beam * 0.32))),
    beam: each((i) => BEAM * direct[i] * beam),
    // The ceiling panels are dimmed a little by day
    lamps: c.areLampsOn ? 1 : 0.88,
  };
}
