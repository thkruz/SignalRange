import { expect, type Locator, type Page } from '@playwright/test';
import { advanceUntil } from './test-clock';

/**
 * On foot in the station rooms. Every control used here is a button on the page, so it works with and without
 * a 3D picture. Nothing waits for a fixed time: each step waits for what the room says about itself.
 */
export type By = 'click' | 'keyboard';

/** The close spots, by the name on their buttons */
const SPOTS = {
  'GPSDO A': 'gpsdo',
  'Redundancy controller': 'redundancy',
  Amplifiers: 'amplifiers',
  'Antenna control unit': 'acu',
  // Galway
  'GPS reference': 'gpsdo',
  'Transmit modem 1': 'tx-modem',
} as const;

export const stationRoom = (page: Page): Locator => page.locator('.station-room');

async function activate(page: Page, button: Locator, by: By): Promise<void> {
  if (by === 'click') {
    await button.click();
    return;
  }
  await button.focus();
  await page.keyboard.press('Enter');
}

const roomButton = (page: Page, name: string): Locator => stationRoom(page).getByRole('button', { name, exact: true });

/** Walk to a place by its name, from the full list when the bar does not have it */
export async function goTo(page: Page, name: string, by: By = 'click'): Promise<void> {
  const button = roomButton(page, name).and(page.locator('.station-room-spot'));
  if (!(await button.isVisible())) await activate(page, roomButton(page, 'All places'), by);
  await activate(page, button, by);
}

export async function standUp(page: Page, by: By = 'click'): Promise<void> {
  await activate(page, page.getByRole('button', { name: 'Stand up', exact: true }), by);
  // The game itself gives up after a minute for the load and a minute for the first picture
  await expect(stationRoom(page)).toHaveAttribute('data-seat', 'standing', { timeout: 125000 });
}

/** Walk to a unit and wait for its front. `until` waits for what reading it does in the mission. */
export async function readUnit(page: Page, unit: keyof typeof SPOTS, { by = 'click', until }: { by?: By; until?: () => Promise<unknown> } = {}): Promise<Locator> {
  if (!(await roomButton(page, unit).isVisible())) await goTo(page, 'Rack 1', by);
  await goTo(page, unit, by);
  await expect(stationRoom(page)).toHaveAttribute('data-spot', SPOTS[unit]);
  const readout = stationRoom(page).locator('.station-room-readout');
  await expect(readout).not.toBeEmpty();
  await until?.();

  return readout;
}

export async function pressControl(page: Page, label: string, by: By = 'click'): Promise<void> {
  const button = roomButton(page, label);
  await activate(page, button, by);
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

export async function sitDown(page: Page, by: By = 'click'): Promise<void> {
  await activate(page, roomButton(page, 'Sit down at the computer'), by);
  await expect(stationRoom(page)).toHaveAttribute('data-seat', 'seated', { timeout: 30000 });
}

/** Waits until the rows of this type in a step have ticked */
export async function expectRow(page: Page, objectiveId: string, type: string): Promise<void> {
  // A unit read requires time at the rack, including under the manual campaign clock.
  await advanceUntil(
    page,
    () =>
      page.evaluate(
        ([id, wanted]) => {
          const { state } = (window as unknown as { __srTest: { captureCheckpoint(): { state: unknown } } }).__srTest.captureCheckpoint();
          const steps = (state as { objectiveStates: Array<{ objective: { id: string }; conditionStates: Array<{ isSatisfied: boolean; condition: { type: string } }> }> })
            .objectiveStates;

          return steps.find((o) => o.objective.id === id)?.conditionStates.some((c) => c.condition.type === wanted && c.isSatisfied) ?? false;
        },
        [objectiveId, type]
      ),
    { maxMs: 30000, message: objectiveId + ' ' + type }
  );
}
