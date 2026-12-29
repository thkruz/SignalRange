/**
 * @file bench-host - The bench of a mission, in 3D. While it loads, and when it cannot be shown, a status stands in its place.
 */

import type { HamAction, HamStationManager } from '@app/ham/ham-station-manager';
import { h } from '@app/ham/ui/ui-kit';
import { type BenchModel, type BenchSelection, SDR_PROGRAM } from '../bench/bench-model';
import type { PanelContext } from '../station-panel';
import './bench3d.css';
import { Bench3dStage } from './bench-stage-3d';
import type { BenchView3d } from './bench-view-3d';
import { missionModels } from './mission-models';
import { type BenchPlaceId, openPlace } from './places';

/** What the station tab and the close-up need of a bench */
export interface BenchView {
  readonly el: HTMLElement;
  readonly selection: BenchSelection;
  readonly busy: boolean;
  readonly undoDepth: number;
  select(s: BenchSelection): void;
  inspect(s: BenchSelection): void;
  undo(): void;
  clickPort(deviceId: string, portId: string): void;
  announce(text: string): void;
  render(): void;
  /** Why the room has no place for what this would do; null when it has */
  noRoom?(a: HamAction): string | null;
  dispose(): void;
}

const HANDHELDS: readonly string[] = ['handheld', 'dmr-handheld'];

/** They stand by themselves and reach what they are plugged into with a lead of their own */
const ON_A_LEAD: readonly string[] = ['dummy-load', 'audio-interface'];
const hasLead = (kind: string | undefined): boolean => ON_A_LEAD.includes(kind ?? '');

/**
 * A handheld stands on the bench and holds its antenna up. The bench model takes the antenna for the larger part, and
 * would hang the radio under it.
 */
export function standHandhelds(model: BenchModel, manager: HamStationManager): void {
  const kindOf = (id: string): string | undefined => manager.device(id)?.kind;
  model['geo_'].seats = () =>
    new Map(
      [...model['deriveSeats_']()]
        .filter(([id, seat]) => !hasLead(kindOf(id)) && !hasLead(kindOf(seat.parentId)))
        .map(([id, seat]) =>
          HANDHELDS.includes(kindOf(id) ?? '') && kindOf(seat.parentId) === 'antenna'
            ? [seat.parentId, { parentId: id, connId: seat.connId, own: seat.host, host: seat.own }]
            : [id, seat]
        )
    );
}

export class BenchHost implements BenchView {
  /** The same element for as long as the tab is open; the bench in it changes */
  readonly el = h('div', { class: 'ham-bench-host' });
  private view3d_: BenchView3d | null = null;
  /** The room asked for */
  private wanted_: BenchPlaceId | null = null;
  private isDisposed_ = false;
  private readonly off_: () => void;
  private readonly restore_ = (): void => this.retry_();

  constructor(
    private readonly ctx_: PanelContext,
    private readonly onInspect_: (s: BenchSelection) => void,
    private readonly onLook_: () => void = () => undefined
  ) {
    const stage = Bench3dStage.getInstance();
    this.off_ = stage.onStatus(() => this.settle_());
    stage.restoreLost = this.restore_;
    this.choose_();
  }

  /** The room of the station that is loaded now; a station that names none stands in the shack */
  private choose_(): void {
    const wanted = this.ctx_.manager.config.bench3d ?? 'shack';
    if (wanted === this.wanted_) return;
    this.wanted_ = wanted;
    this.view3d_?.dispose();
    this.view3d_ = null;
    if (!Bench3dStage.supported()) {
      this.tellNo3d_();

      return;
    }
    this.el.replaceChildren(h('p', { class: 'ham-bench3d-wait', role: 'status', text: 'Setting up the bench...' }));
    void this.open3d_(wanted);
  }

