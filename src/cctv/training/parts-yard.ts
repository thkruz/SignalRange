import type { CctvSite, Triple } from '../cctv-sites';
import type { PartView } from './part-views';

/** What every yard has, wherever it stands */
const GENERATOR = {
  id: 'generator',
  name: 'Standby generator',
  does: 'When the power line fails, it starts by itself and takes over within seconds. Batteries indoors carry the equipment until then.',
  check: 'Fuel, coolant heater, starter battery, and an exhaust and air inlet clear of snow.',
} as const;
const TRANSFORMER = {
  id: 'power',
  name: 'Transformer and switch cabinet',
  does: 'The transformer brings the voltage of the power line down to what the station uses. The cabinet beside it splits the supply and can cut it off.',
  check: 'Humming that has changed, oil on the pad, open doors. Only a qualified electrician opens these.',
} as const;
const TIMING = {
  id: 'timing',
  name: 'GPS timing antenna',
  does: 'It receives GPS time. The station clock follows it, and every frequency you set follows the station clock.',
  check: 'A clear view of the sky and no snow or birds on top. Without GPS the clock runs on alone and slowly drifts.',
} as const;
const METER = {
  id: 'meter',
  name: 'Utility meter',
  does: 'Power from the grid is counted here before it reaches the station. The meter reading tells how much energy the station used.',
  check: 'An unbroken seal, a closed cover and a lit display. The meter belongs to the power company, so leave the seal alone.',
} as const;
const CELLULAR = {
  id: 'cellular',
  name: 'Cellular antenna',
  does: 'It links the station to the mobile phone network. If the main data line fails, the control center can still reach the station this way.',
  check: 'An upright antenna, a tight bracket, and a cable that hangs in a loop so that water drips off.',
} as const;
const TERMINAL = {
  id: 'offset-terminal',
  name: 'Offset-feed terminal',
  does: 'The horn sits below the beam, not in front of the dish, so nothing blocks the signal. The dish therefore looks lower than it really points. The transmitter and the receiver sit right at the horn.',
  check: 'Tight clamps on the mast, a horn window without cracks, and connectors wrapped against water.',
} as const;
const RADOME = {
  id: 'radome',
  name: 'Radome',
  does: 'A complete antenna turns inside this shell, out of reach of wind and snow. Radio waves pass through the thin panels with little loss, as long as the shell is dry.',
  check: 'Before you go in, stop the antenna and mute its transmitter. Outside, look for wet or snowy panels: they cost signal.',
} as const;
const CABLES = {
  id: 'cable-route',
  name: 'Cable route to the building',
  does: 'Signal, control and power run this way between the antenna and the equipment room. Every meter costs signal, so the route is short.',
  check: 'Loose covers, standing water, chewed jackets, and earth straps that are still connected.',
} as const;

const YARDS: Readonly<Record<string, readonly PartView[]>> = {
  'vermont/': [
    {
      ...CABLES,
      from: [-0.6, 1.9, -1.2],
      to: [-3.2, 0, -4.2],
      fov: 44,
      labels: [
        { text: 'Trench cover', at: [-3.45, -0.05, -4.43] },
        { text: 'Bollard', at: [-4.45, 0.63, -4.84] },
      ],
    },
    {
      ...TERMINAL,
      from: [9.7, 1.6, 18.2],
      to: [12.5, 1.85, 18.0],
      fov: 46,
      labels: [
        { text: 'Horn', at: [12.15, 1.99, 18.73] },
        { text: 'Transmitter and receiver', at: [12.02, 1.93, 18.97] },
        { text: 'Feed boom', at: [12.33, 1.56, 18.24] },
        { text: 'Offset dish', at: [12.73, 2.42, 17.03] },
      ],
    },
    {
      ...RADOME,
      from: [25.5, 2.2, 22.5],
      to: [32, 3.4, 16.5],
      fov: 50,
      labels: [
        { text: 'Radome panel', at: [29.61, 3.95, 18.74] },
        { text: 'Door to the antenna', at: [30.41, 1.4, 18.73] },
        { text: 'Equipment room', at: [29.38, 0.88, 16.51] },
      ],
    },
    {
      ...TRANSFORMER,
      from: [-6.2, 2, -9.4],
      to: [-8.5, 0.9, -13.6],
      fov: 38,
      labels: [
        { text: 'Transformer', at: [-9.0, 0.64, -13.41] },
        { text: 'Switch cabinet', at: [-7.93, 0.68, -13.41] },
      ],
    },
  ],
  'maine/': [
    {
      ...TERMINAL,
      from: [11.6, 1.6, 13.9],
      to: [14.3, 1.85, 13.9],
      fov: 46,
      labels: [
        { text: 'Horn', at: [13.95, 1.88, 14.62] },
        { text: 'Transmitter and receiver', at: [13.8, 1.82, 14.85] },
        { text: 'Feed boom', at: [14.23, 1.46, 14.06] },
        { text: 'Offset dish', at: [14.59, 2.4, 12.98] },
      ],
    },
    {
      ...TRANSFORMER,
      from: [-3.6, 2, -11.4],
      to: [-6.2, 0.9, -15.6],
      fov: 38,
      labels: [
        { text: 'Switch cabinet', at: [-6.66, 0.69, -15.41] },
        { text: 'Transformer', at: [-5.53, 0.69, -15.41] },
      ],
    },
  ],
  'galway/': [
    {
      ...CABLES,
      from: [-0.6, 2.2, -2.6],
      to: [-3.4, 0.5, -5.4],
      fov: 44,
      labels: [
        { text: 'Cable tray', at: [-2.49, 0.64, -4.75] },
        { text: 'Entry to the building', at: [-4.16, 0.71, -9.01] },
      ],
    },
    {
      ...TERMINAL,
      from: [11.6, 1.6, 14.2],
      to: [13.8, 1.85, 12.6],
      fov: 46,
      labels: [
        { text: 'Horn', at: [13.97, 1.68, 13.3] },
        { text: 'Transmitter and receiver', at: [13.99, 1.57, 13.56] },
        { text: 'Feed boom', at: [13.83, 1.3, 12.82] },
        { text: 'Offset dish', at: [13.5, 2.41, 11.66] },
      ],
    },
    {
      ...RADOME,
      from: [6.5, 2.2, -5],
      to: [13, 3.4, -11],
      fov: 50,
      labels: [
        { text: 'Radome panel', at: [10.29, 3.96, -9.16] },
        { text: 'Door to the antenna', at: [11.41, 1.39, -8.77] },
        { text: 'Equipment room', at: [10.38, 0.7, -10.98] },
      ],
    },
    {
      ...TRANSFORMER,
      from: [-16.4, 1.9, -0.4],
      to: [-18.6, 0.9, -4.4],
      fov: 38,
      labels: [
        { text: 'Switch cabinet', at: [-18.44, 0.68, -3.55] },
        { text: 'Transformer', at: [-18.41, 0.65, -4.65] },
      ],
    },
  ],
  'shetland/': [
    {
      ...CABLES,
      from: [0.2, 2.2, -2.8],
      to: [-2.6, 0.5, -5.2],
      fov: 44,
      labels: [
        { text: 'Cable tray', at: [-1.8, 0.54, -4.76] },
        { text: 'Entry to the building', at: [-3.66, 0.55, -5.32] },
      ],
    },
    {
      ...TERMINAL,
      from: [6.8, 1.6, 10.5],
      to: [9.4, 1.85, 9.6],
      fov: 46,
      labels: [
        { text: 'Horn', at: [9.28, 1.43, 10.29] },
        { text: 'Transmitter and receiver', at: [9.22, 1.32, 10.52] },
        { text: 'Feed boom', at: [9.28, 1.14, 9.82] },
        { text: 'Offset dish', at: [9.29, 2.38, 8.68] },
      ],
    },
  ],
};

