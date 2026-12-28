import { afterEach, describe, expect, it } from 'vitest';
import { s01Station } from '../../../src/campaigns/ham-sdr/tech/s01-station';
import type { HamStationConfig, Worksheet } from '../../../src/ham/ham-station-config';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import type { HamStationState } from '../../../src/ham/station/station-core';
import { jobTags } from '../../../src/ham/ui/bench/job-tags';
import { NOT_TAGGED } from '../../../src/ham/ui/panels/worksheet-match';
import { WorksheetPanel } from '../../../src/ham/ui/panels/worksheet-panel';
import type { PanelContext } from '../../../src/ham/ui/station-panel';

const trace = s01Station.worksheets[0];
const CHAIN = trace.fields[0].answer as Record<string, string>;
const mixed: Worksheet = {
  id: 'mixed',
  title: 'Mixed',
  prompt: 'Fill it in',
  explanation: 'Right.',
  fields: [
    { id: 'mode', label: 'Mode', kind: 'choice', options: ['AM', 'FM'], answer: 'FM' },
    { id: 'mhz', label: 'Frequency', kind: 'number', answer: 146.55, tolerance: 0.01 },
    { id: 'where', label: 'Noise', kind: 'match', options: ['Low', 'High'], answer: { 'Under the power line': 'High', 'Open field': 'Low' } },
  ],
};
const config: HamStationConfig = { ...s01Station, worksheets: [trace, mixed] };
const station = (): HamStationManager => HamStationManager.createForTest(config, { nowS: 0 });

function open(m: HamStationManager): WorksheetPanel {
  const panel = new WorksheetPanel();
  panel.mount(document.body, { manager: m, act: (a) => m.act(a) } as PanelContext);

  return panel;
}
const el = <T extends HTMLElement>(id: string): T => {
  const found = document.querySelector<T>(`[data-testid="${id}"]`);
  if (!found) throw new Error(`missing ${id}`);

  return found;
};
const row = (part: string): string | null => el(`ham-ws-s01-trace-order-${part.replaceAll(' ', '-')}`).textContent;
/** The game builds the station and may show it before the checkpoint is put in (HamStationService.start, then restoreCheckpoint) */
function reload(m: HamStationManager, edit: (s: HamStationState) => void = () => undefined): HamStationManager {
  const saved = JSON.parse(JSON.stringify(m.getState())) as HamStationState;
  edit(saved);
  document.body.replaceChildren();
  const next = station();
  const panel = open(next);
  expect(next.restoreState(saved)).toBe(true);
  panel.update(next);

  return next;
}

afterEach(() => document.body.replaceChildren());

describe('a worksheet after the page is loaded again', () => {
  it('keeps the jobs of an accepted match sheet', () => {
    const m = station();
    for (const [part, job] of Object.entries(CHAIN)) jobTags.set(m, 's01-trace', 'order', part, job);
    m.act({ type: 'worksheet.answer', id: 's01-trace', values: { order: CHAIN } });
    const next = reload(m);
    for (const [part, job] of Object.entries(CHAIN)) expect(row(part)).toBe(job);
    expect(jobTags.deviceTagText(next, 'laptop', 99)).toBe(CHAIN.Laptop);
  });

  it('keeps the tags of a sheet that is not accepted yet, and the bench hears of them', () => {
    const m = station();
    jobTags.set(m, 's01-trace', 'order', 'Antenna', CHAIN.Laptop);
    const saved = m.getState();
    const next = station();
    const before = jobTags.version(next);
    next.restoreState(saved);
    expect(jobTags.version(next)).not.toBe(before);
    open(next);
    expect(row('Antenna')).toBe(CHAIN.Laptop);
    expect(row('Laptop')).toContain(NOT_TAGGED.split(',')[0]);
  });

  it('keeps the values of accepted choice, number and dropdown fields', () => {
    const m = station();
    m.act({ type: 'worksheet.answer', id: 'mixed', values: { mode: 'FM', mhz: 146.555, where: mixed.fields[2].answer as Record<string, string> } });
    // A later wrong try does not take the accepted sheet away
    m.act({ type: 'worksheet.answer', id: 'mixed', values: { mode: 'AM', mhz: 1, where: {} } });
    reload(m);
    expect(el<HTMLSelectElement>('ham-ws-mixed-mode').value).toBe('FM');
    expect(el('ham-ws-mixed-feedback').hidden).toBe(false);
    expect(el('ham-ws-mixed-feedback').textContent).toBe('Correct. Right.');
    expect(el('ham-ws-s01-trace-feedback').hidden).toBe(true);
    expect(el<HTMLInputElement>('ham-ws-mixed-mhz').value).toBe('146.555');
    expect(el<HTMLSelectElement>('ham-ws-mixed-where-Under-the-power-line').value).toBe('High');
  });

  it('shows the correct answers of an accepted sheet from a save without them', () => {
    const m = station();
    m.act({ type: 'worksheet.answer', id: 's01-trace', values: { order: CHAIN } });
    m.act({ type: 'worksheet.answer', id: 'mixed', values: { mode: 'FM', mhz: 146.55, where: mixed.fields[2].answer as Record<string, string> } });
    reload(m, (s) => {
      delete s.jobTags;
      for (const w of Object.values(s.worksheets)) delete w.values;
    });
    for (const [part, job] of Object.entries(CHAIN)) expect(row(part)).toBe(job);
    expect(el<HTMLInputElement>('ham-ws-mixed-mhz').value).toBe('146.55');
    expect(el('ham-ws-mixed-feedback').textContent).toBe('Correct. Right.');
  });

  it('starts empty when the mission is started again', () => {
    const m = station();
    jobTags.set(m, 's01-trace', 'order', 'Antenna', CHAIN.Antenna);
    open(station());
    expect(row('Antenna')).toContain(NOT_TAGGED.split(',')[0]);
  });
});

it('counts one attempt as "1 attempt"', () => {
  const m = station();
  const panel = open(m);
  for (const said of ['0 attempts', '1 attempt', '2 attempts']) {
    panel.update(m);
    expect([...document.querySelectorAll('.hl-stamp')].map((s) => s.textContent)).toContain(said);
    m.act({ type: 'worksheet.answer', id: 'mixed', values: { mode: 'AM' } });
  }
});
