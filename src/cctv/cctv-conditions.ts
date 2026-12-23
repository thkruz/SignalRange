import type { CctvSite } from './cctv-sites';
import { type SkyBodies, skyBodies } from './sky-position';

export type Precipitation = 'none' | 'rain' | 'sleet' | 'snow' | 'hail';

/** What the camera sees of the weather and the time of day */
export interface CctvConditions extends SkyBodies {
  /** The camera has switched to infrared: black and white, lit by its own lamp */
  isInfrared: boolean;
  /** The yard lamps and the lights in the buildings are on */
  areLampsOn: boolean;
  precipitation: Precipitation;
  /** 0 to 1: how hard it rains or snows */
  intensity: number;
  /** 0 to 1: how much of the sky fair-weather clouds fill */
  clouds: number;
  /** 0 clear to 1 solid cloud */
  overcast: number;
  /** 0 clear to 1 thick fog */
  fog: number;
  windMps: number;
  /** Hours since midnight by the sun, for who is on shift */
  hour: number;
  /** 0 dry to 1 soaked, with puddles */
  wet: number;
  /** 0 to 1: ice on everything outdoors */
  ice: number;
  /** 0 bare ground to 1 winter snow cover */
  snowCover: number;
}

/** The parts of a weather event that show on camera */
export interface CctvWeatherEvent {
  type: string;
  severity: 'minor' | 'moderate' | 'severe';
}

const SEVERITY = { minor: 0.35, moderate: 0.65, severe: 1 } as const;
/** End of civil twilight. Below this sun elevation the camera flips to infrared. */
const INFRARED_BELOW_DEG = -6;
const LAMPS_BELOW_DEG = 1;
const PRECIPITATION: Readonly<Record<string, Precipitation>> = { rain: 'rain', storm: 'rain', ice: 'sleet', snow: 'snow', hail: 'hail' };

const ramp = (value: number, from: number, to: number): number => Math.max(0, Math.min(1, (value - from) / (to - from)));

/** Snow lying on the ground by the calendar, from the station's climate */
export function snowCover({ climate }: Pick<CctvSite, 'climate'>, date: Date): number {
  if (!climate.snow) return 0;
  const { startsDay, fullDay, thawsDay, goneDay } = climate.snow;
  const day = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86_400_000;

  return Math.max(ramp(day, startsDay, fullDay), 1 - ramp(day, thawsDay, goneDay));
}

/** Fair-weather cloud that comes and goes over some hours: the same at the same moment on every visit */
function fairClouds({ latitude, climate }: CctvSite, utcMs: number): number {
  const hours = utcMs / 3_600_000 / 5;
  const at = (n: number): number => {
    const x = Math.sin((n % 9973) * 12.9898 + latitude) * 43758.5453;
    return x - Math.floor(x);
  };
  const f = hours - Math.floor(hours);
  const mix = at(Math.floor(hours)) * (1 - f) + at(Math.floor(hours) + 1) * f;

  return Math.min(1, Math.max(0, climate.cloudiness + (mix - 0.5) * 0.7));
}

export function cctvConditions(site: CctvSite, clockMs: number, events: readonly CctvWeatherEvent[], windMps: number): CctvConditions {
  const utc = new Date(clockMs + site.clockToUtcHours * 3_600_000);
  const bodies = skyBodies(site.latitude, site.longitude, utc);
  let precipitation: Precipitation = 'none';
  let intensity = 0;
  let overcast = 0;
  let fog = 0;
  let wet = site.climate.damp;
  let ice = 0;
  let fallen = 0;
  for (const { type, severity } of events) {
    const strength = SEVERITY[severity];
    if (type in PRECIPITATION) {
      const kind = PRECIPITATION[type];
      if (strength > intensity) [precipitation, intensity] = [kind, strength];
      overcast = Math.max(overcast, 0.6 + 0.4 * strength);
      fog = Math.max(fog, (kind === 'snow' ? 0.4 : 0.25) * strength);
      if (kind === 'snow') fallen = Math.max(fallen, 0.45 + 0.55 * strength);
      else wet = Math.max(wet, 0.5 + 0.5 * strength);
      if (kind === 'sleet') ice = Math.max(ice, 0.4 + 0.6 * strength);
    } else if (type === 'fog' || type === 'dust') {
      overcast = Math.max(overcast, 0.8);
      fog = Math.max(fog, strength);
    }
  }
  const { elevation } = bodies.sun;

  return {
    ...bodies,
    isInfrared: elevation < INFRARED_BELOW_DEG,
    areLampsOn: elevation < LAMPS_BELOW_DEG,
    precipitation,
    intensity,
    clouds: fairClouds(site, utc.getTime()),
    overcast,
    fog,
    windMps,
    hour: (utc.getUTCHours() + utc.getUTCMinutes() / 60 + site.longitude / 15 + 24) % 24,
    wet,
    ice,
    snowCover: Math.max(snowCover(site, utc), fallen),
  };
}