/** Close-ups of units that stand differently at every site. Places are meters from the unit: x to its right, y up, z out of its front. */
const UNIT_VIEWS: Readonly<Record<string, PartView>> = {
  'gps-antenna': {
    ...TIMING,
    from: [-0.75, 0.55, 2.1],
    to: [0.1, 0.02, 0.1],
    fov: 34,
    labels: [
      { text: 'GPS antenna', at: [0, 0.26, 0.2] },
      { text: 'Mount', at: [0, -0.1, 0.09] },
    ],
  },
  'lte-antenna': {
    ...CELLULAR,
    from: [0.55, 0.3, 1.3],
    to: [-0.05, 0.05, 0.05],
    fov: 34,
    labels: [
      { text: 'Cellular antenna', at: [0, 0.22, 0.05] },
      { text: 'Bracket', at: [0.02, -0.04, 0.02] },
    ],
  },
  'utility-meter-us': {
    ...METER,
    from: [1.2, 1.75, 2.9],
    to: [0.2, 1.1, 0.1],
    fov: 46,
    labels: [
      { text: 'Meter', at: [-0.15, 1.64, 0.2] },
      { text: 'Main switch', at: [0.16, 1.6, 0.13] },
      { text: 'Supply from the power line', at: [-0.15, 2.05, 0.1] },
      { text: 'Ground rod', at: [0.9, 0.3, 0.3] },
    ],
  },
  'utility-meter-eu': {
    ...METER,
    from: [1.2, 1.7, 2.2],
    to: [0.15, 0.8, 0.1],
    fov: 42,
    labels: [
      { text: 'Meter', at: [0, 1.3, 0.22] },
      { text: 'Supply cable', at: [-0.1, 0.4, 0.06] },
      { text: 'Ground rod', at: [0.6, 0.3, 0.3] },
    ],
  },
  generator: {
    ...GENERATOR,
    from: [-2.4, 2.0, 3.8],
    to: [0, 0.7, 0],
    fov: 40,
    labels: [
      { text: 'Control panel', at: [0.63, 1.06, 0.42] },
      { text: 'Radiator', at: [-1.02, 0.9, 0.05] },
      { text: 'Exhaust', at: [-0.73, 1.52, 0] },
      { text: 'Fuel tank in the base', at: [0.1, 0.24, 0.5] },
    ],
  },
};

function unitParts({ units }: CctvSite): readonly PartView[] {
  return units.flatMap(({ name, east, north, up = 0, turn = 0 }) => {
    const view = UNIT_VIEWS[name];
    if (!view) return [];
    const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
    const place = ([x, y, z]: Triple): Triple => [east + x * cos + z * sin, up + y, z * cos - x * sin - north];
    return [{ ...view, from: place(view.from), to: place(view.to), labels: view.labels.map((label) => ({ ...label, at: place(label.at) })) }];
  });
}

export function yardParts(site: CctvSite): readonly PartView[] {
  return [...(YARDS[site.assets] ?? []), ...unitParts(site)];
}
