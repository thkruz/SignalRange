// @vitest-environment jsdom
import { missionParts } from '@app/site3d/editor/mission-parts';
import { RoomsPanel } from '@app/site3d/editor/rooms-panel';
import { EditSession } from '@app/site3d/editor/session';
import { spotUse } from '@app/site3d/editor/spot-use';
import { problemText } from '@app/site3d/editor/words';
import type { SiteLayout, Vec3 } from '@app/site3d/layout/site-layout';
import { spotsOf } from '@app/site3d/layout/spots';
import vt01File from '@app/site3d/layout/vt-01.json';
import { roomsOf } from '@app/site3d/sites';
import { beforeEach, describe, expect, it } from 'vitest';
import catalogFile from '../../src/site3d/catalog/parts-catalog.json';

const vt = vt01File as unknown as SiteLayout;
const catalog = catalogFile as never;

const memory = (): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> => {
  const kept = new Map<string, string>();

  return {
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, v) => {
      kept.set(k, v);
    },
    removeItem: (k) => {
      kept.delete(k);
    },
  };
};

let store = memory();
let session: EditSession;
let view: { eye: Vec3; look: Vec3 };
let said: string;
let went: string[];
let panel: RoomsPanel;
let shown: HTMLElement;

function draw(): void {
  shown = document.createElement('div');
  shown.append(panel.spots(), panel.rooms());
}
function press(text: string): void {
  const found = [...shown.querySelectorAll('button')].find((b) => b.textContent === text);
  if (!found) throw new Error(`no button ${text}`);
  found.click();
}
function type(name: string, value: string, nth = 0): void {
  const input = shown.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)[nth];
  input.value = value;
  input.onchange?.(new Event('change'));
}
const spot = (id: string) => spotsOf(session.layout, catalog).find((s) => s.id === id);

beforeEach(() => {
  store = memory();
  session = new EditSession('vt-01', vt, catalog, store);
  [view, said, went] = [{ eye: [0, 1.6, 1], look: [0, 1, -1] }, '', []];
  panel = new RoomsPanel(
    {
      layout: () => session.layout,
      edit: (done, message) => {
        said = done.ok ? message : problemText(done.reason);
        if (done.ok) session.apply(done.layout);
        draw();
      },
      view: () => view,
      goTo: (id) => went.push(id),
      chosenPart: () => undefined,
      use: (id) => spotUse(session.layout, id, new Map(), 9),
      redraw: draw,
    },
    () => catalog
  );
  draw();
});

describe('camera spots in the panel', () => {
  it('adds, previews, moves, aims, renames and deletes a spot', () => {
    (shown.querySelector('input[name="new-spot"]') as HTMLInputElement).value = 'By the door';
    press('Add spot');
    expect(spot('by-the-door')).toMatchObject({ name: 'By the door', room: 'equipment', eye: view.eye, look: view.look });
    press('Preview');
    expect(went).toEqual(['by-the-door']);

    const first = view;
    view = { eye: [1, 1.5, 1.2], look: [1, 1, -0.5] };
    press('Stand here');
    expect(spot('by-the-door')).toMatchObject({ eye: view.eye, look: first.look });
    press('Aim here');
    expect(spot('by-the-door')).toMatchObject(view);
    type('spot-name', 'Door');
    type('spot-id', 'door');
    expect(spot('door')?.name).toBe('Door');
    press('Delete spot');
    expect(session.layout.spots).toEqual(vt.spots);
  });

  it('keeps the spots that the game goes to and says why', () => {
    for (const { id } of vt.spots) {
      expect(spotUse(vt, id, new Map(), 9), id).toContain('It cannot be deleted');
    }
    press(vt.spots[0].name);
    const locked = [...shown.querySelectorAll('button')].find((b) => b.textContent === 'Delete spot');
    expect(locked?.disabled).toBe(true);
    expect(shown.querySelector<HTMLInputElement>('input[name="spot-id"]')?.disabled).toBe(true);
    expect(shown.querySelector('.level-editor-locked')?.textContent).toContain(`"${vt.spots[0].id}"`);
  });

  it('keeps the only spot of a part that a mission needs, and names the mission', () => {
    const part = vt.racks[0].units[0].part;
    const layout = { ...vt, spots: [...vt.spots, { id: 'mine', room: 'equipment', name: 'Mine', eye: [0, 1, 1] as Vec3, look: [0, 1, 0] as Vec3, part }] };
    const mission = { campaign: 'c', id: 'm', name: '3 Night watch', objectives: [{ type: 'unit-read', params: { part } }] } as never;
    const needs = missionParts([mission], { rooms: roomsOf(layout) as never });
    expect(spotUse(layout, 'mine', needs, 2)).toContain('mission 3 Night watch needs it');
    expect(spotUse(layout, 'mine', new Map(), 2)).toBeUndefined();
  });
});

describe('rooms in the panel', () => {
  it('changes walls, window, doors and lights, with undo, redo and a kept draft', () => {
    type('south wall z', '2', 0);
    expect(session.layout.shape?.equipment.south).toBe(2);
    type('top height', '2.3');
    type('to the yard z', '0.5');
    type('operations 1 z', '-0.6');
    const { shape } = session.layout;
    expect([shape?.window.head, shape?.ops.entryZ, shape?.opsLamps[0][1]]).toEqual([2.3, 0.5, -0.6]);

    const last = session.layout;
    for (let i = 0; i < 4; i++) session.undo();
    expect(session.layout).toEqual(vt);
    for (let i = 0; i < 4; i++) session.redo();
    expect(session.layout).toEqual(last);
    // The next visit
    expect(new EditSession('vt-01', vt, catalog, store).layout).toEqual(last);
  });

  it('refuses a wall in front of a light and says so', () => {
    type('west wall x', '1', 0);
    expect(session.layout).toEqual(vt);
    expect(said).toMatch(/\.$/u);
    expect(said.length).toBeGreaterThan(20);
  });
});
