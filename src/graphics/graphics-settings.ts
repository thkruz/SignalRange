/**
 * @file graphics-settings - Every graphics setting of 3D places, with its value in each of the five presets
 * @description This table is the only place that says what a preset does. The settings screen is made from it too. A preset
 * may cost looks but never information: whatever a mission asks the player to see is visible in all of them.
 */

export interface GraphicsSettings {
  /** Part of the full number of pixels on each side */
  readonly scale: number;
  /** Most real pixels to one on the page. Above 2 the picture may also be as large as 4K. */
  readonly density: number;
  /** Samples for smooth edges, 0 for none */
  readonly edges: number;
  /** Dark corners where things touch: the costliest effect */
  readonly contactShading: boolean;
  readonly glow: boolean;
  /** Shine, reflections and shadows of lamps. Without it, a cheaper light. */
  readonly fullLight: boolean;
  /** Size of shadow pictures, compared to the normal one */
  readonly shadows: number;
  /** How far away things keep all their triangles, compared to the normal distance */
  readonly detail: number;
  /** Marks on the lens, wet ground and the like */
  readonly extras: boolean;
}

export const PRESET_NAMES = { potato: 'Potato', low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' } as const;
export type Preset = keyof typeof PRESET_NAMES;
/** `auto` follows the speed of the computer; `custom` are the player's own values */
export type GraphicsChoice = 'auto' | Preset | 'custom';
const ORDER = Object.keys(PRESET_NAMES) as Preset[];

type Value = number | boolean;
export interface SettingRow {
  readonly key: keyof GraphicsSettings;
  readonly label: string;
  readonly note: string;
  readonly options: readonly (readonly [value: Value, label: string])[];
  /** Potato, Low, Medium, High, Ultra */
  readonly presets: readonly [Value, Value, Value, Value, Value];
}

const ON_OFF = [
  [false, 'Off'],
  [true, 'On'],
] as const;

export const SETTING_ROWS: readonly SettingRow[] = [
  {
    key: 'scale',
    label: 'Picture size',
    note: 'A smaller picture is much faster and less sharp.',
    options: [
      [0.5, '50%'],
      [0.6, '60%'],
      [0.8, '80%'],
      [1, '100%'],
    ],
    presets: [0.5, 1, 1, 1, 1],
  },
  {
    key: 'density',
    label: 'Sharpness on dense screens',
    note: 'Matters on 4K, laptop and tablet screens.',
    options: [
      [1, 'Standard'],
      [1.5, 'Sharp'],
      [2, 'Very sharp'],
      [3, 'Full, up to 4K'],
    ],
    presets: [1, 1, 1.5, 2, 3],
  },
  {
    key: 'edges',
    label: 'Smooth edges',
    note: 'Without it, thin cables and ropes look broken.',
    options: [
      [0, 'Off'],
      [2, '2x'],
      [4, '4x'],
      [8, '8x'],
    ],
    presets: [2, 2, 2, 4, 8],
  },
  { key: 'contactShading', label: 'Contact shading', note: 'Soft dark corners where things touch. Costs the most.', options: ON_OFF, presets: [false, false, false, true, true] },
  { key: 'glow', label: 'Glow', note: 'Light around bright lamps and screens.', options: ON_OFF, presets: [false, false, false, true, true] },
  {
    key: 'fullLight',
    label: 'Lighting',
    note: 'Full light has shine, reflections and lamp shadows.',
    options: [
      [false, 'Simple'],
      [true, 'Full'],
    ],
    presets: [false, false, true, true, true],
  },
  {
    key: 'shadows',
    label: 'Shadows',
    note: 'Fine shadows need more graphics memory.',
    options: [
      [0.5, 'Coarse'],
      [1, 'Normal'],
      [2, 'Fine'],
    ],
    presets: [0.5, 0.5, 1, 1, 2],
  },
  {
    key: 'detail',
    label: 'Distant detail',
    note: 'How far away plants and equipment keep their full shape.',
    options: [
      [0.4, 'Near'],
      [1, 'Normal'],
      [2, 'Far'],
    ],
    presets: [0.4, 0.4, 0.4, 1, 2],
  },
  { key: 'extras', label: 'Weather and lens effects', note: 'Marks on the lens and fine detail on the ground.', options: ON_OFF, presets: [false, false, true, true, true] },
];

const column = (at: number): GraphicsSettings => Object.fromEntries(SETTING_ROWS.map(({ key, presets }) => [key, presets[at]])) as unknown as GraphicsSettings;

export const PRESETS = Object.fromEntries(ORDER.map((name, at) => [name, column(at)])) as Record<Preset, GraphicsSettings>;

/** The same settings with values that the settings screen offers. Automatic also has sizes in between, and a saved file may hold anything. */
export function offered(settings: unknown): GraphicsSettings {
  const given = (typeof settings === 'object' && settings !== null ? settings : {}) as Record<string, unknown>;

  return Object.fromEntries(
    SETTING_ROWS.map(({ key, options, presets }) => {
      const value = given[key];
      if (typeof value !== typeof presets[0] || Number.isNaN(value)) return [key, presets[2]];
      if (typeof value === 'boolean') return [key, value];
      const away = (option: Value): number => Math.abs(Number(option) - Number(value));

      return [key, options.reduce((best, next) => (away(next[0]) < away(best[0]) ? next : best))[0]];
    })
  ) as unknown as GraphicsSettings;
}

export function isChoice(value: unknown): value is GraphicsChoice {
  return value === 'auto' || value === 'custom' || ORDER.includes(value as Preset);
}

export function choiceName(choice: GraphicsChoice): string {
  return choice === 'auto' ? 'Automatic' : choice === 'custom' ? 'Custom' : PRESET_NAMES[choice];
}

/** Most pictures a second; `screen` is as many as the screen shows */
export type FrameLimit = 30 | 60 | 'screen';

/** What a 3D place on this page draws with right now */
export interface GraphicsNow {
  /** The preset nearest to it */
  readonly preset: Preset;
  readonly settings: GraphicsSettings;
}

let now: GraphicsNow | null = null;

export function tellGraphics(next: GraphicsNow): void {
  now = next;
}

/** Null while no 3D place was open on this page */
export function graphicsNow(): GraphicsNow | null {
  return now;
}
