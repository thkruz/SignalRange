import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, Locator, Page } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { isMinimalHud, openLogbookMission, putDownHeld, waitForObjectiveComplete } from './ham-sdr-helpers';
import { dismissDialogIfPresent, waitForQuizToAppear, waitForSimulationReady } from './simulation-helpers';
import { advanceInRealTime, advanceUntil, simAdvance } from './test-clock';

/**
 * Shared helpers for the Campaign 3 Technician (ham-tech-sNN) full-completion specs.
 * Everything is driven through the Station tab by data-testid (scheme documented in
 * src/pages/mission-control/tabs/ham-station-tab.ts). The tab is a drawn bench: a control only
 * exists in the Close-up of the device or cable it belongs to, so every helper goes through
 * reveal(), which selects the owner on the bench first (or opens the Notebook). Quiz answers come from the same JSON
 * the scenarios are built from, matched on the displayed question stem.
 */

export const HAM_CAMPAIGN = 'ham-sdr';

interface QuizItem {
  localId: string;
  stem: string;
  options: string[];
  correctIndex: number;
}

let quizItems: QuizItem[] | null = null;

function items(): QuizItem[] {
  if (quizItems) return quizItems;
  const read = <T>(name: string): T => JSON.parse(readFileSync(join(process.cwd(), 'src/campaigns/ham-sdr/quiz', name), 'utf8')) as T;
  // O2 and O3 keep their own items; their official rows take the wording from the pool
  const pool = read<{ questions: { id: string; stem: string; options: string[]; correctIndex: number }[] }>('technician-pool.json').questions;
  const opening = read<{ items: (Partial<QuizItem> & { localId: string; officialId?: string; question?: string })[] }>('c3-opening-items.json').items.map(
    (i) => (i.officialId ? { ...pool.find((q) => q.id === i.officialId), localId: i.localId } : { ...i, stem: i.question }) as QuizItem
  );
  quizItems = [...read<{ items: QuizItem[] }>('c3-quiz-items.json').items, ...opening];

  return quizItems;
}

/** Mirrors ui-kit tid(): runs of characters outside [A-Za-z0-9_-] become one dash */
export const tid = (...parts: (string | number)[]): string => parts.map((p) => String(p).replace(/[^a-zA-Z0-9_-]+/gu, '-')).join('-');

const norm = (s: string): string => s.replace(/\s+/gu, ' ').trim();

// ---- Bench navigation: one Close-up at a time, worksheets/cards/log in the Notebook ----

/** Notebook ids and where they live: a kit object beside the bench and its page (field-kit.ts BENCH_KIT) */
const NOTEBOOK_PAGES: { prefix: string; kit: 'logbook' | 'cards'; page: string }[] = [
  { prefix: 'ham-ws-', kit: 'logbook', page: 'ham-worksheets' },
  { prefix: 'ham-log-', kit: 'logbook', page: 'ham-log' },
  { prefix: 'ham-card-', kit: 'cards', page: 'ham-cards' },
];

async function isShown(page: Page, testId: string): Promise<boolean> {
  const l = page.getByTestId(testId).first();

  return l.isVisible();
}

/** Instrument panels the close-up offers to pick up (bench/instrument-face.ts), by test id prefix */
const INSTRUMENT_PREFIXES: Record<string, string> = {
  'ham-meter-': 'meter',
  'ham-swr-': 'swr',
  'ham-analyzer-': 'analyzer',
  'ham-antenna-': 'antenna',
  'ham-board-': 'board',
  'ham-dc-': 'dc',
  'ham-packet-': 'packet',
  'ham-sat-': 'satellite',
};

/** True when the control sits on the instrument held up fullscreen right now */
async function onHeldInstrument(page: Page, testId: string): Promise<boolean> {
  if (!Object.keys(INSTRUMENT_PREFIXES).some((p) => testId.startsWith(p))) return false;

  return await page
    .locator('.immersive-instrument[open], .immersive-laptop[open]')
    .getByTestId(testId)
    .first()
    .isVisible()
    .catch(() => false);
}

/** With the owning device selected, pick up the instrument that carries this control. True when it shows. */
async function pickUpInstrument(page: Page, testId: string): Promise<boolean> {
  const prefix = Object.keys(INSTRUMENT_PREFIXES).find((p) => testId.startsWith(p));
  if (!prefix) return false;
  const operate = page.getByTestId(`ham-inst-${INSTRUMENT_PREFIXES[prefix]}-operate`);
  if (!(await operate.isVisible().catch(() => false))) return false;
  await operate.click();

  return isShown(page, testId);
}

/** Put down everything held, topmost first (a radio's front panel sits over its bench close-up) */
async function putDownAll(page: Page): Promise<void> {
  const held = page.locator('.immersive-view[open] .immersive-leave');
  for (
    let i = 0;
    i < 4 &&
    (await held
      .last()
      .isVisible()
      .catch(() => false));
    i++
  )
    await held.last().click();
}

// ---- The 3D bench: every action is in the menu of the part (right click), by its action id ----

/** Whether the bench is the 3D one, once its room has loaded: a control asked for straight away finds no bench yet */
const is3d = async (page: Page): Promise<boolean> => {
  const scene = page.locator('[data-testid="ham-bench-scene"][data-bench="3d"]');
  if (await page.locator('.ham-bench-host').count()) await scene.waitFor({ state: 'attached', timeout: 30000 }).catch(() => undefined);

  return (await scene.count()) > 0;
};

const still3d = async (page: Page): Promise<void> => {
  await page.waitForFunction(() => (window as unknown as { __bench3d?: { walking(): boolean } }).__bench3d?.walking() === false, null, { timeout: 30000 });
};

