/**
 * @file fault-offers.test - Every fault that the level editor offers does something that a person can see
 * @description Goes through the panel by hand: each cable and part is selected, and each fault offered there is added alone.
 */
import { readFileSync } from 'node:fs';
import rawCatalog from '@app/site3d/catalog/parts-catalog.json';
import { FaultsPanel } from '@app/site3d/editor/faults-panel';
import { effectsOf, hasScreen } from '@app/site3d/faults/effects';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';

const catalog = rawCatalog as unknown as PartsCatalog;
const OTHER_CORD = 'The other power cord still feeds this unit';

/** The words of each fault that the panel offers for one selection, each in a variant of its own */
function offeredFor(layout: SiteLayout, chosen: { part?: string; cable?: string }): string[] {
  const root = document.createElement('div');
  const open = (): FaultsPanel => {
    const panel: FaultsPanel = new FaultsPanel(
      {
        layout: () => layout,
        chosenPart: () => chosen.part,
        chosenCable: () => chosen.cable,
        show: () => undefined,
        say: () => undefined,
        redraw: () => root.replaceChildren(panel.panel()),
      },
      catalog
    );
    root.replaceChildren(panel.panel());
    [...root.querySelectorAll('button')].find((b) => b.textContent === 'New variant')?.click();

    return panel;
  };
  const choices = (): (() => void)[] => [
    ...[...root.querySelectorAll('button')].filter((b) => b.textContent?.startsWith('Take ')).map((b) => () => b.click()),
    ...[...root.querySelectorAll('select')].flatMap((list) =>
      [...list.options]
        .filter(({ value }) => value !== '')
        .map(({ value }) => () => {
          list.value = value;
          list.dispatchEvent(new Event('change'));
        })
    ),
  ];
  open();

  return choices().map((_, i) => {
    const panel = open();
    choices()[i]();
    expect(panel.trouble()).toBeUndefined();

    return root.querySelector('li small')?.textContent ?? 'nothing was added';
  });
}

describe('the faults on offer', () => {
  it.each<[string, Record<string, number>]>([
    ['vt-01', { all: 176, simulated: 111, visible: 43, otherCord: 22 }],
    ['gw-01', { all: 169, simulated: 110, visible: 43, otherCord: 16 }],
    ['sh-02', { all: 156, simulated: 110, visible: 30, otherCord: 16 }],
  ])(
    'in %s all have an effect',
    (id, counts) => {
      const layout = JSON.parse(readFileSync(`src/site3d/layout/${id}.json`, 'utf8')) as SiteLayout;
      const parts = [...layout.racks.flatMap((r) => r.units.map((u) => u.part)), ...layout.items.map((i) => i.part)];
      const words = [...layout.cables.map((c) => ({ cable: c.id })), ...parts.map((part) => ({ part }))].flatMap((chosen) => offeredFor(layout, chosen));
      const simulated = words.filter((w) => w === 'Room and simulation').length;
      const otherCord = words.filter((w) => w === OTHER_CORD).length;
      const visible = words.filter((w) => /^.+ \(.+\) (?:is|are) dark\.|shows? "No signal"\.$/u.test(w)).length;
      expect({ all: words.length, simulated, visible, otherCord }).toEqual(counts);
      expect(simulated + visible + otherCord).toBe(words.length);
    },
    60_000
  );
});

describe('the screens of a computer', () => {
  const layout = JSON.parse(readFileSync('src/site3d/layout/vt-01.json', 'utf8')) as SiteLayout;
  const cables = layout.cables.filter(({ to }) => /^monitor\.1[AB]:DisplayPort/u.test(to)).map(({ id }) => ({ kind: 'missing-cable' as const, cable: id }));

  it('shows no picture any more when the last video cable is gone', () => {
    expect(cables).toHaveLength(2);
    expect(hasScreen(layout, effectsOf(layout, { faults: cables.slice(0, 1) }), 'workstation.1')).toBe(true);
    expect(hasScreen(layout, effectsOf(layout, { faults: cables }), 'workstation.1')).toBe(false);
    expect(hasScreen(layout, effectsOf(layout, { faults: cables }), 'workstation.2')).toBe(true);
  });
});
