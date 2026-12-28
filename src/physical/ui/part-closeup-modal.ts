/**
 * @file part-closeup-modal - Close-up of one part of the site (Phase 38.1, WP12)
 * @description A close-up of the 3D site with a live SVG overlay: connectors with seat
 * depth, corrosion and water, cable damage once revealed, part regions. Selecting
 * a point is free; only an action button costs sim time, and every button shows
 * its cost first. The plant decides what happens and the panel shows the latest
 * result large with the history (repeats collapsed) beneath it.
 */

import { showConnectorView } from '@app/campaigns/frontline/connector-view/connector-view';
import { closeupFor } from '@app/campaigns/frontline/site-hotspots';
import { closeupPose, modeOf, type OverlayView, placeCloseup, placeFault } from '@app/campaigns/frontline/site3d/overlay';
import { PASSING, partsWithCords, targetKey } from '@app/campaigns/frontline/site3d/site3d-map';
import { Site3dStage } from '@app/campaigns/frontline/site3d/site3d-stage';
import { type SiteState, siteStateOf } from '@app/campaigns/frontline/site3d/site3d-state';
import { syncSite3dStatus } from '@app/campaigns/frontline/site3d/site3d-status';
import { DraggableModal } from '@app/engine/ui/draggable-modal';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { displayViewport } from '@app/game-menu/display-viewport';
import { TentControl } from '@app/pages/mission-control/tent-control';
import type { PhysicalPlantManager } from '@app/physical/physical-plant-manager';
import { PhysicalPlantService } from '@app/physical/physical-plant-service';
import { affordanceOf, DISRUPTIVE_ACTIONS, VERB_COSTS_S } from '@app/physical/plant-verb-rules';
import { ImmersiveView } from '@app/presentation/immersive-view';
import { bindParts } from '@app/site3d/interaction/bind';
import { dragToLook } from '@app/site3d/interaction/drag';
import { type MenuRequest, PartMenu } from '@app/site3d/interaction/menu';
import { morphInto, pointAlong, shapeCentre, shapeSvg, svgOpen, VIEW_W, viewHeight } from '@app/site3d/interaction/overlay-svg';
import type { StageClient } from '@app/site3d/interaction/stage';
import { evidenceCallouts } from './closeup-evidence';
import { type FaceTone, fpPlate, fpPush, fpSelector } from './faceplate-kit';
import { FaceplateLights, type LedAnchor } from './faceplate-lights';
import { buildPartMenu, type MenuCommand } from './part-menu-model';
import { actionCost, actionHistory, batteryText, type LogLine, METER_LABELS, METER_TOOLS, type MeterTool, type PlantAction, runPlantAction } from './plant-actions';
import { escapeHtml, formatCost, internetPaths, partPip, plantUiState, targetType, toolAppliesTo, type UiVerb, VERB_LABELS, verbsFor } from './plant-ui-helpers';
import { hideResultNote } from './result-note';
import type { CloseupDef, CloseupId } from './site-types';
import './faceplate.css';
import './plant-ui.css';

/** Observation first, then fixes; the disruptive ones are drawn last and styled secondary */
const BONDS = {
  generator: { point: 'generator', label: 'Generator ground clamp' },
  'skylink-dish': { point: 'mast', label: 'Mast ground clamp' },
  'power-station': { point: 'entry', label: 'Cable entry ground clamp' },
} as const;
function bondFor(target: string) {
  return Object.values(BONDS).find((bond) => 'ground-' + bond.point === target);
}

const VERB_ORDER: UiVerb[] = [
  'inspect',
  'wiggle',
  'feel',
  'tighten',
  'seal',
  'refuel',
  'setMode',
  'clearSnow',
  'removeNet',
  'reroute',
  'plugIn',
  'reseat',
  'unplug',
  'swap',
  'powerCycle',
];

const PANEL_W = 360;
const THROW_MS = 650;
const CONTROL_SELECTOR = '[data-verb], [data-measure], [data-equipment-mode], [data-open-laptop]';
const FRAME_PAD = 12;
const TAG_H = 132;

export class PartCloseupModal extends DraggableModal {
  private readonly immersive_ = new ImmersiveView();
  private lights_: FaceplateLights | null = null;
  /** Controls the player just used, shown pressed or thrown for a moment; keyed by part and action, each with its own timer */
  private readonly thrown_ = new Map<string, ReturnType<typeof setTimeout>>();
  private static readonly MODAL_ID = 'part-closeup-modal';
  private static instance_: PartCloseupModal | null = null;

  private def_: CloseupDef | null = null;
  private selected_: string | null = null;
  /** The exact region, probe or cable the player selected; only this one keeps its outline */
  private selectedKey_: string | null = null;
  /** Friendly name of the selection (never an internal id) */
  private selectedLabel_ = '';
  private showPoints_ = false;
  private opener_: Element | null = null;
  private lastOverlay_ = '';
  private stopStatus_: (() => void) | null = null;
  /** This close-up's place in the shared 3D view, while it is drawn in 3D */
  private client3d_: StageClient | null = null;
  /** Close-up, selection and picture shape the camera was last sent to */
  private framed_ = '';
  /** Which service's lenses belong to which LED anchor */
  private ledOwners_: Record<string, string> = {};
  private lastRenderMs_ = 0;
  private subscribed_ = false;
  private readonly boundUpdate_: () => void;
  private readonly boundResize_: () => void;
  private readonly boundKeydown_: (event: KeyboardEvent) => void;

  private constructor() {
    super(PartCloseupModal.MODAL_ID, { title: 'Close-up' });
    this.boundUpdate_ = this.onUpdate_.bind(this);
    this.boundResize_ = this.render_.bind(this);
    this.boundKeydown_ = this.onKeydown_.bind(this);
  }

  static getInstance(): PartCloseupModal {
    PartCloseupModal.instance_ ??= new PartCloseupModal();

    return PartCloseupModal.instance_;
  }

  static destroy(): void {
    PartCloseupModal.instance_?.close();
    PartCloseupModal.instance_?.clearThrown_();
    PartCloseupModal.instance_?.lights_?.dispose();
    PartCloseupModal.instance_?.unsubscribe_();
    document.getElementById(`${PartCloseupModal.MODAL_ID}-container`)?.remove();
    PartCloseupModal.instance_ = null;
  }