  private async open3d_(id: BenchPlaceId): Promise<void> {
    try {
      const [room, { BenchView3d: View }] = await Promise.all([openPlace(id), import('./bench-view-3d')]);
      if (this.isDisposed_ || this.wanted_ !== id) return;
      const { manager } = this.ctx_;
      const models = missionModels(manager.devices(), manager.config, (part) => manager.ports(part), room.catalog);
      const place = { ...room, layout: room.equip(room.layout, models) };
      const view = new View(this.ctx_, place);
      view.onLook = this.onLook_;
      standHandhelds(view['model_'], this.ctx_.manager);
      view.render();
      // Radios, meters and the other instruments open in the close-up of the station tab
      view['model_'].on((e) => {
        if (e.type === 'open' && e.id !== SDR_PROGRAM) this.onInspect_({ kind: 'device', id: e.deviceId });
      });
      const state = view.sceneState();
      this.view3d_ = view;
      Bench3dStage.getInstance().load(`${id}:${state.scenery.map((i) => i.part).join()}:${state.parts.map((p) => p.model.model).join()}`, state);
      this.settle_();
    } catch (error) {
      console.warn('The 3D bench is not available:', error);
      if (!this.isDisposed_ && this.wanted_ === id) this.tellFailed_('The 3D bench did not load');
    }
  }

  /** The stage is up or has failed */
  private settle_(): void {
    const stage = Bench3dStage.getInstance();
    if (!this.view3d_ || this.isDisposed_) return;
    if (stage.hasFailed()) {
      if (stage.canRetry()) this.tellFailed_(this.view3d_.el.isConnected ? 'The 3D picture of the bench was lost' : 'The 3D bench did not load');
      else this.tellNo3d_();
    } else if (stage.isUp() && !this.view3d_.el.isConnected) {
      this.el.replaceChildren(this.view3d_.el);
      this.view3d_.open();
    }
  }

  private tellNo3d_(): void {
    this.tell_('This browser cannot show 3D', 'The bench needs WebGL 2. Switch on hardware acceleration in the browser settings, or open the game in another browser.');
  }

  private tellFailed_(title: string): void {
    this.tell_(title, 'Try again. If that does not help, check the connection and restart the browser. Your work is kept.');
  }

  /** In place of the bench: what is wrong, and a button that asks again */
  private tell_(title: string, advice: string): void {
    this.view3d_?.dispose();
    this.view3d_ = null;
    const button = h('button', { type: 'button', class: 'ham-bench3d-retry', 'data-testid': 'ham-bench3d-retry', text: 'Try again' });
    button.addEventListener('click', () => this.retry_());
    this.el.replaceChildren(
      h('div', { class: 'ham-bench3d-status', 'data-testid': 'ham-bench3d-status', role: 'status' }, h('p', { text: title }), h('p', { text: advice }), button)
    );
  }

  private retry_(): void {
    if (this.isDisposed_) return;
    this.wanted_ = null;
    this.choose_();
  }

  /** Why the room has no place for what this would do; null when it has */
  noRoom(a: HamAction): string | null {
    return this.view3d_?.noRoom(a) ?? null;
  }

  /** For checks */
  get is3d(): boolean {
    return this.view3d_ !== null;
  }

  get selection(): BenchSelection {
    return this.view3d_?.selection ?? null;
  }

  get busy(): boolean {
    return this.view3d_?.busy ?? false;
  }

  get undoDepth(): number {
    return this.view3d_?.undoDepth ?? 0;
  }

  select(s: BenchSelection): void {
    this.view3d_?.select(s);
  }

  inspect(s: BenchSelection): void {
    this.view3d_?.inspect(s);
  }

  undo(): void {
    this.view3d_?.undo();
  }

  clickPort(deviceId: string, portId: string): void {
    this.view3d_?.clickPort(deviceId, portId);
  }

  announce(text: string): void {
    this.view3d_?.announce(text);
  }

  render(): void {
    this.choose_();
    this.view3d_?.render();
  }

  dispose(): void {
    this.isDisposed_ = true;
    this.off_();
    const stage = Bench3dStage.getInstance();
    if (stage.restoreLost === this.restore_) stage.restoreLost = null;
    this.view3d_?.dispose();
    this.el.remove();
  }
}
