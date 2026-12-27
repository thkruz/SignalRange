import { PartMenu } from '@app/site3d/interaction/menu';
import type { Area } from '@app/site3d/interaction/pick-areas';
import { clickOn, menuOf, type PartAction, type PickablePart, type Place } from '@app/site3d/interaction/place';
import { type PlaceStage, PlaceView } from '@app/site3d/interaction/place-view';
import type { StageClient } from '@app/site3d/interaction/stage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { examplePlace } from './example-place';

/** A stage without a graphics card: the camera is there at once, and every part that is asked for is seen */
class FlatStage implements PlaceStage {
  client: StageClient | null = null;
  lit: readonly string[] = [];
  hidden = new Set<string>();
  private pose_: ReturnType<PlaceStage['pose']> = null;
  readonly parts = Object.assign(() => [[0, 1.2, 0] as const], {
    sight: () => ({
      pose: this.pose_!,
      areas: (keys: readonly string[]) =>
        new Map(
          keys
            .filter((k) => !this.hidden.has(k))
            .map((k, i): [string, Area] => [
              k,
              {
                outline: [
                  [i / 9, 0],
                  [i / 9 + 0.1, 0],
                  [i / 9, 0.1],
                ],
                anchor: [i / 9, 0.05],
                size: [40, 40],
              },
            ])
        ),
    }),
  });
  attach(client: StageClient): void {
    this.client = client;
  }
  detach(): void {
    this.client = null;
  }
  goTo(pose: NonNullable<ReturnType<PlaceStage['pose']>>): void {
    this.pose_ = pose;
    this.client?.moved();
  }
  pose = () => this.pose_;
  isWalking = () => false;
  drag = vi.fn();
  settle = vi.fn();
  highlight(keys: readonly string[]): void {
    this.lit = keys;
  }
}

const sim = { override: true, time: '14:02:31' };
let stage: FlatStage;
let host: HTMLElement;
let view: PlaceView;
const part = (id: string): SVGElement => host.querySelector<SVGElement>(`[data-sel="${id}"]`)!;
const click = (el: Element): boolean => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const panel = (): HTMLElement => host.querySelector<HTMLElement>('.pv-panel')!;
const press = (el: Element, key: string): boolean => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

beforeEach(() => {
  Object.assign(sim, { override: true, time: '14:02:31' });
  host = document.createElement('div');
  document.body.append(host);
  stage = new FlatStage();
  view = new PlaceView(host, stage, examplePlace(sim));
});

afterEach(() => {
  view.dispose();
  document.body.innerHTML = '';
});

describe('a small place', () => {
  it('opens a close look at the switch, sets it, and steps back', () => {
    click(part('override'));
    expect(view.here()).toEqual({ spot: 'panel', look: 'override' });
    expect(panel().hidden).toBe(false);
    expect(panel().textContent).toContain('Override on');
    click(panel().querySelector('[data-do="toggle"]')!);
    expect(sim.override).toBe(false);
    expect(panel().textContent).toContain('Override off');
    click(part('override'));
    expect(sim.override).toBe(true);
    press(part('override'), 'Escape');
    expect(view.here().look).toBeNull();
    expect(panel().hidden).toBe(true);
  });

  it('walks to the clock first, then reads its face', () => {
    click(part('station-clock'));
    expect(view.here()).toEqual({ spot: 'clock', look: null });
    press(part('station-clock'), 'Enter');
    expect(view.here().look).toBe('station-clock');
    expect(panel().querySelector('.pv-panel-state')?.textContent).toBe('14:02:31');
    sim.time = '14:02:32';
    view.refresh();
    expect(panel().querySelector('.pv-panel-state')?.textContent).toBe('14:02:32');
    expect(part('station-clock').getAttribute('aria-label')).toBe('Station clock, 14:02:32');
  });

  it('shows the name and state of what is pointed at, and lights it up', () => {
    part('override').dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    expect(stage.lit).toEqual(['override']);
    expect(host.querySelector('.pv-tag')?.textContent).toBe('Local override switchOverride on');
    part('override').dispatchEvent(new MouseEvent('pointerout', { bubbles: true }));
    expect(stage.lit).toEqual([]);
  });

  it('keeps the light on what has keyboard focus when an action changes it', () => {
    press(document.body, 'Tab');
    part('override').focus();
    expect(stage.lit).toEqual(['override']);
    stage.lit = [];
    view.refresh();
    expect(stage.lit).toEqual(['override']);
  });

  it('opens the menu on a right click, with a way to look closer', () => {
    part('override').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
    expect(PartMenu.isOpen()).toBe(true);
    expect([...document.querySelectorAll('.pp-menu [data-item]')].map((el) => el.textContent?.trim())).toEqual(['Switch override off', 'Look closer']);
  });

  it('lets the keyboard reach a hidden part only where the player stands', () => {
    stage.hidden = new Set(['override', 'station-clock']);
    view.refresh();
    expect(part('override').classList.contains('is-hidden')).toBe(true);
    expect(part('station-clock')).toBeNull();
  });

  it('leaves the close look when what was looked at is gone', () => {
    const place = examplePlace(sim);
    let isGone = false;
    const moves: (string | null)[] = [];
    view.dispose();
    host.replaceChildren();
    view = new PlaceView(host, stage, { ...place, parts: () => place.parts().filter((p) => !isGone || p.id !== 'override') }, { onMove: ({ look }) => moves.push(look) });
    view.lookAt('override');
    isGone = true;
    view.refresh();
    expect(view.here().look).toBeNull();
    expect(moves).toEqual(['override', null]);
    expect(panel().hidden).toBe(true);
  });
});

describe('what a click and the menu offer', () => {
  const action = (id: string, more: Partial<PartAction> = {}): PartAction => ({ id, label: id, run: () => undefined, ...more });
  const place: Place = { parts: () => [], spots: [{ id: 'a', room: 'r', name: 'the rack', eye: [0, 0, 0], look: [0, 0, 1] }] };
  const here = { spot: 'a', look: null };
  const some = (actions: PartAction[], more: Partial<PickablePart> = {}): PickablePart => ({ id: 'p', name: 'P', actions: () => actions, ...more });

  it('puts the main action first and the rest under More', () => {
    const items = menuOf(place, some([action('x'), action('y', { primary: true }), action('z', { more: true })]), here).items;
    expect(items.map((i) => i.id)).toEqual(['do:y', 'do:x', 'more']);
    expect(items[2].children?.map((i) => i.id)).toEqual(['do:z']);
  });

  it('never runs an action by a plain click that asks first, or that is not possible', () => {
    expect(clickOn(place, some([action('x', { confirm: 'Sure?' })]), here)).toBe('menu');
    expect(clickOn(place, some([action('x', { disabled: true })]), here)).toBe('menu');
    expect(clickOn(place, some([action('x')]), here)).toMatchObject({ kind: 'run' });
  });

  it('offers only the way there from another spot', () => {
    expect(menuOf(place, some([action('x')], { spot: 'a' }), { spot: 'b', look: null }).items.map((i) => i.label)).toEqual(['Go to the rack']);
  });
});