  /** The id of the close-up on screen, or null when closed */
  currentId(): CloseupId | null {
    return this.isOpen() ? (this.def_?.id ?? null) : null;
  }

  selectTarget(partId: string): void {
    // From the definition: the 3D view draws no point for a part the camera has not reached yet
    const def = this.def_;
    if (!def) return;
    const part = [...def.regions, ...def.cables.map((c) => ({ ...c, id: c.target })), ...def.probes].find((p) => p.target === partId);
    if (!part) return;
    this.selected_ = part.target;
    this.selectedKey_ = part.id;
    this.selectedLabel_ = part.label;
    this.render_();
  }

  isOpen(): boolean {
    return this.boxEl !== null && this.boxEl.style.display !== 'none';
  }

  showCloseup(id: CloseupId): void {
    const plant = PhysicalPlantService.plantOrNull();
    const def = closeupFor(id, plant?.getSiteMode() ?? 'camp', (target) => plant?.getTargetTraits(target) != null);
    // Opening starts from the whole device; an earlier selection would leave its neighbors out of frame
    if (this.def_?.id !== id || !this.isOpen()) {
      this.selected_ = null;
      this.selectedKey_ = null;
      this.selectedLabel_ = '';
      this.lastOverlay_ = '';
      // A close-up whose only region opens the app (the laptop) starts with it selected, so "Use laptop" is on the plate from the first look
      const only = def.regions.length === 1 && def.probes.length === 0 && def.cables.length === 0 ? def.regions[0] : null;
      if (only?.opensApp) {
        this.selected_ = only.target;
        this.selectedKey_ = only.id;
        this.selectedLabel_ = only.label;
      }
    }
    if (!this.isOpen()) {
      const active = document.activeElement;
      this.opener_ = active && active !== document.body ? active : null;
    }
    this.def_ = def;
    this.open(() => {
      const title = document.querySelector(`#${PartCloseupModal.MODAL_ID} .draggable-box__title h3`);
      if (title) {
        title.textContent = def.title;
      }
      this.stopStatus_ ??= Site3dStage.getInstance().onStatus(() => this.render_());
      this.render_();
      this.bindOnce_();
      if (this.boxEl) this.immersive_.open(this.boxEl, def.title, 'equipment', () => this.close());
      this.buildLights_();
      PhysicalPlantService.plantOrNull()?.setViewParts(this.def_?.regions.map((region) => region.target) ?? null);
    });
    document.removeEventListener('keydown', this.boundKeydown_, true);
    document.addEventListener('keydown', this.boundKeydown_, true);
    this.subscribe_();
  }

  override close(cb?: () => void): void {
    PartMenu.close(false);
    hideResultNote();
    this.clearThrown_();
    this.immersive_.close();
    this.stopStatus_?.();
    this.stopStatus_ = null;
    this.leave3d_();
    const id = this.def_?.id;
    this.unsubscribe_();
    PhysicalPlantService.plantOrNull()?.setViewParts(null);
    document.removeEventListener('keydown', this.boundKeydown_, true);
    super.close(cb);
    this.returnFocus_(id);
  }

  /** Focus goes back to the hotspot that opened the close-up */
  private returnFocus_(id: CloseupId | undefined): void {
    let target: Element | null = this.opener_?.isConnected ? this.opener_ : null;
    if (!target && id) {
      target = document.querySelector(`[data-hotspot][data-closeup="${id}"]`);
    }
    this.opener_ = null;
    (target as HTMLElement | SVGElement | null)?.focus?.();
  }

