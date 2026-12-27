import {
  choiceName,
  type FrameLimit,
  type GraphicsChoice,
  type GraphicsSettings,
  graphicsNow,
  offered,
  PRESET_NAMES,
  PRESETS,
  SETTING_ROWS,
} from '@app/graphics/graphics-settings';
import { displayPreferences } from './display-preferences';

const FRAME_LIMITS: readonly [FrameLimit, string][] = [
  ['screen', 'Screen rate'],
  [60, '60'],
  [30, '30'],
];

const option = (value: string | number, label: string): string => `<option value="${value}">${label}</option>`;
const row = (id: string, label: string, options: string, note: string): string =>
  `<label class="game-setting-select" for="setting-${id}"><span>${label}</span><select id="setting-${id}" aria-describedby="setting-${id}-note">${options}</select></label><p id="setting-${id}-note" class="game-menu-note">${note}</p>`;

/** The five presets, Automatic and every setting alone */
export function graphicsHtml(): string {
  const choices =
    option('auto', choiceName('auto')) +
    Object.entries(PRESET_NAMES)
      .map(([key, label]) => option(key, label))
      .join('') +
    option('custom', choiceName('custom'));

  return `<section class="game-settings-section"><h2>Graphics</h2>
    ${row('graphics', 'Quality', choices, 'Automatic turns effects off to keep 60 pictures a second, and never goes above High. A quality you choose stays, even when it is slower.')}
    <p id="setting-graphics-now" class="game-menu-note" role="status"></p>
    ${row('frame-limit', 'Most pictures a second', FRAME_LIMITS.map(([value, label]) => option(value, label)).join(''), 'A limit saves battery and keeps the fan quiet.')}
    <details id="setting-graphics-each" class="game-settings-details"><summary>Change each setting</summary>${SETTING_ROWS.map(({ key, label, note, options }) =>
      row(`graphics-${key}`, label, options.map(([, name], at) => option(at, name)).join(''), note)
    ).join('')}</details></section>`;
}

/** What the player sees now, in values that the lists offer */
function shown(): GraphicsSettings {
  const { graphics, customGraphics } = displayPreferences.prefs;
  if (graphics === 'custom') return customGraphics;

  return graphics === 'auto' ? offered(graphicsNow()?.settings) : PRESETS[graphics];
}

export function bindGraphics(root: HTMLElement): void {
  const choice = root.querySelector<HTMLSelectElement>('#setting-graphics')!;
  const limit = root.querySelector<HTMLSelectElement>('#setting-frame-limit')!;
  const each = SETTING_ROWS.map((setting) => ({ ...setting, list: root.querySelector<HTMLSelectElement>(`#setting-graphics-${setting.key}`)! }));

  const show = (): void => {
    const { graphics } = displayPreferences.prefs;
    const now = graphicsNow();
    choice.value = graphics;
    // Nobody can choose Custom without a value of their own
    choice.querySelector<HTMLOptionElement>('[value="custom"]')!.hidden = graphics !== 'custom';
    root.querySelector('#setting-graphics-now')!.textContent =
      graphics !== 'auto' ? '' : now ? `Now using: ${PRESET_NAMES[now.preset]}` : 'Automatic measures your computer in the first 3D place that you open.';
    const settings = shown();
    for (const { key, options, list } of each) list.value = String(options.findIndex(([value]) => value === settings[key]));
  };

  limit.value = String(displayPreferences.prefs.frameLimit);
  limit.onchange = () => displayPreferences.set({ frameLimit: limit.value === 'screen' ? 'screen' : (Number(limit.value) as FrameLimit) });
  choice.onchange = () => {
    displayPreferences.set({ graphics: choice.value as GraphicsChoice });
    show();
  };
  for (const { key, options, list } of each) {
    list.onchange = () => {
      displayPreferences.set({ graphics: 'custom', customGraphics: { ...shown(), [key]: options[Number(list.value)][0] } });
      show();
    };
  }
  root.querySelector<HTMLDetailsElement>('#setting-graphics-each')!.open = displayPreferences.prefs.graphics === 'custom';
  show();
}

/** For problem reports: what was chosen, and what was drawn with */
export function describeGraphics(): string {
  const { graphics, frameLimit } = displayPreferences.prefs;
  const now = graphicsNow();
  const values = now ? SETTING_ROWS.map(({ key }) => `${key} ${now.settings[key]}`).join(', ') : 'no 3D place';

  return `${choiceName(graphics)}; ${now ? `${PRESET_NAMES[now.preset]}; ` : ''}${values}; limit ${frameLimit}`;
}
