/**
 * @file bench-host - The bench of a mission: in 3D when its station names a room and this machine can draw it, else drawn
 */

import type { HamAction, HamStationManager } from '@app/ham/ham-station-manager';
import { h } from '@app/ham/ui/ui-kit';
import { type BenchModel, SDR_PROGRAM } from '../bench/bench-model';
import { BenchScene, type BenchSelection } from '../bench/bench-scene';
import type { PanelContext } from '../station-panel';
import './bench3d.css';
import { modelFor } from './bench-models';
import { Bench3dStage } from './bench-stage-3d';
import type { BenchView3d } from './bench-view-3d';
import { type BenchPlace, type BenchPlaceId, openPlace } from './places';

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
  render(m: HamStationManager, force?: boolean): void;
  /** Why the room has no place for what this would do; null when it has */
  noRoom?(a: HamAction): string | null;
  dispose(): void;
}

const HANDHELDS: readonly string[] = ['handheld', 'dmr-handheld'];

/** They stand by themselves and reach what they are plugged into with a lead of their own */
const ON_A_LEAD: readonly string[] = ['dummy-load', 'audio-interface'];
const hasLead = (kind: string | undefined): boolean => ON_A_LEAD.includes(kind ?? '');

/**
 * A handheld stands on the bench and holds its antenna up. The bench model goes by the size of the drawings, where the
 * antenna is the larger one, and would hang the radio under it.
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
  private drawn_: BenchScene | null = null;
  private view3d_: BenchView3d | null = null;
  /** The room asked for, and whether 3D was given up for this station */
  private wanted_: BenchPlaceId | null = null;
  private hasGivenUp_ = false;
  private isDisposed_ = false;
  private readonly off_: () => void;

  constructor(
    private readonly ctx_: PanelContext,
    private readonly onSelect_: (s: BenchSelection) => void,
    private readonly onInspect_: (s: BenchSelection) => void
  ) {
    this.off_ = Bench3dStage.getInstance().onStatus(() => this.settle_());
    this.choose_();
  }

  private get bench_(): BenchScene | BenchView3d | null {
    return this.view3d_ ?? this.drawn_;
  }

  /** 3D or drawn, by the config of the station that is loaded now */
  private choose_(): void {
    const wanted = this.ctx_.manager.config.bench3d ?? null;
    if (wanted === this.wanted_ && (this.bench_ || wanted)) return;
    this.wanted_ = wanted;
    this.hasGivenUp_ = false;
    this.view3d_?.dispose();
    this.view3d_ = null;
    if (wanted && Bench3dStage.supported()) {
      this.drawn_?.dispose();
      this.drawn_ = null;
      this.el.replaceChildren(h('p', { class: 'ham-bench3d-wait', role: 'status', text: 'Setting up the bench...' }));
      void this.open3d_(wanted);
    } else {
      this.draw2d_();
    }
  }

  private async open3d_(id: BenchPlaceId): Promise<void> {
    try {
      const [room, { BenchView3d: View }, { withEquipment }] = await Promise.all([
        openPlace(id),
        import('./bench-view-3d'),
        import('@app/campaigns/ham-sdr/site3d/shack-equipment'),
      ]);
      if (this.isDisposed_ || this.wanted_ !== id) return;
      const place = { ...room, layout: withEquipment(room.layout, this.models_(room)) };
      const view = new View(this.ctx_, place);
      standHandhelds(view['model_'], this.ctx_.manager);
      view.render();
      // Radios, meters and the other instruments open in the close-up of the station tab, as they do from the drawn bench
      view['model_'].on((e) => {
        if (e.type === 'open' && e.id !== SDR_PROGRAM) this.onInspect_({ kind: 'device', id: e.deviceId });
      });
      const state = view.sceneState();
      this.view3d_ = view;
      Bench3dStage.getInstance().load(`${id}:${state.scenery.map((i) => i.part).join()}:${state.parts.map((p) => p.model.model).join()}`, state);
      this.settle_();
    } catch (error) {
      console.warn('The 3D bench is not available:', error);
      this.draw2d_(true);
    }
  }

  /** The models of the equipment this mission has */
  private models_({ catalog }: BenchPlace): (string | null)[] {
    const m = this.ctx_.manager;

    return m
      .devices()
      .map(
        ({ id, kind, profileId, antenna }) =>
          modelFor({ kind, profileId, antennaKind: antenna?.kind, elementsM: antenna?.elementLengthsM, isOutside: m.config.outside3d?.includes(id), ports: m.ports(id) }, catalog)
            .model
      );
  }

  /** The stage is up or has failed */
  private settle_(): void {
    const stage = Bench3dStage.getInstance();
    if (!this.view3d_ || this.isDisposed_) return;
    if (stage.hasFailed()) {
      this.draw2d_(stage.canRetry());
    } else if (stage.isUp() && !this.view3d_.el.isConnected) {
      this.el.replaceChildren(this.view3d_.el);
      this.view3d_.open();
    }
  }

  private draw2d_(canRetry = false): void {
    this.hasGivenUp_ = this.wanted_ !== null;
    this.view3d_?.dispose();
    this.view3d_ = null;
    if (this.isDisposed_) return;
    this.drawn_ ??= new BenchScene(this.ctx_, this.onSelect_, this.onInspect_);
    this.el.replaceChildren(...(canRetry ? [this.retry_()] : []), this.drawn_.el);
    this.drawn_.render(this.ctx_.manager, true);
  }

  /** The 3D bench did not load: the drawn one is here, and this asks again */
  private retry_(): HTMLElement {
    const button = h('button', { type: 'button', class: 'ham-bench3d-retry', 'data-testid': 'ham-bench3d-retry', text: 'The 3D bench did not load. Try again' });
    button.addEventListener('click', () => {
      this.wanted_ = null;
      this.drawn_?.dispose();
      this.drawn_ = null;
      this.choose_();
    });

    return button;
  }

  /** Why the room has no place for what this would do; the drawn bench has no room */
  noRoom(a: HamAction): string | null {
    return this.hasGivenUp_ ? null : (this.view3d_?.noRoom(a) ?? null);
  }

  /** For checks */
  get is3d(): boolean {
    return this.view3d_ !== null && !this.hasGivenUp_;
  }

  get selection(): BenchSelection {
    return this.bench_?.selection ?? null;
  }

  get busy(): boolean {
    return this.bench_?.busy ?? false;
  }

  get undoDepth(): number {
    return this.bench_?.undoDepth ?? 0;
  }

  select(s: BenchSelection): void {
    this.bench_?.select(s);
  }

  inspect(s: BenchSelection): void {
    this.bench_?.inspect(s);
  }

  undo(): void {
    this.bench_?.undo();
  }

  clickPort(deviceId: string, portId: string): void {
    this.bench_?.clickPort(deviceId, portId);
  }

  announce(text: string): void {
    this.bench_?.announce(text);
  }

  render(m: HamStationManager, force = false): void {
    this.choose_();
    this.bench_?.render(m, force);
  }

  dispose(): void {
    this.isDisposed_ = true;
    this.off_();
    this.view3d_?.dispose();
    this.drawn_?.dispose();
    this.el.remove();
  }
}