  /** Fixed profile-style modal: not draggable, a labelled dialog with an accessible close button */
  protected override onOpen(): void {
    super.onOpen();
    this.draggie?.disable();
    const close = this.boxEl?.querySelector<HTMLElement>(`#${PartCloseupModal.MODAL_ID}-close`);
    if (close) {
      close.setAttribute('role', 'button');
      close.setAttribute('aria-label', 'Close close-up');
      close.innerHTML =
        '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>';
      close.tabIndex = 0;
      close.onkeydown = (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          this.close();
        }
      };
    }
    const dialog = this.boxEl?.querySelector(`#${PartCloseupModal.MODAL_ID}`);
    dialog?.setAttribute('role', 'dialog');
    dialog?.setAttribute('aria-modal', 'true');
    dialog?.setAttribute('aria-label', 'Part close-up');
  }

  private onKeydown_(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.isOpen()) {
      event.stopPropagation();
      event.preventDefault();
      this.close();
    }
  }

  private subscribe_(): void {
    if (!this.subscribed_) {
      EventBus.getInstance().on(Events.UPDATE, this.boundUpdate_);
      window.addEventListener('resize', this.boundResize_);
      this.subscribed_ = true;
    }
  }

  private unsubscribe_(): void {
    if (this.subscribed_) {
      EventBus.getInstance().off(Events.UPDATE, this.boundUpdate_);
      window.removeEventListener('resize', this.boundResize_);
      this.subscribed_ = false;
    }
  }

  private onUpdate_(): void {
    if (Date.now() - this.lastRenderMs_ < 1000) {
      return;
    }
    this.render_();
  }

  /** The status lights this close-up's faceplate carries: services whose path runs through one of its parts */
  private buildLights_(): void {
    this.lights_?.dispose();
    this.lights_ = null;
    const host = this.root_()?.querySelector<HTMLElement>('#pcu-indicators');
    if (!host) return;
    const artHost = this.root_()?.querySelector<HTMLElement>('#pcu-lenses') ?? null;
    const model = PhysicalPlantService.servicesOrNull();
    const targets = new Set(this.def_?.regions.map((region) => region.target));
    const ids: string[] = [];
    const anchors: Record<string, LedAnchor | undefined> = {};
    const owners: Record<string, string | undefined> = {};
    this.ledOwners_ = {};
    for (const id of model?.getServiceIds() ?? []) {
      const path = model!.getPath(id);
      if (!path || ![path.terminalPartId, ...path.localPartIds.filter((part) => !part.includes('laptop'))].some((part) => targets.has(part))) continue;
      ids.push(id);
      const led = this.def_?.leds?.find((anchor) => [path.terminalPartId, ...path.localPartIds].includes(anchor.target));
      if (led) {
        anchors[id] = { x: led.x, y: led.y };
        this.ledOwners_[id] = led.target;
      }
      owners[id] = led?.target ?? (targets.has(path.terminalPartId) ? path.terminalPartId : path.localPartIds.find((part) => targets.has(part)));
    }
    this.lights_ = new FaceplateLights(
      host,
      artHost,
      () => PhysicalPlantService.servicesOrNull(),
      () => PhysicalPlantService.plantOrNull()?.getTimeSeconds() ?? 0,
      (seconds) => PhysicalPlantService.plantOrNull()?.spendTime(seconds),
      // Reading a lens is looking at the part that owns it, not every part in the picture
      (serviceId) => {
        const owner = owners[serviceId];
        if (owner) PhysicalPlantService.plantOrNull()?.noteLookedAt(owner);
      }
    );
    this.lights_.setServices(ids, anchors);
    this.renderPicture_();
  }

  protected getModalContentHtml(): string {
    return `
      <div class="pp-closeup">
        <div class="pp-closeup-body">
          <div class="pp-stage-col">
            <div class="pp-stage-box" id="pcu-stagebox">
              <div class="pp-stage" id="pcu-stage"><div class="pp-overlay" id="pcu-overlay"></div><div class="pp-evidence" id="pcu-evidence"></div><div class="pp-lenses" id="pcu-lenses"></div></div>
              <div class="pp-callout" id="pcu-callout" role="presentation" hidden></div>
            </div>
            <div class="pp-svc-tag" id="pcu-tag" role="group" aria-label="Service tag">
              <div class="pp-svc-tag-latest">
                <div class="pp-section-title">Latest result</div>
                <div class="pp-latest" id="pcu-latest" aria-live="polite"></div>
              </div>
              <div class="pp-history-wrap">
                <div class="pp-section-title">History</div>
                <div class="pp-log" id="pcu-log"></div>
              </div>
            </div>
          </div>
          <div class="pp-side">
            <div class="fp-panel" id="pcu-faceplate">
              <span class="fp-screw fp-screw-tl" aria-hidden="true"></span><span class="fp-screw fp-screw-tr" aria-hidden="true"></span><span class="fp-screw fp-screw-bl" aria-hidden="true"></span><span class="fp-screw fp-screw-br" aria-hidden="true"></span>
              <h2 class="pp-item-title" id="pcu-title"></h2>
              <div class="fp-window">
                <div class="pp-target" id="pcu-target">Nothing selected</div>
                <div class="pp-tags" id="pcu-tags"></div>
              </div>
              <div id="pcu-indicators"></div>
              <div class="fp-controls" role="group" aria-label="Controls">
                <div class="pp-verbs" id="pcu-verbs"></div>
              </div>
              <div class="pp-foot" role="group" aria-label="Viewing aids">
                <button type="button" id="pcu-points" class="fp-toggle" role="switch" aria-checked="false"><span class="fp-toggle-sw" aria-hidden="true"></span><span class="fp-toggle-label">Show points</span></button>
                <button type="button" id="pcu-xray" class="fp-toggle" role="switch" aria-checked="false"><span class="fp-toggle-sw" aria-hidden="true"></span><span class="fp-toggle-label">Trainer: hidden state</span></button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
  }

  private bound_ = false;

  private bindOnce_(): void {
    const root = this.root_();
    if (!root || this.bound_) {
      return;
    }
    this.bound_ = true;
    dragToLook(root.querySelector<HTMLElement>('#pcu-stage')!, Site3dStage.getInstance(), () => this.client3d_ !== null);
    root.addEventListener('click', (ev) => this.onClick_(ev));
    bindParts(root, {
      selector: '#pcu-overlay [data-target]',
      point: (part, by) => this.pointAt_(part as SVGElement | null, by),
      choose: (part) => this.select_(part as SVGElement),
      menuSelector: '[data-sel][data-target], .fp-lens-row [data-fp-led]',
      menu: (target) => this.menuFor_(PartCloseupModal.underLens_(target)),
    });
    root.querySelector<HTMLElement>('#pcu-xray')?.addEventListener('click', () => {
      plantUiState.xray = !plantUiState.xray;
      this.render_();
    });
    root.querySelector<HTMLElement>('#pcu-points')?.addEventListener('click', () => {
      this.showPoints_ = !this.showPoints_;
      this.render_();
    });
  }

  private root_(): HTMLElement | null {
    return document.querySelector<HTMLElement>(`#${PartCloseupModal.MODAL_ID} .pp-closeup`);
  }

  private onClick_(ev: Event): void {
    const el = ev.target as HTMLElement;
    if (el.closest('[data-open-laptop]')) {
      this.openLaptop_();
      return;
    }
    const plant = PhysicalPlantService.plantOrNull();
    if (!plant) {
      return;
    }
    const ground = el.closest<HTMLElement>('[data-bond]')?.dataset.bond;
    if (ground && plant.getConfig().siteInspection && this.selected_) {
      if (ground === 'fasten' && this.selected_ === 'ground-generator') plant.fastenGround();
      else if (Object.hasOwn(BONDS, this.selected_)) {
        const bond = BONDS[this.selected_ as keyof typeof BONDS];
        this.selected_ = this.selectedKey_ = 'ground-' + bond.point;
        this.selectedLabel_ = bond.label;
      }
      this.render_();
      return;
    }
    const air = el.closest<HTMLElement>('[data-dish-air]');
    if (air && this.selected_ === 'skylink-dish') {
      const heat = plant.dishHeatState();
      if (air.dataset.dishAir === 'clear') plant.clearDishAir();
      else if (heat?.clearedAtS !== undefined && heat.hot) plant.spendTime(Math.max(0, heat.clearedAtS + 120 - plant.getTimeSeconds()));
      this.render_();
      return;
    }
    const lens = el.closest<HTMLElement>('[data-fp-led]');
    if (lens) {
      // FaceplateLights has already taken the look and patched the lens; the reading is on the plate
      return;
    }
    const mode = el.closest<HTMLElement>('[data-equipment-mode]');
    if (mode && this.selected_) {
      this.run_(plant, { kind: 'mode', mode: mode.dataset.equipmentMode! }, this.selected_);
      return;
    }
    const measureBtn = el.closest<HTMLElement>('[data-measure]');
    if (measureBtn && this.selected_) {
      this.markThrown_(measureBtn);
      this.run_(plant, { kind: 'measure', tool: measureBtn.dataset.measure as MeterTool }, this.selected_);

      return;
    }
    const verbBtn = el.closest<HTMLElement>('[data-verb]');
    if (verbBtn && this.selected_) {
      this.markThrown_(verbBtn);
      this.run_(plant, { kind: 'verb', verb: verbBtn.dataset.verb as UiVerb }, this.selected_);
    }
  }

  /** The status lights lie over their device, so their menu is the menu of the part below them */
  private static underLens_(target: Element): Element {
    if (!target.matches('[data-fp-led]')) return target;
    const box = target.getBoundingClientRect();
    const below = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2);

    return below.map((el) => el.closest('[data-sel][data-target]')).find((el) => el !== null) ?? target;
  }

  /** Right click on a region, probe or cable: that target's actions, as the plate would offer them */
  private menuFor_(anchor: Element): MenuRequest<MenuCommand> | null {
    const plant = PhysicalPlantService.plantOrNull();
    const def = this.def_;
    const { target, sel, label } = (anchor as SVGElement).dataset;
    if (!plant || !def || !target) return null;
    const region = def.regions.find((r) => r.id === sel);
    const name = (label ?? '').split(': internet')[0] || plant.getLabel(target);
    const context = { plant, def, target, title: name, regionId: region?.id, where: 'closeup' as const };

    return { anchor, model: buildPartMenu(context), run: (command, at) => this.runCommand_(plant, command, sel ?? target, at) };
  }

  private runCommand_(plant: PhysicalPlantManager, command: MenuCommand, sel: string, at: { x: number; y: number }): void {
    if (command.type === 'laptop') {
      this.openLaptop_();
    } else if (command.type === 'go') {
      this.close();
      TentControl.active()?.requestToggle();
    } else if (command.type === 'action') {
      const { action, target, label } = command;
      const line = runPlantAction(plant, action, { target, label, scope: this.ownTargets_() });
      if (line) this.render_();
      // The plate may have rebuilt the shape the menu was opened on
      this.root_()
        ?.querySelector<SVGElement>(`[data-sel="${CSS.escape(sel)}"]`)
        ?.focus({ preventScroll: true });
      if (line) showConnectorView(plant, line, at);
    }
  }

  private openLaptop_(): void {
    this.close();
    EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: 'field-service', desktop: true });
  }

  /** Selecting is free: it never touches the clock */
  private select_(hit: SVGElement): void {
    const target = hit.dataset.target as string;
    const bond = bondFor(target);
    if (bond) PhysicalPlantService.plantOrNull()?.inspectGround(bond.point);
    this.selected_ = target;
    this.selectedKey_ = hit.dataset.sel ?? target;
    this.selectedLabel_ = (hit.dataset.label ?? '').split(': internet')[0];
    this.render_();
  }

  private allows_(what: string): boolean {
    const aff = this.def_?.regions.find((r) => r.id === this.selectedKey_)?.affordances;

    return !aff || (aff as string[]).includes(affordanceOf(what));
  }

  private meterTools_(plant: PhysicalPlantManager, target: string): MeterTool[] {
    return METER_TOOLS.filter((tool) => toolAppliesTo(plant, tool, target) && this.allows_(tool));
  }

  private run_(plant: PhysicalPlantManager, action: PlantAction, target: string): void {
    const label = action.kind === 'mode' ? plant.getLabel(target) : this.targetName_(plant, target);
    const line = runPlantAction(plant, action, { target, label, scope: this.ownTargets_() });
    if (!line) return;
    this.render_();
    const part = this.root_()
      ?.querySelector(`#pcu-overlay [data-sel="${CSS.escape(this.selectedKey_ ?? target)}"]`)
      ?.getBoundingClientRect();
    if (part) showConnectorView(plant, line, { x: part.left + part.width / 2, y: part.top + part.height / 2 });
  }

  private targetName_(plant: PhysicalPlantManager, target: string): string {
    return this.selectedLabel_ || plant.getLabel(target);
  }

  // ------------------------------------------------------------------ render

  private render_(): void {
    this.lights_?.sync();
    const root = this.root_();
    const plant = PhysicalPlantService.plantOrNull();
    const def = this.def_;
    if (!root || !plant || !def) {
      return;
    }
    this.lastRenderMs_ = Date.now();
    this.sizeFrame_(def);
    this.enter3d_(root, plant, def);
    const mode = modeOf(plant.getSiteMode() === 'forward' ? 'forward' : 'inside');
    syncSite3dStatus(root.querySelector<HTMLElement>('#pcu-stage')!, mode, () => siteStateOf(plant));
    this.renderPicture_();
    root.querySelector('#pcu-title')!.textContent = def.title;
    this.renderSide_(root, plant);
    root.querySelector('#pcu-xray')?.setAttribute('aria-checked', String(plantUiState.xray));
    root.querySelector('#pcu-points')?.setAttribute('aria-checked', String(this.showPoints_));
    this.fitPlate_(root);
  }

  /** Whether the site this close-up belongs to is drawn in 3D */
  private is3d_(plant: PhysicalPlantManager): boolean {
    return Site3dStage.getInstance().isReady(modeOf(plant.getSiteMode() === 'forward' ? 'forward' : 'inside'));
  }

  /** Step up to the thing (or to the selected point on it) in the 3D scene */
  private enter3d_(root: HTMLElement, plant: PhysicalPlantManager, def: CloseupDef): void {
    if (!this.is3d_(plant)) {
      this.leave3d_();

      return;
    }
    const shared = Site3dStage.getInstance();
    const state = siteStateOf(plant);
    shared.setState(state);
    if (!this.client3d_) {
      const stage = root.querySelector<HTMLElement>('#pcu-stage')!;
      const host = document.createElement('div') as unknown as HTMLElement;
      host.className = 'site3d-host';
      host.setAttribute('role', 'img');
      stage.prepend(host);
      root.classList.add('is-3d');
      this.lastOverlay_ = '';
      this.framed_ = '';
      this.client3d_ = { host, moved: () => this.renderPicture_() };
      shared.attach(this.client3d_);
      shared.highlight([]);
    }
    this.client3d_.host.setAttribute('aria-label', def.title);
    this.frame3d_(plant, def, state);
  }

  private frame3d_(plant: PhysicalPlantManager, def: CloseupDef, state: SiteState): void {
    const aspect = this.frameAspect_(def);
    const key = this.selectedKey_ ? targetKey(this.selectedKey_, this.selected_ ?? undefined) : null;
    const framed = `${def.id}|${key}|${aspect.toFixed(2)}`;
    if (framed === this.framed_) {
      return;
    }
    const resized = this.framed_.split('|').slice(0, 2).join('|') === `${def.id}|${key}`;
    this.framed_ = framed;
    const mode = modeOf(plant.getSiteMode() === 'forward' ? 'forward' : 'inside');
    const pose = closeupPose(mode, def.id, key, Site3dStage.getInstance().parts, state.harm, aspect);
    if (pose) Site3dStage.getInstance().goTo(pose, resized);
  }

  /** Put the thing down: the camera goes back to the site view behind this close-up */
  private leave3d_(): void {
    if (!this.client3d_) {
      return;
    }
    Site3dStage.getInstance().detach(this.client3d_);
    this.client3d_.host.remove();
    this.client3d_ = null;
    this.framed_ = '';
    this.lastOverlay_ = '';
    this.root_()?.classList.remove('is-3d', 'is-walking');
  }

  private view3d_(plant: PhysicalPlantManager, def: CloseupDef): OverlayView | null {
    const shared = Site3dStage.getInstance();
    const pose = this.client3d_ && this.is3d_(plant) ? shared.pose() : null;

    return pose ? { mode: modeOf(plant.getSiteMode() === 'forward' ? 'forward' : 'inside'), pose, aspect: this.frameAspect_(def), parts: shared.parts } : null;
  }

  /** What lies over the picture: points, rings and lenses. It follows the camera; without the 3D view there is nothing. */
  private renderPicture_(): void {
    const root = this.root_();
    const plant = PhysicalPlantService.plantOrNull();
    if (!root || !plant || !this.def_) {
      return;
    }
    const view = this.view3d_(plant, this.def_);
    const chosen = this.selectedKey_ ? targetKey(this.selectedKey_, this.selected_ ?? undefined) : null;
    const passing = PASSING.filter((id) => plant.getTargetTraits(id) !== null).map((id) => ({ target: id, label: plant.getLabel(id) }));
    const focus = chosen && bondFor(chosen) ? { target: chosen, label: this.selectedLabel_ } : undefined;
    const def = view ? placeCloseup(this.def_, view, chosen, passing, focus) : null;
    this.renderEvidence_(root, plant, def, view);
    if (def) {
      const at = (id: string): LedAnchor | undefined => def.leds?.find((l) => l.target === this.ledOwners_[id]);
      this.lights_?.moveAnchors(Object.fromEntries(Object.keys(this.ledOwners_).map((id) => [id, at(id)])));
      root.classList.toggle('is-walking', Site3dStage.getInstance().isWalking());
    }
    const overlay = root.querySelector<HTMLElement>('#pcu-overlay')!;
    const html = def ? this.overlaySvg_(plant, def) : '';
    if (view && this.lastOverlay_ && overlay.firstElementChild) {
      this.lastOverlay_ = html;
      morphInto(overlay.firstElementChild, html);
    } else if (html !== this.lastOverlay_) {
      const focused = (document.activeElement as HTMLElement | null)?.closest?.('#pcu-overlay [data-sel]') as HTMLElement | null;
      const focusedKey = focused?.dataset.sel;
      this.lastOverlay_ = html;
      overlay.innerHTML = html;
      if (focusedKey) {
        overlay.querySelector<HTMLElement | SVGElement>(`[data-sel="${focusedKey}"]`)?.focus();
      }
    }
  }

  /**
   * Every action stays in view: the plate is laid out compact, and when a short screen still cannot hold what the part
   * offers, the plate is scaled down (never below 70 percent) instead of cutting controls off.
   */
  private fitPlate_(root: HTMLElement): void {
    const side = root.querySelector<HTMLElement>('.pp-side');
    const plate = root.querySelector<HTMLElement>('#pcu-faceplate');
    if (!side || !plate) return;
    plate.style.removeProperty('zoom');
    if (root.closest('.field-immersive')) return;
    let zoom = 1;
    for (let pass = 0; pass < 3 && side.clientHeight > 0 && side.scrollHeight - side.clientHeight > 1 && zoom > 0.7; pass++) {
      zoom = Math.max(0.7, Math.floor(zoom * (side.clientHeight / side.scrollHeight) * 100) / 100);
      plate.style.setProperty('zoom', String(zoom));
    }
  }

  /** Callouts, only after the reveal; the fault itself is on the object */
  private renderEvidence_(root: HTMLElement, plant: PhysicalPlantManager, def: CloseupDef | null, view: OverlayView | null): void {
    const pct = (v: number): string => `${(v * 100).toFixed(3)}%`;
    const found = def && view ? evidenceCallouts(plant, def, plantUiState.xray, (active) => placeFault(active, view, siteStateOf(plant).harm)) : [];
    const callouts = found
      .map((c) => {
        const flip = c.x > 0.62 ? ' pp-evidence-left' : '';

        return `<div class="pp-evidence-item${flip}" data-evidence="${escapeHtml(c.key)}" style="left:${pct(c.x)};top:${pct(c.y)}"><span class="pp-evidence-ring"></span><span class="pp-evidence-label">${escapeHtml(c.text)}</span></div>`;
      })
      .join('');
    const host = root.querySelector<HTMLElement>('#pcu-evidence');
    if (host && host.innerHTML !== callouts) {
      host.innerHTML = callouts;
    }
  }

  private room_(): [number, number] {
    const viewport = displayViewport();

    return [viewport.width - PANEL_W - FRAME_PAD * 3, viewport.height - FRAME_PAD * 3 - TAG_H];
  }

  /** The 3D view takes the whole room; the status that stands in for it keeps a fixed shape */
  private frameAspect_(def: CloseupDef): number {
    const plant = PhysicalPlantService.plantOrNull();
    const [w, h] = this.room_();

    return plant && this.is3d_(plant) && w > 0 && h > 0 ? w / h : def.aspect;
  }

  /** The picture fills what the plate and the service tag leave; only the close-up changes it */
  private sizeFrame_(def: CloseupDef): void {
    const modal = document.getElementById(PartCloseupModal.MODAL_ID);
    if (!modal) {
      return;
    }
    const [availW, availH] = this.room_();
    const aspect = this.frameAspect_(def);
    const imgW = Math.floor(Math.min(availW, availH * aspect));
    const imgH = Math.floor(imgW / aspect);
    modal.style.setProperty('--pcu-img-w', `${imgW}px`);
    modal.style.setProperty('--pcu-img-h', `${imgH}px`);
  }

  /** True when a hover tooltip would only say the device name the plate already engraves (the "internet up" suffix does not make it new) */
  private repeatsPlate_(hit: SVGElement): boolean {
    const title = (this.def_?.title ?? '').toLowerCase();
    const base = (hit.dataset.label ?? '').split(': internet')[0].toLowerCase();
    if (base === title) {
      return true;
    }

    return hit.dataset.sel === this.selectedKey_ && base !== '' && (title.includes(base) || base.includes(title));
  }

  /** What a mouse click leaves focused does not stay lit, what the keyboard is on does */
  private pointAt_(part: SVGElement | null, by: 'pointer' | 'focus' | null): void {
    const hit = by === 'pointer' || part?.matches(':focus-visible') ? part : null;
    if (this.client3d_) Site3dStage.getInstance().highlight(hit ? partsWithCords(targetKey(hit.dataset.sel ?? '', hit.dataset.target)) : []);
    if (hit) this.showCallout_(hit);
    else this.hideCallout_();
  }

  private showCallout_(hit: SVGElement): void {
    const root = this.root_();
    const box = root?.querySelector<HTMLElement>('#pcu-stagebox');
    const callout = root?.querySelector<HTMLElement>('#pcu-callout');
    // The plate engraves the device name once; the tooltip only names parts of it
    if (!box || !callout || this.repeatsPlate_(hit)) {
      this.hideCallout_();

      return;
    }
    callout.textContent = hit.dataset.label ?? '';
    callout.hidden = false;
    const b = box.getBoundingClientRect();
    const r = hit.getBoundingClientRect();
    const w = callout.offsetWidth;
    const left = Math.max(4, Math.min(b.width - w - 4, r.left - b.left + r.width / 2 - w / 2));
    const above = r.top - b.top - callout.offsetHeight - 8;
    callout.style.left = `${left}px`;
    callout.style.top = `${above >= 4 ? above : r.bottom - b.top + 8}px`;
  }

  private hideCallout_(): void {
    const callout = this.root_()?.querySelector<HTMLElement>('#pcu-callout');
    if (callout) {
      callout.hidden = true;
    }
  }

  private renderSide_(root: HTMLElement, plant: PhysicalPlantManager): void {
    const target = this.selected_;
    const name = target ? this.targetName_(plant, target) : 'Select a part, connector or cable in the picture.';
    const targetEl = root.querySelector<HTMLElement>('#pcu-target')!;
    targetEl.textContent = name;
    // The nameplate already engraves the device; the window only names a selection that is something else
    targetEl.hidden = Boolean(target) && name === this.def_?.title;
    this.setHtmlIfChanged_(root.querySelector('#pcu-tags')!, target ? this.tagsHtml_(plant, target) : '');
    this.setHtmlIfChanged_(root.querySelector('#pcu-verbs')!, target ? this.actionsHtml_(plant, target) : '<span class="pp-hint">Selecting is free. Actions take time.</span>');
    this.renderLog_(root);
  }

  /**
   * The 1 s refresh must not rebuild the action buttons when nothing changed: a click whose mousedown and mouseup straddle
   * a rebuild lands on a detached button and does nothing (c6-s15-F2, the "Inspect does nothing" reports). The markup is
   * compared with the source signature stored on the element, never with the live innerHTML (the browser re-serialises
   * attributes and entities, so that comparison never matches). A real rebuild puts keyboard focus back on the same control.
   */
  private setHtmlIfChanged_(el: Element, markup: string): void {
    const host = el as HTMLElement;
    if (host.dataset.sig === markup) {
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const focusKey = active && host.contains(active) ? PartCloseupModal.controlKey_(active) : null;
    host.dataset.sig = markup;
    host.innerHTML = markup;
    if (focusKey) {
      [...host.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)].find((c) => PartCloseupModal.controlKey_(c) === focusKey && !c.hasAttribute('disabled'))?.focus();
    }
  }

  /** Stable identity of a faceplate control (its data id), used to restore focus after a rebuild */
  private static controlKey_(el: HTMLElement): string | null {
    const c = el.closest<HTMLElement>(CONTROL_SELECTOR);
    if (!c) return null;
    const d = c.dataset;
    if (d.verb) return `verb:${d.verb}`;
    if (d.measure) return `measure:${d.measure}`;
    if (d.equipmentMode) return `mode:${d.equipmentMode}`;

    return 'laptop';
  }

  private actionsHtml_(plant: PhysicalPlantManager, target: string): string {
    const bond = bondFor(target);
    if (bond) {
      const reading = plant.groundReading(bond.point);
      if (reading === 'Unchecked') return '<span class="pp-hint">Select the brass clamp on the rod to check the bond.</span>';
      if (reading === 'Secure') return '<span class="pp-hint">Secure. The clamp sits square and the wire is held firmly.</span>';
      const fix =
        plant.isGeneratorRunning() || plant.isStarting('generator')
          ? '<span class="pp-hint">Stop the generator before fastening.</span>'
          : fpPush({ attrs: 'data-bond="fasten"', label: 'Fasten ground clamp', tone: 'port', wide: true, cls: 'pp-act' });
      return '<span class="pp-hint">Loose. The clamp has slipped down the rod.</span>' + fix;
    }
    const verbs = verbsFor(plant, target)
      .filter((verb) => this.allows_(verb))
      .sort((a, b) => VERB_ORDER.indexOf(a) - VERB_ORDER.indexOf(b));
    const observe: string[] = [];
    if (plant.getConfig().siteInspection && Object.hasOwn(BONDS, target))
      observe.push(fpPush({ attrs: 'data-bond="look"', label: 'Look at ground clamp', tone: 'port', wide: true, cls: 'pp-act' }));
    const modes = plant.getModeOptions(target);
    if (modes.length) {
      const current = plant.getPartMode(target);
      observe.push(
        fpSelector(
          `${plant.getLabel(target)} mode`,
          modes.map((mode) => ({ id: mode.id, label: mode.label, on: current === mode.id })),
          'data-equipment-mode'
        )
      );
    }
    if (this.def_?.regions.some((region) => region.target === target && region.opensApp)) {
      observe.push(fpPush({ attrs: 'data-open-laptop', label: 'Use laptop', tone: 'port', wide: true, cls: 'pp-act' }));
    }
    const fix: string[] = [];
    const heat = target === 'skylink-dish' ? plant.dishHeatState() : null;
    if (heat) {
      if (!heat.read) observe.push('<span class="pp-hint">Packing material covers the vents. Record the temperature on SkyLink Home first.</span>');
      else if (heat.clearedAtS === undefined) fix.push(fpPush({ attrs: 'data-dish-air="clear"', label: 'Clear packing from vents', tone: 'port', wide: true, cls: 'pp-act' }));
      else if (heat.hot) observe.push(fpPush({ attrs: 'data-dish-air="wait"', label: 'Skip to cooling check', tone: 'meter', wide: true, cls: 'pp-act' }));
      else observe.push('<span class="pp-hint">Vents clear. Temperature below the limit.</span>');
    }
    const disrupt: string[] = [];
    const work = (seconds: number, detail = '') => {
      const energy = batteryText(plant, seconds, true);
      return `<span class="pcu-time">${formatCost(seconds)}</span><span class="pcu-energy">${energy ?? '—'}</span>${detail ? `<span class="pcu-impact">${detail}</span>` : ''}`;
    };
    const meters = this.meterTools_(plant, target).map((tool) =>
      fpPush({
        attrs: `data-measure="${tool}"`,
        label: METER_LABELS[tool].action,
        costHtml: work(VERB_COSTS_S[tool]),
        icon: tool,
        tone: 'meter',
        wide: true,
        cls: 'pp-act',
      })
    );
    for (const verb of verbs) {
      const cost = actionCost(plant, { kind: 'verb', verb }, target);
      const costHtml = work(cost);
      if (DISRUPTIVE_ACTIONS.has(verb)) {
        const spare = verb === 'swap' ? sparesText_(plant.getSwapSpares(target)) : '';
        const none = verb === 'swap' && plant.getSwapSpares(target) <= 0;
        disrupt.push(
          fpPush({
            attrs: `data-verb="${verb}"`,
            label: VERB_LABELS[verb],
            icon: verb,
            costHtml: work(cost, (verb === 'unplug' ? 'Offline until reconnected' : outageText(plant, target, cost)) + spare),
            tone: 'hazard',
            wide: Boolean(spare),
            disabled: none,
            cls: 'pp-act pp-act-disruptive',
          })
        );
      } else {
        const observing = verb === 'inspect' || verb === 'wiggle' || verb === 'feel';
        const tone: FaceTone = observing ? 'observe' : 'fix';
        (observing ? observe : fix).push(fpPush({ attrs: `data-verb="${verb}"`, label: VERB_LABELS[verb], icon: verb, costHtml, tone, cls: 'pp-act' }));
      }
    }
    const groups: string[] = [];
    const group = (name: string, items: string[], warning = ''): void => {
      if (!items.length) return;
      const units = groups.length ? '' : '<span class="pcu-units"><span>Work</span><span>Battery</span></span>';
      groups.push(
        `<div class="fp-group${warning ? ' pcu-risk' : ''}"><div class="pcu-section">${fpPlate(name)}${units}</div>${warning}<div class="fp-group-row">${items.join('')}</div></div>`
      );
    };
    group('Checks', [...observe, ...meters]);
    group('Service', fix);
    if (disrupt.length) {
      const affected = plant.interruption(target, 0).parts;
      const equipment = affected.filter((id) => plant.getConfig().parts.find((part) => part.id === id)?.kind !== 'strip').map((id) => plant.getLabel(id));
      const name = target === 'generator:out' ? 'Interrupts generator supply' : 'Interrupts service';
      const impact = target === 'generator:out' ? 'Power station input, SkyLink and connected loads' : equipment.join(', ') || plant.getLabel(target);
      group(name, disrupt, `<p class="pcu-affected">${escapeHtml(impact)}</p>`);
    }

    return groups.length === 0 ? '<span class="pp-hint">Nothing to do here.</span>' : groups.join('');
  }

  /**
   * Show a control pressed or thrown for a moment, then settle it back. The class goes on the live button (never into the
   * markup, so it costs no rebuild); the timer is keyed by part and action so selecting another part cannot inherit it.
   */
  private markThrown_(button: HTMLElement): void {
    const key = `${this.selected_ ?? ''}|${PartCloseupModal.controlKey_(button) ?? ''}`;
    clearTimeout(this.thrown_.get(key));
    button.classList.add('fp-thrown');
    this.thrown_.set(
      key,
      setTimeout(() => {
        this.thrown_.delete(key);
        this.root_()
          ?.querySelectorAll<HTMLElement>('#pcu-verbs .fp-thrown')
          .forEach((el) => {
            if (`${this.selected_}|${PartCloseupModal.controlKey_(el)}` === key) el.classList.remove('fp-thrown');
          });
      }, THROW_MS)
    );
  }

  private clearThrown_(): void {
    for (const timer of this.thrown_.values()) clearTimeout(timer);
    this.thrown_.clear();
    this.root_()
      ?.querySelectorAll('#pcu-verbs .fp-thrown')
      .forEach((el) => el.classList.remove('fp-thrown'));
  }

  /** Plant ids this close-up shows: its regions, probes and cables */
  private ownTargets_(): Set<string> {
    const def = this.def_;
    return new Set(
      def ? [...def.regions.map((r) => r.target), ...def.probes.map((p) => p.target), ...def.cables.map((c) => c.target), ...(this.selected_ ? [this.selected_] : [])] : []
    );
  }

  /** The shared history, narrowed to what this close-up shows */
  private viewLog_(): LogLine[] {
    const own = this.ownTargets_();
    const plant = PhysicalPlantService.plantOrNull();

    return plant ? actionHistory(plant).filter((l) => own.has(l.targetId)) : [];
  }

  private renderLog_(root: HTMLElement): void {
    const view = this.viewLog_();
    const latest = view.at(-1);
    root.querySelector('#pcu-latest')!.innerHTML = latest
      ? `<div class="pp-latest-meta">${latest.t} &middot; ${escapeHtml(latest.verb)} &middot; ${escapeHtml(latest.target)} &middot; ${escapeHtml(latest.cost)}${latest.count > 1 ? ` <b>&times;${latest.count}</b>` : ''}</div><div class="pp-latest-text">${escapeHtml(latest.observation)}</div>`
      : '<span class="pp-hint">No actions yet.</span>';
    root.querySelector('#pcu-log')!.innerHTML = view
      .slice(0, -1)
      .reverse()
      .map(
        (l) =>
          `<div class="pp-log-row"><div class="pp-log-meta">${l.t} &middot; ${escapeHtml(l.verb)} &middot; ${escapeHtml(l.target)} &middot; ${escapeHtml(l.cost)}${l.count > 1 ? ` &middot; &times;${l.count}` : ''}</div><div>${escapeHtml(l.observation)}</div></div>`
      )
      .join('');
  }

  /** State tags: neutral for normal state, warn only for problems the player can see */
  private tagsHtml_(plant: PhysicalPlantManager, target: string): string {
    if (targetType(plant, target) !== 'part') {
      return '';
    }
    const tags: string[] = [];
    const state = plant.getPartState(target);
    const faults = plant.getFaults().filter((f) => f.target === target);
    const seen = (fact: string): boolean => plantUiState.xray || plant.isFactRevealed(target, fact);
    if (seen('snow') && faults.some((f) => f.kind === 'snow')) tags.push('<span class="pp-tag pp-tag-warn">Snow on dish</span>');
    if (seen('net') && faults.some((f) => f.kind === 'net')) tags.push('<span class="pp-tag pp-tag-warn">Net over dish</span>');
    if (state?.kind === 'generator') {
      tags.push(`<span class="pp-tag">${state.powered ? 'Running' : 'Stopped'}</span>`, fuelGauge_(state.fuelL ?? 0, state.tankL ?? 7));
    } else if (state?.powered && state.lit) {
      tags.push('<span class="pp-tag">Lit</span>');
    }
    if (state && !state.powered) {
      tags.push(`<span class="pp-tag pp-tag-warn">${state.rebooting ? 'Rebooting' : 'No power'}</span>`);
    }

    return tags.join('');
  }

  private overlaySvg_(plant: PhysicalPlantManager, def: CloseupDef): string {
    const h = viewHeight(def.aspect);
    const parts: string[] = [svgOpen(def.aspect, this.showPoints_ ? 'pp-show-points' : '')];
    const attrs = (target: string, sel: string, label: string): string =>
      `data-target="${target}" data-sel="${sel}" data-label="${escapeHtml(label)}" tabindex="0" role="button" aria-label="${escapeHtml(label)}"`;

    for (const cable of def.cables) {
      const points = cable.points.map(([x, y]) => `${(x * VIEW_W).toFixed(1)},${(y * h).toFixed(1)}`).join(' ');
      const sel = this.selectedKey_ === cable.target ? ' pp-selected' : '';
      const [mx, my] = pointAlong(cable.points, 0.5);
      parts.push(
        `<g class="pp-point pp-cable${sel}" ${attrs(cable.target, cable.target, cable.label)}><polyline class="pp-cable-line" points="${points}" stroke-width="26"/><circle class="pp-marker" cx="${(mx * VIEW_W).toFixed(1)}" cy="${(my * h).toFixed(1)}" r="7"/></g>`
      );
    }

    for (const region of def.regions) {
      const sel = this.selectedKey_ === region.id ? ' pp-selected' : '';
      const [cx, cy] = shapeCentre(region.shape, def.aspect);
      const pip = targetType(plant, region.target) === 'part' ? partPip(plant, region.target) : 'ok';
      const app = region.opensApp ? ' data-opens-app="1"' : '';
      const label = region.opensApp ? `${region.label}: internet ${internetPaths(plant).up ? 'up' : 'down'}` : region.label;
      const marker = region.unmarked && !this.showPoints_ ? '' : `<circle class="pp-marker" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7"/>`;
      const problem =
        region.unmarked && region.id === region.target
          ? ''
          : pip === 'ok'
            ? ''
            : `<circle class="pp-pip-svg ${pip}" cx="${(cx + 12).toFixed(1)}" cy="${(cy - 12).toFixed(1)}" r="8"/>`;
      parts.push(
        `<g class="pp-point pp-region${sel}" ${attrs(region.target, region.id, label)}${app}>${shapeSvg(region.shape, def.aspect, 'pp-region-box', 'pp-region-box')}${marker}${problem}</g>`
      );
    }

    for (const probe of def.probes) {
      parts.push(this.probeSvg_(probe, h, attrs(probe.target, probe.id, probe.label)));
    }
    parts.push('</svg>');

    return parts.join('');
  }

  private probeSvg_(probe: CloseupDef['probes'][number], h: number, attrs: string): string {
    const cx = probe.x * VIEW_W;
    const cy = probe.y * h;
    const sel = this.selectedKey_ === probe.id ? ' pp-selected' : '';

    return `<g class="pp-point pp-probe${sel}" ${attrs}><circle class="pp-ring" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="22"/><circle class="pp-marker" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7"/></g>`;
  }
}

