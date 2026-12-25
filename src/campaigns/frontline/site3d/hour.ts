/** @file hour - The hour of the day at the Campaign 6 site: which one a clock reads, and how each one looks */

export type Hour = 'morning' | 'day' | 'evening' | 'night';

type Color = readonly [number, number, number];

export interface Look {
  /** Color and strength of the sun (at night, the moon), as a share of the day's */
  sun: Color;
  /** Height of the sun or moon over the horizon in degrees; absent = as the layout has it */
  elevation?: number;
  /** Strength of the light the sky gives to reflections */
  sky: number;
  /** The daylight worked out in advance, outdoors and in the tent */
  outdoors: Color;
  indoors: Color;
  /** The forest, which is pictures with no light on them; also dims rain and snow */
  trees: Color;
  /** The sky picture and the haze */
  horizon: Color;
  zenith: Color;
  gray: number;
  stars: number;
  /** How far the eyes are open at least: 0 is normal outside, 1 is normal in the tent */
  eyes: number;
  /** Strength of the lamp that stands in the yard */
  lamp: number;
}

const WHITE: Color = [1, 1, 1];

export const LOOKS: Record<Hour, Look> = {
  morning: { sun: [1.2, 0.85, 0.5], sky: 0.8, outdoors: WHITE, indoors: WHITE, trees: WHITE, horizon: WHITE, zenith: WHITE, gray: 0, stars: 0, eyes: 0.25, lamp: 0 },
  day: { sun: WHITE, sky: 1, outdoors: WHITE, indoors: WHITE, trees: WHITE, horizon: WHITE, zenith: WHITE, gray: 0, stars: 0, eyes: 0, lamp: 0 },
  evening: {
    sun: [1.25, 0.8, 0.42],
    elevation: 16,
    sky: 0.45,
    outdoors: [0.5, 0.45, 0.42],
    indoors: [0.75, 0.62, 0.48],
    trees: [0.85, 0.6, 0.42],
    horizon: [1.3, 0.7, 0.34],
    zenith: [0.58, 0.5, 0.6],
    gray: 0.35,
    stars: 0,
    eyes: 0.45,
    lamp: 3,
  },
  night: {
    sun: [0.06, 0.09, 0.17],
    elevation: 38,
    sky: 0.1,
    outdoors: [0.13, 0.18, 0.29],
    indoors: [0.5, 0.36, 0.21],
    trees: [0.04, 0.06, 0.11],
    horizon: [0.03, 0.042, 0.07],
    zenith: [0.008, 0.013, 0.03],
    gray: 0.5,
    stars: 0.5,
    eyes: 0.65,
    lamp: 9,
  },
};

/** Hours the camp's summer time is ahead of the mission clock, which is in UTC */
const LOCAL_AHEAD_H = 2;

/** The hour of the day at the camp for a time on the mission clock */
export function hourOfClock(epochMs: number): Hour {
  const clock = new Date(epochMs);
  const hours = (clock.getUTCHours() + clock.getUTCMinutes() / 60 + LOCAL_AHEAD_H) % 24;
  if (hours >= 5 && hours < 9) return 'morning';
  if (hours >= 9 && hours < 18) return 'day';

  return hours >= 18 && hours < 22 ? 'evening' : 'night';
}
