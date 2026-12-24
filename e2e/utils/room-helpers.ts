import { expect, type Locator, type Page } from '@playwright/test';

/**
 * On foot in the station rooms. Every control used here is a button on the page, so it works with and without
 * a 3D picture. Nothing waits for a fixed time: each step waits for what the room says about itself.
 */
export type By = 'click' | 'keyboard';

/** The close spots, by the name on their buttons */
const SPOTS = {
  'GPS reference A': 'gpsdo',
  'Redundancy controller': 'redundancy',
  Amplifiers: 'amplifiers',
  'Antenna control unit': 'acu',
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

export async function standUp(page: Page, by: By = 'click'): Promise<void> {
  await activate(page, page.getByRole('button', { name: 'Stand up', exact: true }), by);
  await expect(stationRoom(page)).toHaveAttribute('data-seat', 'standing', { timeout: 60000 });
}

/** Walk to a unit and wait for its front. `until` waits for what reading it does in the mission. */
export async function readUnit(page: Page, unit: keyof typeof SPOTS, { by = 'click', until }: { by?: By; until?: () => Promise<unknown> } = {}): Promise<Locator> {
  await activate(page, roomButton(page, unit).and(page.locator('.station-room-spot')), by);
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
  await expect
    .poll(
      () =>
        page.evaluate(
          ([id, wanted]) => {
            const { state } = (window as unknown as { __srTest: { captureCheckpoint(): { state: unknown } } }).__srTest.captureCheckpoint();
            const steps = (state as { objectiveStates: Array<{ objective: { id: string }; conditionStates: Array<{ isSatisfied: boolean; condition: { type: string } }> }> })
              .objectiveStates;

            return steps.find((o) => o.objective.id === id)?.conditionStates.some((c) => c.condition.type === wanted && c.isSatisfied);
          },
          [objectiveId, type]
        ),
      { timeout: 30000 }
    )
    .toBe(true);
}
