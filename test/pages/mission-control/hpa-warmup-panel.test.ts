import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HPAModuleCore } from '../../../src/equipment/rf-front-end/hpa-module/hpa-module-core';
import { EventBus } from '../../../src/events/event-bus';
import { Events } from '../../../src/events/events';
import { HpaWarmupPanel } from '../../../src/pages/mission-control/tabs/hpa-warmup-panel';
import { TimeSkipOverlay } from '../../../src/pages/mission-control/time-skip-overlay';
import { TimeSkipController } from '../../../src/simulation/time-skip-controller';

const MARKUP = `<div id="hpa-state-row" class="d-none"><span id="hpa-state"></span></div>
  <div id="hpa-warmup" class="d-none"><div id="hpa-warmup-text"></div><button id="hpa-warmup-wait"></button></div>`;

describe('warm-up on the console', () => {
  beforeEach(() => {
    EventBus.destroy();
    TimeSkipController.destroy();
    document.body.innerHTML = MARKUP;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  const text = (id: string) => document.getElementById(id)?.textContent;
  const isHidden = (id: string) => document.getElementById(id)?.classList.contains('d-none');

  it('shows time left, the remembered enable and the wait button only while warming', () => {
    const hpa = { hasWarmup: true, operatingState: 'warming', warmupRemainingMs: 272_000, isEnableRequested: false };
    const panel = new HpaWarmupPanel(hpa as unknown as HPAModuleCore, document.body);
    expect(text('hpa-warmup-text')).toBe('Warm-up: 4:32 left');
    hpa.isEnableRequested = true;
    panel.sync();
    expect(text('hpa-warmup-text')).toContain('Enable is remembered');

    const wait = vi.spyOn(TimeSkipController.getInstance(), 'startWarmupWait').mockReturnValue(true);
    document.getElementById('hpa-warmup-wait')?.click();
    expect(wait).toHaveBeenCalledWith(hpa, 'HPA warm-up');

    hpa.operatingState = 'standby';
    panel.sync();
    expect(text('hpa-state')).toBe('Standby, ready');
    expect(isHidden('hpa-warmup')).toBe(true);
  });

  it('stays hidden for an amplifier without a warm-up', () => {
    new HpaWarmupPanel({ hasWarmup: false } as unknown as HPAModuleCore, document.body);
    expect(isHidden('hpa-state-row')).toBe(true);
    expect(isHidden('hpa-warmup')).toBe(true);
  });

  it('stops the wait with Escape without passing the key on, and gives focus back', () => {
    const overlay = new TimeSkipOverlay();
    const button = document.getElementById('hpa-warmup-wait') as HTMLButtonElement;
    button.focus();
    const cancel = vi.spyOn(TimeSkipController.getInstance(), 'cancel').mockImplementation(() => undefined);
    const onDocument = vi.fn();
    document.addEventListener('keydown', onDocument);
    EventBus.getInstance().emit(Events.TIME_SKIP_STARTED, { satelliteName: '', label: 'HPA warm-up', isCancelable: true, targetMs: 0, totalMs: 1000 });
    const stop = document.getElementById('time-skip-overlay-cancel') as HTMLButtonElement;
    expect(document.activeElement).toBe(stop);
    stop.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(onDocument).not.toHaveBeenCalled();
    overlay.dispose();
    expect(document.activeElement).toBe(button);
    document.removeEventListener('keydown', onDocument);
  });
});