/** Everything put down and back at the bench, with no menu open */
async function clear3d(page: Page): Promise<void> {
  await dismissDialogIfPresent(page);
  await ensureBench(page);
  await putDownAll(page);
  const side = page.getByTestId('ham-closeup-close');
  if (await side.isVisible().catch(() => false)) await side.dispatchEvent('click');
  const back = page.locator('.pv-panel [data-back]');
  if (await back.isVisible().catch(() => false)) await back.click();
  await still3d(page);
}

/** Places beside an antenna that stands away from the bench */
const AWAY_SPOTS = ['dipole', 'yagi', 'mast'];

/** The shape of a part, from a place in the room where it can be reached */
async function shape3d(page: Page, testId: string): Promise<Locator | null> {
  const el = page.getByTestId(testId).first();
  for (const spot of ['', 'work', 'under-bench', 'wall-plate', 'wall-antenna', ...AWAY_SPOTS]) {
    if (spot) {
      const button = page.getByTestId(`ham-bench-spot-${spot}`);
      if (!(await button.isVisible().catch(() => false))) continue;
      await button.click();
      await still3d(page);
    }
    if (await el.count()) return el;
  }

  return null;
}

/** Choose an action of a part; false when the part or the action is not there */
async function choose3d(page: Page, id: string, action: string): Promise<boolean> {
  await clear3d(page);
  for (const kind of ['dev', 'conn']) {
    const el = await shape3d(page, tid(`ham-bench-${kind}`, id));
    if (!el) continue;
    await el.dispatchEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    const name = action === 'look' ? action : `do:${action}`;
    const item = page.locator(`.pp-menu-item[data-item="${name}"]`).first();
    if (await item.isVisible().catch(() => false)) {
      await item.click();
      if (action === 'look') await still3d(page);

      return true;
    }
    await page.keyboard.press('Escape');
  }

  return false;
}

const ids3d = (page: Page): Promise<string[]> =>
  page
    .locator('[data-testid^="ham-bench-dev-"], [data-testid^="ham-bench-conn-"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-dev') ?? e.getAttribute('data-conn') ?? ''));

/** `ham-conn-<id>-<verb>` as an action of the 3D bench */
async function verb3d(page: Page, testId: string, hints: string[]): Promise<void> {
  const [, name, verb] = /^ham-conn-(.+)-(inspect|seat|disconnect|power|dctest|repair)$/u.exec(testId) ?? [];
  if (!verb) throw new Error(`verb3d: ${testId} has no action on the 3D bench`);
  const action = { inspect: 'look', repair: `repair:${name}` }[verb] ?? verb;
  await clear3d(page);
  for (const id of new Set([...hints, ...(verb === 'repair' ? await ids3d(page) : [])])) if (await choose3d(page, id, action)) return;
  throw new Error(`verb3d: nothing on the 3D bench offers ${testId}`);
}

/** Open the instrument of a part that has this control */
async function tool3d(page: Page, testId: string, hints: string[]): Promise<boolean> {
  await clear3d(page);
  const prefix = Object.keys(INSTRUMENT_PREFIXES).find((p) => testId.startsWith(p)) ?? '';
  const action = testId.startsWith('ham-packet-')
    ? 'program:packet'
    : testId.startsWith('ham-sat-')
      ? 'program:satellite'
      : testId.startsWith('ham-radio-')
        ? 'tool:radio'
        : `tool:${INSTRUMENT_PREFIXES[prefix] ?? 'radio'}`;
  // The control of an antenna names it: go straight there
  const named = /^ham-antenna-(.+)-[a-z]+$/u.exec(testId)?.[1];
  const ids = new Set([...hints, ...(named ? [named] : []), ...(await ids3d(page))]);
  const seen = new Set<string>();
  const tryAll = async (): Promise<boolean> => {
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      if ((await choose3d(page, id, action)) && ((await appears(page, testId)) || (await pickUpInstrument(page, testId)))) return true;
    }

    return false;
  };
  if (await tryAll()) return true;
  // An antenna in the yard is out of sight from the table
  for (const spot of AWAY_SPOTS) {
    const button = page.getByTestId(`ham-bench-spot-${spot}`);
    if (!(await button.isVisible().catch(() => false))) continue;
    await button.click();
    await still3d(page);
    for (const id of await ids3d(page)) ids.add(id);
  }

  return await tryAll();
}

const appears = (page: Page, testId: string): Promise<boolean> =>
  page
    .getByTestId(testId)
    .first()
    .waitFor({ state: 'visible', timeout: 1500 })
    .then(
      () => true,
      () => false
    );

/**
 * Inspect a device or cable on the bench drawing (a click only selects it; a double-click opens the close-up
 * over the bench); false when it is not drawn at this location
 */
export async function benchSelect(page: Page, id: string): Promise<boolean> {
  await ensureBench(page);
  if (await is3d(page)) return await choose3d(page, id, 'look');
  for (const kind of ['dev', 'conn']) {
    const el = page.getByTestId(tid(`ham-bench-${kind}`, id));
    if ((await el.count()) === 0) continue;
    const open = await page.getByTestId('ham-station-side').isVisible();
    if ((await el.getAttribute('aria-pressed')) !== 'true' || !open) await el.dispatchEvent('dblclick');

    return true;
  }

  return false;
}

/** The kind of a device drawn on the bench, or null when it is not drawn here */
export const benchKind = (page: Page, id: string): Promise<string | null> =>
  page
    .getByTestId(tid('ham-bench-dev', id))
    .first()
    .getAttribute('data-kind', { timeout: 1000 })
    .catch(() => null);

