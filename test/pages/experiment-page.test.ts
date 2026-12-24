import { Mock, vi } from 'vitest';

const created: { experiment?: { onReady: () => void } }[] = [];
const page = { show: vi.fn(), hide: vi.fn() };
let live = false;

vi.mock('../../src/router', () => ({
  Router: { getInstance: vi.fn(() => ({ navigate: vi.fn() })) },
}));
vi.mock('../../src/pages/mission-control/mission-control-page', () => ({
  MissionControlPage: {
    create: vi.fn((opts) => {
      if (live) {
        throw new Error('AppShellPage instance already exists.');
      }
      live = true;
      created.push(opts);
      return page;
    }),
    getInstance: vi.fn(() => (live ? page : null)),
    destroy: vi.fn(() => {
      live = false;
    }),
  },
}));
vi.mock('../../src/simulation/simulation-manager', () => ({
  SimulationManager: { destroy: vi.fn() },
}));

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { ExperimentSession } from '@app/experiments/experiment-session';
import { ExperimentPage } from '@app/pages/experiment-page';
import { MissionControlPage } from '@app/pages/mission-control/mission-control-page';

describe('ExperimentPage', () => {
  let emit: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    created.length = 0;
    live = false;
    vi.clearAllMocks();
    emit = vi.spyOn(EventBus.getInstance(), 'emit');
  });

  afterEach(() => {
    ExperimentPage.getInstance().hide();
    document.body.innerHTML = '';
    emit.mockRestore();
  });

  it('a confirmed code starts the session at once and opens the SDR receiver', () => {
    ExperimentPage.getInstance().show({ code: 'htqrv', confirmed: true });
    expect(MissionControlPage.create).toHaveBeenCalledTimes(1);
    expect(created[0].experiment).toBeDefined();
    expect(ExperimentSession.current()?.definition.code).toBe('HTQRV');
    created[0].experiment?.onReady();
    expect(emit).toHaveBeenCalledWith(Events.SWITCH_TAB, { tabId: 'sdr-console' });
    expect(document.querySelector('.experiment-session-tag')).not.toBeNull();
  });

  it('an unconfirmed code asks first and changes nothing until Start', async () => {
    ExperimentPage.getInstance().show({ code: 'HTQRV' });
    expect(MissionControlPage.create).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.querySelector<HTMLElement>('.experiment-code-field__confirm')?.hidden).toBe(false));
    expect(document.querySelector('.experiment-code-field__title')?.textContent).toBe('FM voice and receive bandwidth');
    (document.querySelector('.experiment-code-field__start') as HTMLButtonElement).click();
    expect(MissionControlPage.create).toHaveBeenCalledTimes(1);
    expect(document.querySelector('#experiment-page')).toBeNull();
  });

  it('an invalid code shows an actionable error and starts nothing', async () => {
    ExperimentPage.getInstance().show({ code: 'HT0RV' });
    const status = document.querySelector('.experiment-code-field__status') as HTMLElement;
    await vi.waitFor(() => expect(status.dataset.state).toBe('error'));
    expect(status.textContent).toContain('0');
    expect((document.querySelector('.experiment-code-field__confirm') as HTMLElement).hidden).toBe(true);
    expect(MissionControlPage.create).not.toHaveBeenCalled();
  });

  it('reset tears down the mission page and builds a fresh session; stale onReady is ignored', () => {
    const exp = ExperimentPage.getInstance();
    exp.show({ code: 'HTQRV', confirmed: true });
    const first = exp.session;
    exp.resetExperiment();
    exp.resetExperiment();
    expect(MissionControlPage.create).toHaveBeenCalledTimes(3);
    expect(MissionControlPage.destroy).toHaveBeenCalledTimes(3);
    expect(exp.session).not.toBe(first);
    emit.mockClear();
    created[0].experiment?.onReady();
    expect(emit).not.toHaveBeenCalled();
    created[2].experiment?.onReady();
    expect(document.querySelectorAll('.experiment-session-tag')).toHaveLength(1);
  });

  it('leave and re-enter leaves one session tag and no session after hide', () => {
    const exp = ExperimentPage.getInstance();
    exp.show({ code: 'HTQRV', confirmed: true });
    created[0].experiment?.onReady();
    exp.hide();
    expect(ExperimentSession.current()).toBeNull();
    expect(document.querySelector('.experiment-session-tag')).toBeNull();
    live = false;
    exp.show({ code: 'HTQRV', confirmed: true });
    created[1].experiment?.onReady();
    expect(document.querySelectorAll('.experiment-session-tag')).toHaveLength(1);
  });

  it('showView switches between the SDR program and the bench', () => {
    const exp = ExperimentPage.getInstance();
    exp.show({ code: 'HTQRV', confirmed: true });
    exp.showView('bench');
    expect(emit).toHaveBeenLastCalledWith(Events.SWITCH_TAB, { tabId: 'ham-station' });
    (emit as Mock).mockClear();
  });
});
