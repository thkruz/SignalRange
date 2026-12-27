import type { Page } from '@playwright/test';
import { expect } from '../fixtures/test-fixtures';
import type { MissionControlPage } from '../pages/mission-control.page';
import { answerTechQuizzes, tuneRadio, waitForObjectiveComplete } from './ham-tech-helpers';
import { dismissDialogIfPresent } from './simulation-helpers';
import { advanceInRealTime } from './test-clock';

/** What a player does on the 3D bench of the opening missions, all by keyboard on the parts */
export class SdrBench {
  constructor(
    private readonly page_: Page,
    private readonly mc_: MissionControlPage
  ) {}

  /** On the 3D bench the laptop itself starts SignalBench */
  async program(): Promise<void> {
    await dismissDialogIfPresent(this.page_);
    if (await this.page_.getByTestId('ham-sdr-console').isVisible()) return;
    await this.press_('ham-bench-dev-laptop');
    await expect(this.page_.getByTestId('ham-sdr-console')).toBeVisible();
  }

  /** The program is left before hands go back to the bench */
  async leave(): Promise<void> {
    const exit = this.page_.locator('.immersive-view[open] .immersive-leave');
    if (await exit.isVisible()) await exit.click();
    await dismissDialogIfPresent(this.page_);
  }

  async pickReceiver(id: string): Promise<void> {
    await this.program();
    await this.page_.getByTestId('ham-sdr-app-device').selectOption(id);
  }

  /** Stay on a frequency long enough for the receiver to read it */
  async visit(mhz: number, receiver = 'sdr'): Promise<void> {
    await this.program();
    await tuneRadio(this.page_, receiver, mhz);
    await advanceInRealTime(this.page_, 2500);
  }

  async span(hz: number, receiver = 'sdr'): Promise<void> {
    await this.program();
    await this.page_.getByTestId(`ham-sdr-${receiver}-span-${hz}`).click();
  }

  async unplug(testId: string): Promise<void> {
    await this.leave();
    await this.press_(testId);
    await this.page_.locator('.pv-panel').getByRole('button', { name: 'Unplug' }).click();
    await this.page_.keyboard.press('Escape');
  }

  /** Take one plug in hand and put it on another part */
  async join(from: string, to: string): Promise<void> {
    await this.leave();
    await this.press_(from);
    await this.press_(to);
  }

  async step(title: string, quizzes: number): Promise<void> {
    await this.leave();
    if (quizzes > 0) await answerTechQuizzes(this.page_, quizzes);
    await dismissDialogIfPresent(this.page_);
    await waitForObjectiveComplete(this.mc_, title);
  }

  private async press_(testId: string): Promise<void> {
    await this.page_.getByTestId(testId).focus();
    await this.page_.keyboard.press('Enter');
  }
}