/**
 * Make a control visible and return it. Tries the hinted owners first, then every device and
 * cable at this location, then the other locations. Notebook ids open the Notebook tab.
 */
export async function reveal(page: Page, testId: string, hints: string[] = []): Promise<Locator> {
  // A control on the instrument already held in the player's hands needs nothing else
  if (await onHeldInstrument(page, testId)) return page.getByTestId(testId).first();
  await ensureBench(page);
  const target = page.getByTestId(testId).first();
  if (await isShown(page, testId)) return target;
  const notebook = NOTEBOOK_PAGES.find((p) => testId.startsWith(p.prefix));
  if (notebook) {
    // Pick the logbook or the cards up from the tray beside the bench, then turn to the page
    await putDownHeld(page);
    await page.locator(`[data-field-kit="${notebook.kit}"]`).click();
    const leaf = page.locator(`.field-kit-sheets [data-field-object="${notebook.page}"]`);
    if (!(await target.isVisible()) && (await leaf.isVisible().catch(() => false))) await leaf.click();
    await expect(target).toBeVisible({ timeout: 5000 });

    return target;
  }
  if (await is3d(page)) {
    if (await tool3d(page, testId, hints)) return target;
    throw new Error(`reveal: nothing on the 3D bench shows ${testId}`);
  }
  const tryHere = async (): Promise<boolean> => {
    for (const h of hints) if ((await benchSelect(page, h)) && ((await isShown(page, testId)) || (await pickUpInstrument(page, testId)))) return true;
    if ((await isShown(page, testId)) || (await pickUpInstrument(page, testId))) return true;
    const owners = await page
      .locator('[data-testid^="ham-bench-dev-"], [data-testid^="ham-bench-conn-"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-dev') ?? e.getAttribute('data-conn') ?? ''));
    for (const id of owners) if ((await benchSelect(page, id)) && ((await isShown(page, testId)) || (await pickUpInstrument(page, testId)))) return true;

    return false;
  };
  if (await tryHere()) return target;
  const here = await page.locator('[data-testid^="ham-loc-"][aria-pressed="true"]').first().getAttribute('data-testid');
  const locs = await page.locator('[data-testid^="ham-loc-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? ''));
  for (const loc of locs) {
    if (loc === here) continue;
    await page.getByTestId(loc).click();
    if (await tryHere()) return target;
  }
  if (here) await page.getByTestId(here).click();
  throw new Error(`reveal: no bench device or cable shows ${testId}`);
}

/** Click a control after revealing it */
const press = async (page: Page, testId: string, hints: string[] = []): Promise<void> => {
  if (testId.startsWith('ham-conn-') && !(await onHeldInstrument(page, testId))) {
    await ensureBench(page);
    if (await is3d(page)) return await verb3d(page, testId, hints);
  }
  await (await reveal(page, testId, hints)).click();
};

/** SDR receivers have no front panel: their controls are the SDR program on the laptop */
async function ensureBench(page: Page): Promise<void> {
  // Put down the logbook or the laptop; a bench close-up stays open (it is the bench, leaned over)
  const kinds = ['paper', 'computer', 'laptop', 'transceiver', 'instrument'];
  const open = page.locator(kinds.map((kind) => `.immersive-${kind}[open] .immersive-leave:visible`).join(', '));
  if (await open.count()) {
    for (const kind of kinds) {
      const leave = page.locator(`.immersive-${kind}[open] .immersive-leave`);
      if (await leave.isVisible()) await leave.click();
    }
  }
  if (await isShown(page, 'ham-station-tab')) return;
  const tab = page.locator('[data-tab-id="ham-station"]');
  if (await tab.isVisible()) await tab.click();
  else await putDownHeld(page);
  await expect(page.getByTestId('ham-station-tab')).toBeVisible();
}

/**
 * Sit at the bench laptop and start a program on it: its close-up offers "Open SignalBench" and "Open
 * Observations". Walks to the location the laptop is at when it is not drawn here.
 */
