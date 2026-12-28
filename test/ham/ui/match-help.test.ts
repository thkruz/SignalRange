import { afterEach, describe, expect, it } from 'vitest';
import { s01Station } from '../../../src/campaigns/ham-sdr/tech/s01-station';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import { jobTags } from '../../../src/ham/ui/bench/job-tags';
import { BenchView3d } from '../../../src/ham/ui/bench3d/bench-view-3d';
import { openPlace } from '../../../src/ham/ui/bench3d/places';
import { WorksheetPanel } from '../../../src/ham/ui/panels/worksheet-panel';
import type { PanelContext } from '../../../src/ham/ui/station-panel';
import { clickOn, menuOf } from '../../../src/site3d/interaction/place';
import { harness } from '../manager/harness';

const trace = s01Station.worksheets[0];
const CHAIN = trace.fields[0].answer as Record<string, string>;
const PLACE = { spots: [], parts: () => [] };
const HERE = { spot: '', look: null };

afterEach(() => {
  document.body.replaceChildren();
  HamStationManager.destroy();
});

describe('a worksheet that asks for the job of each part', () => {
  it('has the jobs of the laptop at the first level of its menu while it is open', async () => {
    const { m } = harness(structuredClone(s01Station));
    const ctx = { manager: m, act: (a: Parameters<typeof m.act>[0]) => m.act(a), feedback: () => undefined, journal: [] };
    const view = new BenchView3d(ctx, await openPlace('shack'));
    const laptop = () => view['parts_']().find((p) => p.id === 'dev:laptop')!;
    const first = (): string[] => menuOf(PLACE, laptop(), HERE).items.flatMap((i) => ('label' in i ? [i.label] : []));
    for (const job of Object.values(CHAIN)) expect(first()).toContain(`Laptop: ${job}`);
    expect(clickOn(PLACE, laptop(), HERE)).toMatchObject({ kind: 'run', action: { id: 'program:signalbench' } });
    // Every other part has a panel for them
    const antenna = menuOf(PLACE, view['parts_']().find((p) => p.id === 'dev:sdr-ant')!, HERE).items.flatMap((i) => ('label' in i ? [i.label] : []));
    expect(antenna.join()).not.toContain('Antenna:');
    m.act({ type: 'worksheet.answer', id: trace.id, values: { order: CHAIN } });
    expect(first().join()).not.toContain('Laptop:');
  });

  it('says how to reach the laptop, and names the wrong parts without their jobs', () => {
    const { m } = harness(structuredClone(s01Station));
    new WorksheetPanel().mount(document.body, { manager: m, act: (a) => m.act(a) } as PanelContext);
    const text = (id: string): string => document.querySelector(`[data-testid="ham-ws-s01-trace-${id}"]`)?.textContent ?? '';
    expect(text('order-Laptop')).toBe('not tagged yet, right-click it on the bench');
    expect(text('order-Antenna')).toBe('not tagged yet, click it on the bench');
    for (const [part, job] of Object.entries(CHAIN)) jobTags.set(m, trace.id, 'order', part, part === 'Antenna' ? CHAIN.Laptop : job);
    document.querySelector<HTMLElement>('[data-testid="ham-ws-s01-trace-submit"]')?.click();
    expect(text('feedback')).toMatch(/ Look again at: Antenna\.$/u);
    expect(text('feedback')).not.toContain(CHAIN.Antenna);
    expect(m.worksheet(trace.id)).toMatchObject({ attempts: 1, correct: false });
  });
});