/** The generator's fuel read off a stencilled gauge on its plate (a bar over the tank size, the litres beside it) */
function fuelGauge_(litres: number, tankL: number): string {
  const pct = Math.max(0, Math.min(100, (litres / tankL) * 100));

  return `<span class="fp-gauge" role="meter" aria-label="Fuel" aria-valuemin="0" aria-valuemax="${tankL}" aria-valuenow="${litres.toFixed(1)}" aria-valuetext="${litres.toFixed(1)} litres"><span class="fp-gauge-legend">FUEL</span><span class="fp-gauge-bar"><span class="fp-gauge-fill" style="width:${pct.toFixed(0)}%"></span></span><span class="fp-gauge-val">${litres.toFixed(1)} L</span></span>`;
}

function sparesText_(left: number): string {
  return left <= 0 ? ' &middot; no spares left' : ` &middot; uses 1 of ${left} spare${left === 1 ? '' : 's'}`;
}

function outageText(plant: PhysicalPlantManager, target: string, seconds: number): string {
  const { minS, maxS } = plant.interruption(target, seconds);
  const duration = (s: number) => (s < 120 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ' ' + (s % 60) + ' s' : ''}`);
  return minS === maxS ? `Offline ${duration(maxS)}` : `Offline ${duration(minS)}–${duration(maxS)}`;
}