async function openLaptopProgram(page: Page, button: 'ham-open-sdr' | 'ham-open-observations'): Promise<void> {
  await ensureBench(page);
  if (await is3d(page)) {
    await clear3d(page);
    const id = await page.locator('[data-testid^="ham-bench-dev-"][data-kind="laptop"]').first().getAttribute('data-dev');
    if (!id || !(await choose3d(page, id, button === 'ham-open-sdr' ? 'program:signalbench' : 'program:observations*')))
      throw new Error(`openLaptopProgram: no ${button} on the 3D bench`);

    return;
  }
  const laptopHere = async (): Promise<boolean> => {
    const dev = page.locator('[data-testid^="ham-bench-dev-"][data-kind="laptop"]').first();
    if ((await dev.count()) === 0) return false;
    const id = (await dev.getAttribute('data-dev')) ?? '';

    return (await benchSelect(page, id)) && (await isShown(page, button));
  };
  if (!(await laptopHere())) {
    const locs = await page.locator('[data-testid^="ham-loc-"][aria-pressed="false"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? ''));
    let found = false;
    for (const loc of locs) {
      await putDownHeld(page);
      await page.getByTestId(loc).click();
      if (await laptopHere()) {
        found = true;
        break;
      }
    }
    if (!found) throw new Error(`openLaptopProgram: no laptop on the bench offers ${button}`);
  }
  await page.getByTestId(button).click();
}

const isSdr = async (page: Page, dev: string): Promise<boolean> => {
  if (await isShown(page, tid('ham-sdr', dev, 'freq'))) return true;
  await ensureBench(page);
  if (await is3d(page)) {
    await clear3d(page);
    await shape3d(page, tid('ham-bench-dev', dev));
  }
  return (await benchKind(page, dev)) === 'sdr';
};

/** Show the laptop SDR program for this receiver (it must be plugged into a running laptop) */
async function sdrControl(page: Page, dev: string, control: string): Promise<Locator> {
  const target = page.getByTestId(tid('ham-sdr', dev, control));
  if (await target.isVisible()) return target;
  await putDownAll(page);
  const tab = page.locator('[data-tab-id="sdr-console"]');
  if (await tab.isVisible()) await tab.click();
  else await openLaptopProgram(page, 'ham-open-sdr');
  await expect(target).toBeVisible();
  return target;
}

/** Open a tech scenario (e.g. 'ham-tech-s01') and start it. The station stays locked until the brief is opened: call reviewMissionBrief, then openStationTab. */
export async function openTechScenario(page: Page, missionControl: MissionControlPage, scenarioId: string): Promise<void> {
  await missionControl.gotoScenario(HAM_CAMPAIGN, scenarioId);
  await waitForSimulationReady(page);
  await missionControl.dismissDialogIfPresent();
}

export async function openStationTab(page: Page, missionControl: MissionControlPage): Promise<void> {
  if (await isMinimalHud(page)) {
    // Bench HUD: no asset tree or tab bar; with everything put down the bench is on screen
    await ensureBench(page);

    return;
  }
  await missionControl.selectGroundStation('K0XQW-HOME');
  await missionControl.selectTab('ham-station');
  await expect(page.getByTestId('ham-station-tab')).toBeVisible({ timeout: 15000 });
}

/** review-mission-brief objective: open then close the brief (unlocks the station in the asset tree). */
export async function reviewMissionBrief(page: Page, missionControl: MissionControlPage, title = 'Read the Mission Brief'): Promise<void> {
  if (await isMinimalHud(page)) {
    // Bench HUD: the brief is the logbook's front page
    await openLogbookMission(page, 'brief');
    await expect(missionControl.missionBriefBox).toBeVisible();
  } else {
    await missionControl.openMissionBrief();
  }
  await missionControl.closeMissionBrief();
  await dismissDialogIfPresent(page);
  await waitForObjectiveComplete(missionControl, title);
}

/** The quiz item on the screen, and what the label of its correct option ends with */
export async function quizAnswer(page: Page): Promise<{ item: QuizItem; answer: RegExp }> {
  const question = norm((await page.locator('#quiz-question').textContent()) ?? '');
  const item = items().find((i) => norm(i.stem) === question);
  if (!item) throw new Error(`No quiz item for question: ${question}`);
  // Case counts ("mHz" and "MHz" can stand side by side), and no option may match as a part of another ("3525 kHz" in "0.003525 kHz")
  const text = item.options[item.correctIndex]
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    // Playwright cannot read a pattern with a quote mark in it
    .replace(/['"]/gu, '.')
    .replace(/\s+/gu, '\\s+');

  return { item, answer: new RegExp(`(?<![\\d.])${text}\\s*$`, 'u') };
}

/** Answer the next pending status-check quiz with the correct option from c3-quiz-items.json. Returns the localId. */
export async function answerTechQuiz(page: Page): Promise<string> {
  await putDownAll(page);
  await waitForQuizToAppear(page);
  const { item, answer } = await quizAnswer(page);
  const option = page.locator('.quiz-option-btn', { hasText: answer });
  await expect(option.first()).toBeVisible({ timeout: 10000 });
  await option.first().click();
  const next = page.locator('#quiz-continue-btn');
  await expect(next).toBeVisible({ timeout: 5000 });
  await next.click();
  await simAdvance(page, 100);
  await dismissDialogIfPresent(page);

  return item.localId;
}

export async function answerTechQuizzes(page: Page, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) ids.push(await answerTechQuiz(page));

  return ids;
}

/** Fill and submit a worksheet. Match fields take a record, choice fields a string, number fields a number. */
/** Tag a bench part with its job: select the part on the bench, then click the job button in the Close-up */
async function tagOnBench(page: Page, part: string, job: string): Promise<void> {
  await ensureBench(page);
  const btn = page.getByRole('button', { name: `${part}: ${job}`, exact: true });
  const shown = async (): Promise<boolean> => (await btn.count()) > 0 && (await btn.first().isVisible());
  if (!(await shown())) {
    // A close look at one part leaves the others out of the picture: list them from the bench
    if (await is3d(page)) await clear3d(page);
    const owners = await page.locator('[data-testid^="ham-bench-dev-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-dev') ?? ''));
    for (const dev of owners) if ((await benchSelect(page, dev)) && (await shown())) break;
  }
  if (!(await shown()) && (await is3d(page))) {
    // A click on the laptop opens its program, so its jobs stand in its menu
    await clear3d(page);
    const shape = await shape3d(page, 'ham-bench-dev-laptop');
    await shape?.dispatchEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    await page.getByRole('menuitem', { name: 'More' }).click();
    const name = `${part}: ${job}`;
    await page.getByRole('menuitem', { name }).or(page.getByRole('menuitemradio', { name })).click();

    return;
  }
  if (!(await shown())) throw new Error(`tagOnBench: no bench device offers the job "${job}" for ${part}`);
  await btn.first().click();
  await expect(btn.first()).toHaveAttribute('aria-pressed', 'true');
}

