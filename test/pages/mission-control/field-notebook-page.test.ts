import { EventBus } from '@app/events/event-bus';
import { groupEntries, type NotebookNames, NotedReadings } from '@app/pages/mission-control/tabs/field-notebook-entries';
import { FieldNotebookPanel, type HypothesisScope } from '@app/pages/mission-control/tabs/field-notebook-panel';
import type { EvidenceEntry, EvidenceLog, HypothesisEntry } from '@app/physical/evidence-log';
import { ScenarioManager } from '@app/scenario-manager';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const LABEL: Record<string, string> = { router: 'Router', skylink: 'SkyLink' };
const NAMES: NotebookNames = { equipment: (id) => ({ id, label: LABEL[id] ?? id }), time: (tS) => `t${tS}` };

let n = 0;
const entry = (over: Partial<EvidenceEntry>): EvidenceEntry => {
  n++;

  return { id: `e${n}`, kind: 'observation', tS: n, subject: 'router', source: {}, facts: [], text: 'Power LED steady.', verb: 'inspect', ...over };
};
const reading = (value: number | string, over: Partial<NonNullable<EvidenceEntry['sample']>> = {}): EvidenceEntry =>
  entry({
    subject: 'skylink',
    verb: undefined,
    text: 'raw',
    sample: { serviceId: 'skylink', layer: 'application', metric: 'rttMs', value, unit: 'ms', provenance: 'workload-run', ...over },
  });

describe('notebook entries', () => {
  it('files entries by equipment, newest first, in words with value and unit', () => {
    const first = entry({});
    const lag = reading(45.04);
    const link = reading('up', { metric: 'status', layer: 'registration', unit: 'state', provenance: 'device-indicator' });
    const groups = groupEntries([first, lag, link], NAMES);
    expect(groups.map((g) => g.label)).toEqual(['SkyLink', 'Router']);
    expect(groups[0].rows).toEqual([
      { id: link.id, time: `t${link.tS}`, text: 'Terminal link: up', source: 'Device light' },
      { id: lag.id, time: `t${lag.tS}`, text: 'Latency: 45 ms', source: 'Workload run' },
    ]);
    expect(groups[1].rows[0].text).toBe('Power LED steady.');
  });

  it('announces a new reading once, and again only when it changed', () => {
    const noted = new NotedReadings(NAMES);
    const log: EvidenceEntry[] = [entry({})];
    expect(noted.next(log)).toBeNull();
    log.push(reading(45));
    expect(noted.next(log)).toBe('Noted: SkyLink, latency: 45 ms');
    expect(noted.next(log)).toBeNull();
    log.push(reading(45));
    expect(noted.next(log)).toBeNull();
    log.push(reading(90), reading(12, { metric: 'downMbps', unit: 'Mbps' }));
    expect(noted.next(log)).toBe('Noted: SkyLink, latency: 90 ms, and 1 more');
  });
});

describe('FieldNotebookPage', () => {
  let entries: EvidenceEntry[];
  let panel: FieldNotebookPanel;
  let host: HTMLElement;
  let onPutDown: ReturnType<typeof vi.fn<() => void>>;
  const setSwitch = (isFieldImmersive: boolean): void => {
    ScenarioManager.getInstance().settings = { ...ScenarioManager.getInstance().settings, isFieldImmersive };
  };
  const log = {
    entries: () => entries,
    addHypothesis: (h: Omit<HypothesisEntry, 'id' | 'tS' | 'kind'>) => {
      const added = { ...h, id: `h${++n}`, tS: n, kind: 'hypothesis' } as HypothesisEntry;
      entries.push(added);

      return added;
    },
  } as unknown as EvidenceLog;
  const targets = (scope: HypothesisScope): { id: string; label: string }[] =>
    scope === 'segment' ? [{ id: 'skylink', label: 'SkyLink' }] : scope === 'part' ? [{ id: 'router', label: 'Router' }] : [];
  const make = (): void => {
    panel = new FieldNotebookPanel(
      host,
      () => log,
      targets,
      () => [{ id: 'shared-capacity', label: 'Local service capacity' }],
      () => 'The router is the wrong place.',
      undefined,
      undefined,
      onPutDown
    );
  };
  const page = (): HTMLElement | null => document.querySelector('.fnp');
  const press = (key: string, at: EventTarget = document.body): void => {
    at.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    vi.advanceTimersByTime(1);
  };
  const act = (what: string, value?: string): void =>
    page()!
      .querySelector<HTMLButtonElement>(`[data-do="${what}"]${value === undefined ? '' : `[data-value="${value}"]`}`)!
      .click();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('WebGL2RenderingContext', class {});
    setSwitch(true);
    entries = [entry({}), reading(45)];
    onPutDown = vi.fn();
    host = document.body.appendChild(document.createElement('div'));
    make();
  });

  afterEach(() => {
    panel.destroy();
    setSwitch(false);
    EventBus.destroy();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('opens with N or on request, reports it is held, stays beside the clipboard, and Escape closes it', () => {
    const held: unknown[] = [];
    const onHeld = (e: Event): void => {
      held.push((e as CustomEvent).detail.item);
    };
    document.addEventListener('field:held', onHeld);
    press('n');
    expect(page()).not.toBeNull();
    press('Escape');
    expect(page()).toBeNull();
    document.dispatchEvent(new CustomEvent('field:open', { detail: { item: 'notebook' } }));
    expect(page()).not.toBeNull();
    document.dispatchEvent(new CustomEvent('field:held', { detail: { item: 'clipboard' } }));
    expect(page()).not.toBeNull();
    document.dispatchEvent(new CustomEvent('field:held', { detail: { item: 'radio' } }));
    expect(page()).toBeNull();
    document.removeEventListener('field:held', onHeld);
    expect(held).toEqual(['notebook', null, 'notebook', 'clipboard', 'radio']);
  });

  it('closes an open choice before the page', () => {
    press('n');
    act('pick', 'cause');
    press('Escape');
    expect(page()!.querySelector('.fnp-options')).toBeNull();
    press('Escape');
    expect(page()).toBeNull();
  });

  it('follows the notebook workspace once and gives it back', () => {
    panel.setImmersive(true);
    expect(page()).not.toBeNull();
    press('Escape');
    expect(onPutDown).toHaveBeenCalledTimes(1);
    press('n');
    panel.setImmersive(false);
    expect(page()).not.toBeNull();
  });

  it('stores the same conclusion as the earlier form and never says whether it is right', () => {
    const cited = entries[1].id;
    press('n');
    act('save');
    expect(page()!.textContent).toContain('Choose a cause first.');
    act('cite', cited);
    act('pick', 'cause');
    act('cause', 'shared-capacity');
    act('pick', 'place');
    act('tab', 'segment');
    act('place', 'skylink');
    act('pick', 'sure');
    act('sure', 'high');
    act('save');
    const saved = entries.at(-1) as HypothesisEntry;
    expect(page()!.textContent).toContain('Local service capacity, at SkyLink (service path). I am sure. Based on 1 entry.');
    expect(page()!.textContent).not.toMatch(/wrong|hold up/u);

    panel.destroy();
    setSwitch(false);
    make();
    const old = panel.addHypothesis({ scope: 'segment', targetId: 'skylink', cause: 'shared-capacity', confidence: 'high', citedEntryIds: [cited] }) as HypothesisEntry;
    expect({ ...saved, id: '', tS: 0 }).toEqual({ ...old, id: '', tS: 0 });
  });

  it('is absent in every other mission', () => {
    panel.destroy();
    setSwitch(false);
    make();
    press('n');
    expect(page()).toBeNull();
  });
});
