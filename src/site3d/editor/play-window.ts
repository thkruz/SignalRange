/**
 * @file play-window - A mission played with the unsaved layout, over the editor
 * @description The game runs in a frame of its own, so the editor behind it stays as it is. The frame alone holds the
 * draft: with the page or the frame gone, so is the test run. What it may not touch is in `../play/isolate`.
 */

import type { TestFrame, TestRun } from '../play/isolate';
import type { StationMission } from './mission-parts';

export class PlayWindow {
  private readonly root_ = document.createElement('div');

  constructor(into: HTMLDivElement, mission: StationMission, testRun: TestRun, onBack: () => void) {
    const bar = document.createElement('div');
    bar.className = 'level-editor-bar';
    const title = document.createElement('strong');
    title.textContent = `Test run: ${mission.name}`;
    const back = document.createElement('button');
    back.type = 'button';
    back.textContent = 'Back to the editor';
    back.onclick = onBack;
    bar.append(title, 'Your unsaved layout. No progress, score or badge is saved.', back);

    const frame: TestFrame = document.createElement('iframe');
    frame.title = title.textContent;
    // In full screen the bar would be hidden
    frame.allow = "fullscreen 'none'";
    frame.testRun = testRun;
    frame.src = `/campaigns/${mission.campaign}/scenarios/${mission.id}`;
    frame.onload = () => frame.contentWindow?.focus();

    this.root_.className = 'level-editor-play';
    this.root_.append(bar, frame);
    into.append(this.root_);
  }

  close(): void {
    this.root_.remove();
  }
}