export async function submitWorksheet(page: Page, id: string, values: Record<string, string | number | Record<string, string>>): Promise<void> {
  for (const [field, v] of Object.entries(values)) {
    if (typeof v === 'number') {
      await (await reveal(page, `ham-ws-${id}-${field}`)).fill(String(v));
    } else if (typeof v === 'string') {
      await (await reveal(page, `ham-ws-${id}-${field}`)).selectOption(v);
    } else {
      for (const [key, val] of Object.entries(v)) {
        const row = await reveal(page, tid('ham-ws', id, field, key));
        if ((await row.evaluate((e) => e.tagName)) === 'SELECT') await row.selectOption(val);
        else await tagOnBench(page, key, val);
      }
    }
  }
  await (await reveal(page, `ham-ws-${id}-submit`)).click();
  await expect(page.getByTestId(`ham-ws-${id}-status`)).toContainText('correct', { timeout: 5000 });
}

/** Bench close-up: look closely, seat, repair */
export async function connectPorts(page: Page, a: { device: string; port: string }, b: { device: string; port: string }): Promise<void> {
  await ensureBench(page);
  if (await is3d(page)) {
    await clear3d(page);
    for (const [i, p] of [a, b].entries()) {
      const el = await shape3d(page, tid('ham-port', p.device, p.port));
      if (!el) throw new Error(`connectPorts: ${p.device}.${p.port} is not on the 3D bench`);
      await el.focus();
      await page.keyboard.press('Enter');
      if (i === 0) await expect(el).toHaveAttribute('data-held', '');
    }
    await expect(page.locator('[data-held]')).toHaveCount(0);

    return;
  }
  // Pick up one connector, then click the one it plugs into
  await (await reveal(page, tid('ham-port', a.device, a.port), [a.device])).dispatchEvent('click');
  await (await reveal(page, tid('ham-port', b.device, b.port), [b.device])).dispatchEvent('click');
}
export const inspectItem = (page: Page, id: string) => press(page, tid('ham-conn', id, 'inspect'), [id]);
export const seatConnection = (page: Page, id: string) => press(page, tid('ham-conn', id, 'seat'), [id]);
export const repairFault = (page: Page, faultId: string) => press(page, tid('ham-conn', faultId, 'repair'));
/** Device power button in the bench close-up (toggles; not for circuit boards, use the board panel) */
export const powerDevice = (page: Page, id: string) => press(page, tid('ham-conn', id, 'power'), [id]);

/** Radio panel. Frequency is staged: input then Apply. */
export async function tuneRadio(page: Page, dev: string, mhz: number): Promise<void> {
  if (await isSdr(page, dev)) {
    await (await sdrControl(page, dev, 'freq-input')).fill(String(mhz));
    await (await sdrControl(page, dev, 'freq-enter')).click();

    return;
  }
  // Direct entry on the keypad: F.INP, type the frequency, ENT
  await (await onRadio(page, dev, 'finp')).click();
  await page.getByTestId(`ham-radio-${dev}-freq-input`).fill(String(mhz));
  await page.getByTestId(`ham-radio-${dev}-apply`).click();
  await expect(page.getByTestId(`ham-radio-${dev}-freq-input`)).toBeHidden();
}
export async function setFilterPreset(page: Page, dev: string, hz: number): Promise<void> {
  if (await isSdr(page, dev)) await (await sdrControl(page, dev, `bw-${hz}`)).click();
  else await turnKnobTo(await onRadio(page, dev, 'filter-hz'), hz, 100, 1000);
}
export async function setSquelch(page: Page, dev: string, v: number): Promise<void> {
  if (await isSdr(page, dev)) await (await sdrControl(page, dev, 'squelch')).fill(String(v));
  else await turnKnobTo(await onRadio(page, dev, 'squelch'), v, 1, 10);
}
export async function setVolume(page: Page, dev: string, v: number): Promise<void> {
  if (await isSdr(page, dev)) await (await sdrControl(page, dev, 'volume')).fill(String(v));
  else await turnKnobTo(await onRadio(page, dev, 'volume'), v, 1, 10);
}

/**
 * Sit down at a radio (Operate in its close-up brings the front panel up fullscreen) and return one
 * of its front-panel controls, `ham-radio-<dev>-<control>`, or a full `ham-ptt-...` test id.
 */
export async function onRadio(page: Page, dev: string, control: string): Promise<Locator> {
  const testId = control.startsWith('ham-') ? control : `ham-radio-${dev}-${control}`;
  const target = page.getByTestId(testId).first();
  if (await isShown(page, testId)) return target;
  // Another radio's front panel may be up: reveal puts it down on the way to the bench
  if (await is3d(page)) {
    if (!(await tool3d(page, `ham-radio-${dev}-operate`, [dev])) && !(await isShown(page, testId))) throw new Error(`onRadio: ${testId} does not open from the 3D bench`);
    if (await isShown(page, testId)) return target;
  }
  await (await reveal(page, `ham-radio-${dev}-operate`, [dev])).click();
  await expect(target).toBeVisible();

  return target;
}

/** Turn a front-panel knob (role=slider) to a value with the keyboard: Page Up/Down, then the arrows */
export async function turnKnobTo(knob: Locator, target: number, step: number, bigStep: number): Promise<void> {
  await knob.focus();
  for (let i = 0; i < 400; i++) {
    const now = Number(await knob.getAttribute('aria-valuenow'));
    const diff = target - now;
    if (Math.abs(diff) < step / 2) return;
    if (Math.abs(diff) >= bigStep) await knob.press(diff > 0 ? 'PageUp' : 'PageDown');
    else await knob.press(diff > 0 ? 'ArrowUp' : 'ArrowDown');
    if (Number(await knob.getAttribute('aria-valuenow')) === now) break;
  }
  await expect(knob).toHaveAttribute('aria-valuenow', String(target));
}

/** Press a cycling key (SHIFT, PWR) until it shows the wanted value */
async function cycleKeyTo(key: Locator, value: string): Promise<void> {
  for (let i = 0; i < 12 && (await key.getAttribute('data-value')) !== value; i++) await key.click();
  await expect(key).toHaveAttribute('data-value', value);
}

/** Meter panel (dmm defaults to 'dmm1', the id used when the config has no multimeter device) */
export const setMeterMode = (page: Page, mode: 'OFF' | 'DCV' | 'DCA' | 'OHM' | 'CONT', dmm = 'dmm1') => press(page, `ham-meter-${dmm}-mode-${mode}`, [dmm]);
export const setMeterSocket = async (page: Page, socket: 'VΩ' | 'A', dmm = 'dmm1') => (await reveal(page, `ham-meter-${dmm}-socket`, [dmm])).selectOption(socket);
/** Place probes across two test points and read (series select is disabled outside DCA mode, so it is left alone). */
export async function meterReadAcross(page: Page, red: string, black: string, dmm = 'dmm1'): Promise<void> {
  await (await reveal(page, `ham-meter-${dmm}-red`, [dmm])).selectOption(red);
  await (await reveal(page, `ham-meter-${dmm}-black`, [dmm])).selectOption(black);
  await press(page, `ham-meter-${dmm}-read`, [dmm]);
}
/** Read current with the meter in series at a break point (DCA mode + A socket must already be set). */
export async function meterReadSeries(page: Page, breakId: string, dmm = 'dmm1'): Promise<void> {
  await (await reveal(page, `ham-meter-${dmm}-series`, [dmm])).selectOption(breakId);
  await press(page, `ham-meter-${dmm}-read`, [dmm]);
}

/** Board panel: 12 V supply (power) and SW1 lever are checkboxes */
export const setBoardPower = async (page: Page, on: boolean, board = 'board') => (await reveal(page, `ham-board-${board}-power`, [board])).setChecked(on);
export const setBoardSwitch = async (page: Page, on: boolean, board = 'board') => (await reveal(page, `ham-board-${board}-sw1`, [board])).setChecked(on);
export const inspectBoard = (page: Page, board = 'board') => press(page, `ham-board-${board}-inspect`, [board]);
export const repairBoardFault = (page: Page, faultId: string, board = 'board') => press(page, `ham-board-${board}-repair-${faultId}`, [board]);

// The SDR worker runs on wall time. Keep the laptop open until the checklist sees the reading.
export async function waitForReceiverReading(page: Page, objective: string, index: number): Promise<void> {
  await expect
    .poll(
      async () => {
        await advanceInRealTime(page, 500);
        const state = (await debugObjective(page, objective)) as { conditions: { isSatisfied: boolean }[] };
        return state.conditions[index].isSatisfied;
      },
      { timeout: 20000, message: `Waiting for ${objective} reading ${index + 1}` }
    )
    .toBe(true);
}

/** Diagnose a stuck objective via window.debugObjective */
export async function debugObjective(page: Page, id: string): Promise<unknown> {
  return page.evaluate((i) => (window as any).debugObjective?.(i), id);
}

export { waitForObjectiveComplete };

/** The final required objective pops the Mission Complete modal. */
export async function expectMissionComplete(page: Page): Promise<void> {
  await putDownAll(page);
  const modal = page.locator('#level-complete-modal');
  await advanceUntil(page, () => modal.isVisible(), { maxMs: 45000, realMs: 15000, message: 'Mission Complete modal' });
  await expect(modal).toBeVisible({ timeout: 45000 });
  await expect(modal.locator('.complete-modal__title')).toContainText('Mission Complete');
}

// ---- Radio panel extras (S3+): selects, memories, DMR, PTT, readings ----

/** Switch the radio panel to another radio's tab (only needed when the station has several radios) */
/** Bring a radio up: its Close-up, or for an SDR the laptop program */
export async function selectRadioTab(page: Page, dev: string): Promise<void> {
  if (await isSdr(page, dev)) await sdrControl(page, dev, 'freq-input');
  else await onRadio(page, dev, 'dial');
}
export const setTxPower = async (page: Page, dev: string, watts: number) => cycleKeyTo(await onRadio(page, dev, 'txpower'), String(watts));
export const setOffset = async (page: Page, dev: string, dir: 'simplex' | 'plus' | 'minus') => cycleKeyTo(await onRadio(page, dev, 'offset'), dir);
export const setOffsetKHz = async (page: Page, dev: string, khz: number): Promise<void> => turnKnobTo(await onRadio(page, dev, 'offset-khz'), khz, 100, 1000);
/** CTCSS TX tone in Hz, or null for none: the TONE knob clicks through the tone list from OFF */
export async function setTxTone(page: Page, dev: string, hz: number | null): Promise<void> {
  const knob = await onRadio(page, dev, 'txtone');
  await knob.focus();
  await knob.press('Home');
  if (hz === null) {
    await expect(knob).toHaveAttribute('aria-valuetext', 'TX tone off');

    return;
  }
  const want = `TX tone ${hz} Hz`;
  for (let i = 0; i < 60 && (await knob.getAttribute('aria-valuetext')) !== want; i++) await knob.press('ArrowUp');
  await expect(knob).toHaveAttribute('aria-valuetext', want);
}
export async function storeMemory(page: Page, dev: string, slot: number, name: string): Promise<void> {
  await turnKnobTo(await onRadio(page, dev, 'mem-slot'), slot, 1, 10);
  await page.getByTestId(`ham-radio-${dev}-mem-name`).fill(name);
  await page.getByTestId(`ham-radio-${dev}-mem-store`).click();
}
export async function recallMemory(page: Page, dev: string, slot: number): Promise<void> {
  await turnKnobTo(await onRadio(page, dev, 'mem-slot'), slot, 1, 10);
  await page.getByTestId(`ham-radio-${dev}-mem-recall`).click();
}
/** DMR codeplug channel by zero-based index (the CH knob) */
/** Turn the DMR CH knob to a codeplug index (0 = channel 1) and check the display shows CH<n>; the knob starts at "--" (nothing loaded) */
export async function selectDmrChannel(page: Page, dev: string, index: number): Promise<void> {
  await turnKnobTo(await onRadio(page, dev, 'dmr-channel'), index, 1, 10);
  await expect(await onRadio(page, dev, 'chan')).toHaveText(`CH${index + 1}`);
}

export type PttIntent =
  | { kind: 'cq' | 'identify' | 'net-checkin' | 'carrier' | 'test' }
  | { kind: 'call'; target: string }
  | { kind: 'reply'; item: string }
  | { kind: 'message'; text: string };

/** Pick a line on the call card beside the mic */
async function pickCardLine(page: Page, dev: string, kind: PttIntent['kind']): Promise<void> {
  const line = await onRadio(page, dev, `ham-ptt-${dev}-intent-${kind}`);
  await line.click();
  await expect(line).toHaveAttribute('aria-checked', 'true');
}

/** Pick a line on the mic's call card and press PTT (holdS optional). Asserts no refusal. */
export async function pttTransmit(page: Page, dev: string, intent: PttIntent, holdS?: number): Promise<void> {
  await pickCardLine(page, dev, intent.kind);
  if (intent.kind === 'call') await page.getByTestId(`ham-ptt-${dev}-target`).selectOption(intent.target);
  if (intent.kind === 'reply') await page.getByTestId(`ham-ptt-${dev}-item`).selectOption(intent.item);
  if (intent.kind === 'message') await page.getByTestId(`ham-ptt-${dev}-message`).fill(intent.text);
  if (holdS !== undefined) await page.getByTestId(`ham-ptt-${dev}-hold`).fill(String(holdS));
  await page.getByTestId(`ham-ptt-${dev}-transmit`).click();
  await expect(page.getByTestId(`ham-ptt-${dev}-refusal`)).toBeHidden();
}

/** Receive-only radio (SDR): record a reading of one emitter ('' = noise only) */
export async function recordReading(page: Page, dev: string, _emitterId = ''): Promise<void> {
  if (await isSdr(page, dev)) {
    // The SDR program records whatever it is tuned to; emitterId documents the intent only
    await (await sdrControl(page, dev, 'record')).click();

    return;
  }
  await (await onRadio(page, dev, 'record')).click();
}

// ---- Antenna analyzer and adjustable dipole (S5) ----

export const disconnectConnection = (page: Page, connectionId: string) => press(page, tid('ham-conn', connectionId, 'disconnect'), [connectionId]);
/** Calibrate with the open end at the analyzer port ('') or at the end of a feed line device */
export async function calibrateAnalyzer(page: Page, referenceDeviceId = '', an = 'analyzer'): Promise<void> {
  await (await reveal(page, `ham-analyzer-${an}-cal-ref`, [an])).selectOption(referenceDeviceId);
  await press(page, `ham-analyzer-${an}-calibrate`, [an]);
}
export async function sweepAnalyzer(page: Page, startMHz: number, stopMHz: number, points: number, an = 'analyzer'): Promise<void> {
  await (await reveal(page, `ham-analyzer-${an}-start`, [an])).fill(String(startMHz));
  await page.getByTestId(`ham-analyzer-${an}-stop`).fill(String(stopMHz));
  await page.getByTestId(`ham-analyzer-${an}-points`).fill(String(points));
  await page.getByTestId(`ham-analyzer-${an}-sweep`).click();
}
/** Set both dipole element lengths (centimetres in the UI); each takes effect when its field is committed with Enter */
export async function setDipoleLengths(page: Page, dev: string, aCm: number, bCm: number): Promise<void> {
  const a = await reveal(page, `ham-antenna-${dev}-len-a`, [dev]);
  await a.fill(String(aCm));
  await a.press('Enter');
  const b = page.getByTestId(`ham-antenna-${dev}-len-b`);
  await b.fill(String(bCm));
  await b.press('Enter');
}
export const setDipoleOrientation = async (page: Page, dev: string, o: 'vertical' | 'horizontal') => (await reveal(page, `ham-antenna-${dev}-orientation`, [dev])).selectOption(o);

// ---- S6-S8: SWR meter, coax DC test, PTT release, DF yagi, mic gain ----

export const pttRelease = async (page: Page, dev: string) => (await onRadio(page, dev, `ham-ptt-${dev}-release`)).click();
/** Press Read on the SWR / wattmeter panel (the transmitter must be keyed) */
export const swrRead = (page: Page, swr = 'swr') => press(page, `ham-swr-${swr}-read`, [swr]);
/** Key briefly for a test carrier, read the SWR meter while keyed, release */
export async function keyAndReadSwr(page: Page, dev: string, swr = 'swr'): Promise<void> {
  await pttTransmit(page, dev, { kind: 'test' });
  await swrRead(page, swr);
  await pttRelease(page, dev);
}
/** Centre/shield ohmmeter test on a disconnected coax cable (Inspect row button) */
export const dcTestCoax = (page: Page, coaxId: string) => press(page, tid('ham-conn', coaxId, 'dctest'), [coaxId]);
export const installSpare = async (page: Page, spareId: string, replaces: string): Promise<void> => {
  await ensureBench(page);
  if (await is3d(page)) {
    if (!(await choose3d(page, replaces, `install:${spareId}`))) throw new Error(`installSpare: ${replaces} offers no ${spareId}`);

    return;
  }
  // Select the part being replaced; the spares shelf in its Close-up offers the swap
  await benchSelect(page, replaces);
  await press(page, tid('ham-conn', spareId, 'install'), [replaces]);
};
/** Turn a directional antenna: the field commits on change and the antenna turns at once (no Apply) */
export async function setAntennaAzimuth(page: Page, dev: string, azDeg: number): Promise<void> {
  await (await reveal(page, `ham-antenna-${dev}-az`, [dev])).fill(String(azDeg));
  await page.getByTestId(`ham-antenna-${dev}-az`).press('Enter');
}
export const setMicGain = async (page: Page, dev: string, v: number) => turnKnobTo(await onRadio(page, dev, 'micgain'), v, 1, 10);
/** Meter panel: select DCV mode and read across two DC test points of the system */
export async function meterReadDcv(page: Page, red: string, black: string, dmm = 'dmm1'): Promise<void> {
  await setMeterMode(page, 'DCV', dmm);
  await meterReadAcross(page, red, black, dmm);
}
/** Idempotent power: only clicks the bench close-up power switch when the device is not already in the wanted state */
export async function setDevicePower(page: Page, id: string, on: boolean): Promise<void> {
  await ensureBench(page);
  if (await is3d(page)) {
    await clear3d(page);
    const el = await shape3d(page, tid('ham-bench-dev', id));
    await el?.dispatchEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    const item = page.locator('.pp-menu-item[data-item="do:power"]');
    if ((await item.innerText()).includes(on ? 'Switch on' : 'Switch off')) await item.click();
    else await page.keyboard.press('Escape');

    return;
  }
  const btn = await reveal(page, tid('ham-conn', id, 'power'), [id]);
  if ((await btn.getAttribute('aria-pressed')) !== String(on)) await btn.click();
}

// ---- Packet terminal (S9) and HF rig extras (S10) ----

/** Packet panel test id for a packet radio (the panel keys ids on the packet radio's device id) */
const pk = (radio: string, part: string): string => `ham-packet-${radio}-${part}`;

export async function setPacketAudio(
  page: Page,
  radio: string,
  v: { input?: 'laptop-mic' | 'interface'; output?: 'laptop-speakers' | 'interface'; txLevel?: number; systemSounds?: boolean }
): Promise<void> {
  await reveal(page, pk(radio, 'input-device'));
  if (v.input) await page.getByTestId(pk(radio, 'input-device')).selectOption(v.input);
  if (v.output) await page.getByTestId(pk(radio, 'output-device')).selectOption(v.output);
  if (v.txLevel !== undefined) await page.getByTestId(pk(radio, 'tx-level')).fill(String(v.txLevel));
  if (v.systemSounds !== undefined) await page.getByTestId(pk(radio, 'system-sounds')).setChecked(v.systemSounds);
}

export async function savePacketStation(page: Page, radio: string, mycall: string, destination: string, path: string): Promise<void> {
  await (await reveal(page, pk(radio, 'mycall'))).fill(mycall);
  await page.getByTestId(pk(radio, 'destination')).fill(destination);
  await page.getByTestId(pk(radio, 'path')).fill(path);
  await page.getByTestId(pk(radio, 'save')).click();
}

export const packetConnect = (page: Page, radio: string) => press(page, pk(radio, 'connect'));
export const packetSendTestFrame = (page: Page, radio: string) => press(page, pk(radio, 'send-ui'));
export const packetCorruptNext = (page: Page, radio: string) => press(page, pk(radio, 'corrupt'));
export async function packetSend(page: Page, radio: string, text: string): Promise<void> {
  await (await reveal(page, pk(radio, 'send-text'))).fill(text);
  await page.getByTestId(pk(radio, 'send')).click();
}

export async function setRadioMode(page: Page, dev: string, mode: string): Promise<void> {
  if (await isSdr(page, dev)) await (await sdrControl(page, dev, `mode-${mode}`)).click();
  else {
    const key = await onRadio(page, dev, `mode-${mode}`);
    await key.click();
    await expect(key).toHaveAttribute('aria-pressed', 'true');
  }
}
export const setFilterHz = async (page: Page, dev: string, hz: number) => turnKnobTo(await onRadio(page, dev, 'filter-hz'), hz, 100, 1000);
export async function setRit(page: Page, dev: string, on: boolean, hz?: number): Promise<void> {
  if (hz !== undefined) await turnKnobTo(await onRadio(page, dev, 'rit-hz'), hz, 10, 100);
  const key = await onRadio(page, dev, 'rit-on');
  if ((await key.getAttribute('aria-pressed')) !== String(on)) await key.click();
  await expect(key).toHaveAttribute('aria-pressed', String(on));
}

/** Press PTT on an intent the manager must refuse (e.g. band edge) and assert the refusal shows */
export async function pttExpectRefusal(page: Page, dev: string, intent: PttIntent, holdS = 1): Promise<void> {
  await pickCardLine(page, dev, intent.kind);
  await page.getByTestId(`ham-ptt-${dev}-hold`).fill(String(holdS));
  await page.getByTestId(`ham-ptt-${dev}-transmit`).click();
  await expect(page.getByTestId(`ham-ptt-${dev}-refusal`)).toBeVisible();
}
