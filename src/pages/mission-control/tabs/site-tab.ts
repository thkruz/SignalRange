import { showConnectorView } from '@app/campaigns/frontline/connector-view/connector-view';
import { isFrontlineAllowed, isTrainerVisible } from '@app/campaigns/frontline/frontline-gate';
import { closeupFor, FORWARD_SITE_ASPECT, FORWARD_SITE_IMAGE, forwardSceneLayers, SITE_ASPECT, SITE_IMAGES, visibleHotspots } from '@app/campaigns/frontline/site-hotspots';
import { sceneLayerImageFor, siteImageFor } from '@app/campaigns/frontline/site-layers';
import { FieldView } from '@app/campaigns/frontline/site3d/field-view';
import { type KitAction, kitSpots, spareName, verbOf, whereIsKit } from '@app/campaigns/frontline/site3d/kit-things';
import { modeOf, placeSpots, viewPose } from '@app/campaigns/frontline/site3d/overlay';
import { partsOf, type SceneView, targetKey } from '@app/campaigns/frontline/site3d/site3d-map';
import { Site3dStage } from '@app/campaigns/frontline/site3d/site3d-stage';
import { siteStateOf } from '@app/campaigns/frontline/site3d/site3d-state';
import { neededThing } from '@app/campaigns/frontline/step-places';
import { BaseElement } from '@app/components/base-element';
import { html } from '@app/engine/utils/development/formatter';
import { qs } from '@app/engine/utils/query-selector';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { FIELD_OPEN } from '@app/modal/field-talk';
import { ObjectivesManager } from '@app/objectives/objectives-manager';
import { ClipboardView, clipboardPages } from '@app/pages/mission-control/tabs/clipboard/clipboard-view';
import { FieldHandoverPanel } from '@app/pages/mission-control/tabs/field-handover-panel';
import { FIELD_KIT, type FieldKitId, type KitSheet, kitSheetsNav, type MissionItem, missionItemBridge, offeredSheets } from '@app/pages/mission-control/tabs/field-kit';
import { FieldNotebookPanel, type HypothesisScope, type NotebookTarget } from '@app/pages/mission-control/tabs/field-notebook-panel';
import { FieldPathDiagramPanel } from '@app/pages/mission-control/tabs/field-path-diagram-panel';
import { FieldPowerPanel, powerPanelRelevant } from '@app/pages/mission-control/tabs/field-power-panel';
import { FieldRecordsPanel } from '@app/pages/mission-control/tabs/field-records-panel';
import { FieldServicePanel } from '@app/pages/mission-control/tabs/field-service-panel';
import { FieldWorkloadPanel } from '@app/pages/mission-control/tabs/field-workload-panel';
import { formStepState, sampleStepState } from '@app/pages/mission-control/tabs/form-step-state';
import { buildNotebookTargets } from '@app/pages/mission-control/tabs/notebook-targets';
import { TentControl } from '@app/pages/mission-control/tent-control';
import { hypothesisFeedback, hypothesisRequirementRoutes } from '@app/physical/evidence-predicates';
import { PhysicalPlantService } from '@app/physical/physical-plant-service';
import type { SampleProvenance } from '@app/physical/service-types';
import { GLOW_FILTERS_SVG } from '@app/physical/ui/glow-filters';
import { PartCloseupModal } from '@app/physical/ui/part-closeup-modal';
import { buildSiteMenu, goItem, type MenuCommand } from '@app/physical/ui/part-menu-model';
import { runPlantAction } from '@app/physical/ui/plant-actions';
import { PlantTrainerBox } from '@app/physical/ui/plant-trainer-box';
import { entryDisplayText, escapeHtml, hotspotPip, internetPaths, skylinkPathLabel } from '@app/physical/ui/plant-ui-helpers';
import { hideResultNote, prepareResultNote, showResultNote } from '@app/physical/ui/result-note';
import type { SceneLayer, SiteHotspot, SiteView } from '@app/physical/ui/site-types';
import { ScenarioManager } from '@app/scenario-manager';
import { bindParts } from '@app/site3d/interaction/bind';
import { dragToLook } from '@app/site3d/interaction/drag';
import { type MenuRequest, PartMenu } from '@app/site3d/interaction/menu';
import { morphInto, shapeSvg, svgOpen, VIEW_W, viewHeight } from '@app/site3d/interaction/overlay-svg';
import type { StageClient } from '@app/site3d/interaction/stage';
import { getAssetUrl } from '@app/utils/asset-url';
import '@app/physical/ui/plant-ui.css';
import './site-workspace.css';

const SITE_WORKSPACES = [
  ['scene', 'Equipment'],
  ['power', 'Power'],
  ['service', 'Laptop'],
  ['workload', 'MissionRunner'],
  ['path', 'Service paths'],
  ['notebook', 'Notebook'],
  ['handover', 'Handover'],
  ['records', 'Records and notices'],
] as const;

/**
 * SiteTab - The Frontline site view (Phase 38.1 physical-layer sandbox)
 *
 * The painted site master with a hotspot per part. Hover shows the label,
 * the pip shows what the player can observe (powered, rebooting, dark), a
 * click opens the close-up. The header strip carries the spares count and
 * path status; location, trips and the spotted flag live in the global TentControl.
 */
/** Hover label tag metrics in scene units: the stencil face is about 14.5 units a character at 19 units with its tracking */
const LABEL_CHAR_W = 14.5;
const LABEL_PAD_X = 10;
const LABEL_GAP = 14;

/** The hover label as a tag hung beside the dot, flipped to the dot's left when it would run past the art's right edge */
export function siteLabelTagSvg(id: string, label: string, ax: number, ay: number): string {
  const width = Math.round(label.length * LABEL_CHAR_W + 2 * LABEL_PAD_X);
  const flip = ax + LABEL_GAP + width > VIEW_W;
  const x = flip ? ax - LABEL_GAP - width : ax + LABEL_GAP;
  const anchor = flip ? 'end' : 'start';
  const textX = flip ? x + width - LABEL_PAD_X : x + LABEL_PAD_X;

  return `<g class="pp-label-tag" data-for="${escapeHtml(id)}"><rect class="pp-label-bg" x="${x.toFixed(1)}" y="${(ay - 15).toFixed(1)}" width="${width}" height="30" rx="2"/><text class="pp-label" text-anchor="${anchor}" x="${textX.toFixed(1)}" y="${(ay + 6).toFixed(1)}">${escapeHtml(label)}</text></g>`;
}

export class SiteTab extends BaseElement {
  static source: SampleProvenance = 'local-probe';
  private static desktopRequested_ = false;
  /** Unread provider notices, as the equipment log last counted them (marks the log's tab on the clipboard) */
  private static unreadNotices_ = 0;

  static unreadNotices(): number {
    return SiteTab.unreadNotices_;
  }

  /** Sitting down at the laptop shows its desktop; the next laptop view starts there */
  static requestDesktop(): void {
    SiteTab.source = 'local-probe';
    SiteTab.desktopRequested_ = true;
  }
  static takeDesktopRequest(): boolean {
    const requested = SiteTab.desktopRequested_;
    SiteTab.desktopRequested_ = false;

    return requested;
  }
  static openLaptop(): void {
    EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: 'field-service', desktop: true });
  }
  static openSource(source: SampleProvenance): void {
    SiteTab.source = source;
    EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: 'field-service' });
  }
  /** Peer workspaces advertised in the main mission-control tab bar. */
  static availableWorkspaces(): { id: string; label: string }[] {
    const services = PhysicalPlantService.servicesOrNull();
    const hasServices = (services?.getServiceIds().length ?? 0) > 0;
    const records = PhysicalPlantService.recordsOrNull();
    const available: Record<string, boolean> = {
      power: powerPanelRelevant(PhysicalPlantService.plantOrNull()),
      service: hasServices,
      workload: hasServices && (PhysicalPlantService.workloadsOrNull()?.cards().length ?? 0) > 0,
      path: hasServices,
      notebook: PhysicalPlantService.evidenceOrNull() !== null,
      handover: (records?.forms().length ?? 0) > 0,
      records: records?.equipment != null,
    };
    return SITE_WORKSPACES.filter(([id]) => available[id]).map(([id, label]) => ({ id: `field-${id}`, label }));
  }

  showWorkspace(tabId: string): void {
    this.dom_.dataset.fieldSource = tabId === 'field-service' ? SiteTab.source : '';
    if (tabId === 'field-service') this.servicePanel_?.setSource(SiteTab.source);
    this.workspace_ = tabId === 'site' ? 'scene' : tabId.slice('field-'.length);
    this.syncWorkspaces_();
  }
  /** Throttle interval for passive DOM sync on the sim tick (ms) */
  private static readonly UPDATE_INTERVAL_MS = 1000;

  private readonly boundUpdateHandler_: () => void;
  private readonly domCache_ = new Map<string, HTMLElement>();
  private lastSyncTime_ = 0;
  private powerPanel_: FieldPowerPanel | null = null;
  private servicePanel_: FieldServicePanel | null = null;
  private workloadPanel_: FieldWorkloadPanel | null = null;
  private notebookPanel_: FieldNotebookPanel | null = null;
  private handoverPanel_: FieldHandoverPanel | null = null;
  private recordsPanel_: FieldRecordsPanel | null = null;
  private pathPanel_: FieldPathDiagramPanel | null = null;
  /** Fallback view when no plant exists; with a plant the manager's outside flag is the only truth */
  private fallbackView_: SiteView = 'inside';
  /** The view whose image and hotspots are currently painted */
  private renderedView_: SiteView = 'inside';
  /** The painting currently shown (changes with the weather) */
  private renderedImage_ = '';
  private renderedAspect_ = 0;
  private workspace_ = 'scene';
  /** Url of the painted scene image, for the letterbox backdrop */
  private backdropUrl_ = '';
  private active_ = false;
  /** This tab's place in the shared 3D view, while it shows the site in 3D */
  private client3d_: StageClient | null = null;
  private aspect3d_ = 1.6;
  /** The full-screen field view, in missions that ask for it */
  private field_: FieldView | null = null;
  private stop3dStatus_: (() => void) | null = null;

  constructor(containerId: string, onNotebookPutDown: () => void = () => EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: 'site' })) {
    super();
    this.init_(containerId, 'replace');
    this.dom_ = qs('.site-tab');
    this.powerPanel_ = new FieldPowerPanel(
      qs<HTMLElement>('#site-power-panel'),
      () => PhysicalPlantService.plantOrNull(),
      (part) => this.visitPart_(part)
    );
    this.servicePanel_ = new FieldServicePanel(
      qs<HTMLElement>('#site-service-panel'),
      () => PhysicalPlantService.servicesOrNull(),
      () => PhysicalPlantService.plantOrNull()?.getTimeSeconds() ?? 0,
      (seconds) => PhysicalPlantService.plantOrNull()?.spendTime(seconds),
      (serviceId) => sampleStepState(serviceId, ObjectivesManager.getInstance().getObjectiveStates())
    );
    this.servicePanel_.radio.conversationsAvailable = () => SiteTab.missionAvailable('dialog-history');
    this.workloadPanel_ = new FieldWorkloadPanel(
      qs<HTMLElement>('#site-workload-panel'),
      () => PhysicalPlantService.workloadsOrNull(),
      () => PhysicalPlantService.servicesOrNull(),
      () => PhysicalPlantService.plantOrNull()?.getTimeSeconds() ?? 0
    );
    this.notebookPanel_ = new FieldNotebookPanel(
      qs<HTMLElement>('#site-notebook-panel'),
      () => PhysicalPlantService.evidenceOrNull(),
      (scope) => this.notebookTargets_(scope),
      () => PhysicalPlantService.plantOrNull()?.getConfig().causeOptions ?? null,
      (entry) => {
        const specs = PhysicalPlantService.plantOrNull()?.getConfig().hypothesisSpecs ?? [];
        const log = PhysicalPlantService.evidenceOrNull();

        return log ? hypothesisFeedback(entry, specs, log.entries(), { eventFiredAtS: (id) => PhysicalPlantService.eventsOrNull()?.firedAtS(id) ?? null }) : null;
      },
      (entry) => entryDisplayText(entry, PhysicalPlantService.plantOrNull()),
      () => hypothesisRequirementRoutes(PhysicalPlantService.plantOrNull()?.getConfig().hypothesisSpecs ?? []),
      onNotebookPutDown
    );
    this.handoverPanel_ = new FieldHandoverPanel(qs<HTMLElement>('#site-handover-panel'), {
      records: () => PhysicalPlantService.recordsOrNull(),
      evidence: () => PhysicalPlantService.evidenceOrNull(),
      service: () => PhysicalPlantService.servicesOrNull(),
      runs: () => PhysicalPlantService.workloadsOrNull()?.getRuns() ?? [],
      plant: () => PhysicalPlantService.plantOrNull(),
      catchUp: () => PhysicalPlantService.catchUp(),
      eventFiredAtS: (id) => PhysicalPlantService.eventsOrNull()?.firedAtS(id) ?? null,
      formStep: (formId) => formStepState(formId, ObjectivesManager.getInstance().getObjectiveStates()),
    });

    this.recordsPanel_ = new FieldRecordsPanel(qs<HTMLElement>('#site-records-panel'), { records: () => PhysicalPlantService.recordsOrNull() });

    this.pathPanel_ = new FieldPathDiagramPanel(qs<HTMLElement>('#site-path-panel'), {
      plant: () => PhysicalPlantService.plantOrNull(),
      evidence: () => PhysicalPlantService.evidenceOrNull(),
      highlightShared: () => PhysicalPlantService.plantOrNull()?.getConfig().diagram?.highlightShared !== false,
    });

    this.boundUpdateHandler_ = this.throttledSync_.bind(this);
    EventBus.getInstance().on(Events.UPDATE, this.boundUpdateHandler_);
    this.stop3dStatus_ = Site3dStage.getInstance().onStatus(() => {
      this.renderStage_();
      this.syncDomWithState_();
    });
    Site3dStage.getInstance().restoreLost = () => {
      const plant = PhysicalPlantService.plantOrNull();
      if (plant) Site3dStage.getInstance().load(modeOf(this.sceneView_()), siteStateOf(plant));
    };
    this.syncDomWithState_();
  }

  private sceneView_(): SceneView {
    return this.isForward_() ? 'forward' : this.view;
  }

  /** True when the site is drawn in 3D; false keeps the painted views (still loading, or no graphics hardware) */
  private is3d_(): boolean {
    return Site3dStage.getInstance().isReady(modeOf(this.sceneView_()));
  }

  /** Start the 3D site, or pass it what changed on the plant */
  private sync3d_(): void {
    const plant = PhysicalPlantService.plantOrNull();
    if (!plant || !Site3dStage.supported()) {
      return;
    }
    const stage = Site3dStage.getInstance();
    const mode = modeOf(this.sceneView_());
    // Asked on every update: a failure is not retried from here
    if (!stage.failedOn(mode)) stage.load(mode, siteStateOf(plant));
    stage.setState(siteStateOf(plant));
    this.cache_('site-scene-panel')?.classList.toggle('is-loading-3d', stage.isLoading(mode));
  }

  /** Put the 3D view on the stage; walk to the other side of the flap when the view changed */
  private render3d_(stage: HTMLElement): void {
    const view = this.sceneView_();
    const shared = Site3dStage.getInstance();
    const fresh = !this.client3d_;
    const label = this.stageLabel_();
    if (!this.client3d_) {
      this.cache_('site-scene-panel')?.classList.add('is-3d');
      stage.innerHTML = '<div class="site3d-host" role="img"></div><svg class="site-overlay" xmlns="http://www.w3.org/2000/svg"></svg>';
      this.client3d_ = {
        host: stage.querySelector<HTMLElement>('.site3d-host')!,
        moved: () => this.place3d_(),
        returned: () => {
          this.lit3d_ = null;
          const pose = viewPose(this.sceneView_(), this.aspect3d_);
          if (this.field_ && this.client3d_) shared.returnTo(this.client3d_, pose);
          else shared.goTo(pose);
        },
      };
      if (ScenarioManager.getInstance().settings?.isFieldImmersive) this.field_ = this.openField_(stage);
      this.measure3d_();
      shared.attach(this.client3d_);
    }
    this.client3d_.host.setAttribute('aria-label', label);
    if (fresh || this.renderedView_ !== this.view) {
      this.renderedView_ = this.view;
      if (shared.isFront(this.client3d_)) shared.goTo(viewPose(view, this.aspect3d_), fresh);
    }
    this.place3d_();
  }

  private sheetsOf_(id: FieldKitId): KitSheet[] {
    const offered = new Set(SiteTab.availableWorkspaces().map((item) => item.id));

    return FIELD_KIT.filter((item) => item.id === id).flatMap((item) => offeredSheets(item, offered, SiteTab.missionAvailable));
  }

  /** The hotspots of the view; the field view adds the things of the kit, which other views have on a tray */
  private offeredSpots_(): SiteHotspot[] {
    const view = this.isForward_() ? 'forward' : this.view;
    const spots = visibleHotspots(view, this.hasTarget_);

    return this.client3d_ && this.field_
      ? [...spots, ...kitSpots(modeOf(this.sceneView_()), this.isForward_() ? 'inside' : this.view, this.sheetsOf_('documents').length > 0)]
      : spots;
  }

  private openField_(stage: HTMLElement): FieldView {
    return new FieldView({
      panel: this.cache_('site-scene-panel')!,
      stage,
      scene: Site3dStage.getInstance(),
      isShown: () => this.active_ && this.workspace_ === 'scene',
      keys: () => this.fieldKeys_,
      callOut: () => SiteTab.openSource('pilot-report'),
      papers: () =>
        FIELD_KIT.filter((item) => item.id !== 'radio').flatMap((item) =>
          this.sheetsOf_(item.id).map((sheet) => ({ label: sheet.label, where: whereIsKit(item.id, this.isForward_()), open: () => SiteTab.openSheet(sheet) }))
        ),
      needed: () => neededThing(ObjectivesManager.getInstance().getObjectiveStates()),
    });
  }

  /** Back to the paintings (the graphics driver gave up) */
  private leave3d_(): void {
    this.field_?.dispose();
    this.field_ = null;
    if (this.client3d_) {
      Site3dStage.getInstance().detach(this.client3d_);
      this.client3d_ = null;
      this.cache_('site-scene-panel')?.classList.remove('is-3d');
    }
  }

  private measure3d_(): boolean {
    const host = this.client3d_?.host;
    if (!host || host.clientWidth < 8 || host.clientHeight < 8) {
      return false;
    }
    const aspect = host.clientWidth / host.clientHeight;
    const changed = Math.abs(aspect - this.aspect3d_) > 0.004;
    this.aspect3d_ = aspect;

    return changed;
  }

  /** Hotspots, dots and tags where their objects are on screen now */
  private place3d_(): void {
    const svg = this.client3d_?.host.parentElement?.querySelector('svg.site-overlay');
    const shared = Site3dStage.getInstance();
    if (!svg || !this.client3d_ || !shared.isFront(this.client3d_)) {
      return;
    }
    if (this.measure3d_()) {
      shared.goTo(viewPose(this.sceneView_(), this.aspect3d_), true);

      return;
    }
    morphInto(svg, this.overlaySvg_());
    svg.classList.toggle('is-walking', shared.isWalking());
    this.showTag_(this.pointedId_);
    if (this.field_) {
      const spots = this.offeredSpots_();
      this.fieldKeys_ = new Map(spots.map((spot) => [spot.id, targetKey(spot.id, spot.partIds[0] ?? spot.requires?.[0])]));
      this.field_.placed(shared.parts.sight?.() !== null);
    }
  }

  /** A hotspot reached with the keyboard while the player looks elsewhere: look back at the site */
  private bringIntoView_(id: string | null): void {
    const spot = id && this.client3d_ ? this.spots_().find((s) => s.id === id) : null;
    if (spot && [spot.anchor[0], spot.anchor[1]].some((v) => v < 0.02 || v > 0.98)) {
      Site3dStage.getInstance().recenter();
    }
  }

  /** Hypothesis targets the player can pick for a scope (labels only, no fault truth) */
  private notebookTargets_(scope: HypothesisScope): NotebookTarget[] {
    return buildNotebookTargets(scope, { plant: PhysicalPlantService.plantOrNull(), services: PhysicalPlantService.servicesOrNull() });
  }

  private stageLabel_(): string {
    if (this.isForward_()) {
      return 'The forward post';
    }

    return this.view === 'inside' ? 'Inside the tent' : 'The compound outside the tent';
  }

  /** The hotspots and tags of the current view */
  private overlaySvg_(): string {
    const overlay = [svgOpen(this.aspect_(), 'site-overlay')];
    overlay.push(GLOW_FILTERS_SVG);
    overlay.push(this.sceneLayersSvg_());
    for (const spot of this.spots_()) {
      overlay.push(this.hotspotHtml_(spot));
    }
    overlay.push(this.labelLayerHtml_());
    overlay.push('</svg>');

    return overlay.join('');
  }

  /** The image and hotspot overlay of the current view */
  private stageHtml_(): string {
    const view = this.view;
    this.renderedView_ = view;
    this.renderedAspect_ = this.aspect_();
    const image = siteImageFor(view, this.baseImage_(), PhysicalPlantService.plantOrNull()?.getWeather() ?? 'clear');
    this.renderedImage_ = this.imageKey_(image);
    this.backdropUrl_ = getAssetUrl(image);

    return `<img src="${getAssetUrl(image)}" alt="${this.stageLabel_()}" draggable="false" />${this.overlaySvg_()}`;
  }

  /** Forward site: one outdoor view, no tent, no trips */
  private isForward_(): boolean {
    return PhysicalPlantService.plantOrNull()?.getSiteMode() === 'forward';
  }

  /** Forward scene layers (EuroSat gear) whose plant ids are on the site; inventory-driven, never weather or fault */
  private sceneLayers_(): SceneLayer[] {
    return this.isForward_() && !this.client3d_ ? forwardSceneLayers(this.hasTarget_) : [];
  }

  private readonly hasTarget_ = (id: string): boolean => {
    const plant = PhysicalPlantService.plantOrNull();

    return !plant || plant.getTargetTraits(id) !== null;
  };

  /** Image plus the layer set: a change in either re-renders the stage */
  private imageKey_(image: string): string {
    return [image, ...this.sceneLayers_().map((l) => l.id)].join('|');
  }

  private sceneLayersSvg_(): string {
    const h = viewHeight(this.aspect_());
    const weather = PhysicalPlantService.plantOrNull()?.getWeather() ?? 'clear';

    return this.sceneLayers_()
      .map(
        (l) =>
          `<image class="site-scene-layer" data-scene-layer="${l.id}" href="${getAssetUrl(sceneLayerImageFor(l, weather))}" x="${(l.bbox[0] * VIEW_W).toFixed(2)}" y="${(l.bbox[1] * h).toFixed(2)}" width="${(l.bbox[2] * VIEW_W).toFixed(2)}" height="${(l.bbox[3] * h).toFixed(2)}" preserveAspectRatio="none" pointer-events="none"/>`
      )
      .join('');
  }

  private aspect_(): number {
    if (this.client3d_) {
      return this.aspect3d_;
    }

    return this.isForward_() ? FORWARD_SITE_ASPECT : SITE_ASPECT[this.view];
  }

  private baseImage_(): string {
    return this.isForward_() ? FORWARD_SITE_IMAGE : SITE_IMAGES[this.view];
  }

  /** Hotspots of the current scene; those for equipment missing from the site inventory are hidden */
  private spots_(): SiteHotspot[] {
    const spots = this.offeredSpots_();
    const shared = Site3dStage.getInstance();
    const pose = this.client3d_ ? shared.pose() : null;
    if (!pose) {
      return spots;
    }
    const view = this.sceneView_();

    return placeSpots(spots, { mode: modeOf(view), pose, aspect: this.aspect3d_, parts: shared.parts }, viewPose(view, this.aspect3d_));
  }

  /** Hover glow: the silhouette matte through the shared glow filter, or (no matte) a soft blurred copy of the shapes */
  private glowSvg_(spot: SiteHotspot, aspect: number): string {
    // In 3D the object itself is outlined; only things with no object of their own (the door) glow as a shape
    if (this.client3d_ && partsOf(targetKey(spot.id, spot.partIds[0] ?? spot.requires?.[0])).length > 0) {
      return '';
    }
    if (!spot.mask) {
      return spot.shapes.map((s) => shapeSvg(s, aspect, 'pp-glow-fb', 'pp-glow-fb-path')).join('');
    }
    const h = viewHeight(aspect);
    const [x, y, w, hh] = spot.mask.bbox;

    return `<image class="pp-glow" href="${getAssetUrl(spot.mask.file)}" x="${(x * VIEW_W).toFixed(2)}" y="${(y * h).toFixed(2)}" width="${(w * VIEW_W).toFixed(2)}" height="${(hh * h).toFixed(2)}" preserveAspectRatio="none" filter="url(#pp-glow)" pointer-events="none"/>`;
  }

  private hotspotHtml_(spot: SiteHotspot): string {
    const aspect = this.aspect_();
    const hit = spot.shapes.map((s) => shapeSvg(s, aspect, 'pp-hit', 'pp-hit-path')).join('');
    const shapes = this.glowSvg_(spot, aspect) + hit;
    const ax = spot.anchor[0] * VIEW_W;
    const ay = spot.anchor[1] * viewHeight(aspect);
    const plant = PhysicalPlantService.plantOrNull();
    const pip = this.client3d_ && plant && spot.partIds.length > 0 ? hotspotPip(plant, spot.partIds) : 'ok';
    const target = spot.action ? `data-action="${spot.action}"` : spot.pendingArt ? 'data-pending="1" aria-disabled="true"' : `data-closeup="${spot.closeup}"`;

    return `<g class="pp-hotspot" data-hotspot="${spot.id}" ${target} tabindex="0" role="button" aria-label="${escapeHtml(spot.label)}">${shapes}<circle class="pp-pip-svg ${pip}" id="${spot.id}-pip" cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="6"/></g>`;
  }

  /** Every hover tag, in one group painted after all hotspots so no dot or glow ever covers a tag */
  private labelLayerHtml_(): string {
    const aspect = this.aspect_();
    const tags = this.spots_()
      .map((spot) => siteLabelTagSvg(spot.id, spot.label, spot.anchor[0] * VIEW_W, spot.anchor[1] * viewHeight(aspect)))
      .join('');

    return `<g class="pp-label-layer" pointer-events="none">${tags}</g>`;
  }

  /** The hotspot under the pointer, or the one with keyboard focus */
  private pointedId_: string | null = null;
  /** The hotspot whose object is outlined in the 3D scene */
  private lit3d_: string | null = null;
  /** The things in the scene of the hotspots, for the field view */
  private fieldKeys_: ReadonlyMap<string, string | null> = new Map();

  /** Show the tag of the hovered or focused hotspot (null hides all) */
  private showTag_(id: string | null): void {
    for (const tag of this.dom_?.querySelectorAll<SVGElement>('.pp-label-tag') ?? []) {
      tag.classList.toggle('on', id !== null && tag.dataset.for === id);
    }
    // The field view decides itself what lights up
    if (this.client3d_ && !this.field_ && this.lit3d_ !== id) {
      this.lit3d_ = id;
      const spot = this.spots_().find((s) => s.id === id);
      Site3dStage.getInstance().highlight(spot ? partsOf(targetKey(spot.id, spot.partIds[0] ?? spot.requires?.[0])) : []);
    }
  }

  /** Current view, derived from the plant manager (never stored separately) */
  private get view(): SiteView {
    const plant = PhysicalPlantService.plantOrNull();
    if (plant) {
      return plant.getSiteMode() === 'forward' || plant.isOutside() ? 'outside' : 'inside';
    }

    return this.fallbackView_;
  }

  /** Current view (for tests and callers) */
  getView(): SiteView {
    return this.view;
  }

  /** Repaint the stage when the manager's state differs from what is painted */
  private renderStage_(): void {
    const stage = this.cache_('site-stage');
    if (!stage) {
      return;
    }
    if (this.is3d_()) {
      this.render3d_(stage);

      return;
    }
    this.leave3d_();
    if (this.patchStage_(stage)) {
      return;
    }
    stage.style.setProperty('--pp-ar', String(this.aspect_()));
    this.renderedAspect_ = this.aspect_();
    stage.innerHTML = this.stageHtml_();
    this.syncBackdrop_();
  }

  /** The letterbox around the scene is the scene itself, blurred and dimmed, so the picture fills the screen at any window shape */
  private syncBackdrop_(): void {
    const el = this.dom_?.querySelector<HTMLElement>('#site-backdrop');
    if (el) el.style.backgroundImage = `url("${this.backdropUrl_}")`;
  }

  /**
   * A weather or inventory change touches the picture and a few hotspots, not the whole stage. Replacing every
   * hotspot would swap the node under the pointer and swallow a click, so change only what differs.
   * Returns false when the view itself changed and the stage needs a full repaint.
   */
  private patchStage_(stage: HTMLElement): boolean {
    const svg = stage.querySelector<SVGSVGElement>('svg.site-overlay');
    const img = stage.querySelector<HTMLImageElement>('img');
    if (!svg || !img || this.renderedView_ !== this.view || this.renderedAspect_ !== this.aspect_()) {
      return false;
    }
    const image = siteImageFor(this.view, this.baseImage_(), PhysicalPlantService.plantOrNull()?.getWeather() ?? 'clear');
    const nextSrc = getAssetUrl(image);
    if (img.getAttribute('src') !== nextSrc) {
      img.setAttribute('src', nextSrc);
    }
    this.renderedImage_ = this.imageKey_(image);
    this.backdropUrl_ = nextSrc;
    this.syncBackdrop_();
    const parse = (markup: string): Element[] => {
      const tmp = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      tmp.innerHTML = markup;

      return [...tmp.children];
    };
    for (const old of svg.querySelectorAll('.site-scene-layer')) {
      old.remove();
    }
    const firstSpot = svg.querySelector('.pp-hotspot');
    for (const layer of parse(this.sceneLayersSvg_())) {
      svg.insertBefore(layer, firstSpot);
    }
    const wanted = this.spots_();
    const wantedIds = new Set(wanted.map((spot) => spot.id));
    const present = new Set<string>();
    for (const g of svg.querySelectorAll<SVGElement>('.pp-hotspot')) {
      const id = g.dataset.hotspot ?? '';
      if (wantedIds.has(id)) {
        present.add(id);
      } else {
        g.remove();
      }
    }
    for (const spot of wanted) {
      if (!present.has(spot.id)) {
        for (const node of parse(this.hotspotHtml_(spot))) {
          svg.appendChild(node);
        }
      }
    }
    svg.querySelector('.pp-label-layer')?.remove();
    for (const node of parse(this.labelLayerHtml_())) {
      svg.appendChild(node);
    }
    this.showTag_(this.pointedId_);

    return true;
  }

  /** Show a view. Going outside opens a trip in the plant; going inside closes it. */
  setView(view: SiteView): void {
    const plant = PhysicalPlantService.plantOrNull();
    if (view === 'outside' && plant && !plant.isOutside()) {
      plant.goOutside();
    } else if (view === 'inside' && plant?.isOutside()) {
      plant.returnInside();
    }
    this.fallbackView_ = view;
    this.renderStage_();
    this.syncDomWithState_();
  }

  private activateSpot_(spot: SVGElement): void {
    if (spot.dataset.action === 'go-outside') {
      this.useFlap_('outside', spot);
    } else if (spot.dataset.action === 'go-inside') {
      this.useFlap_('inside', spot);
    } else if (spot.dataset.action) {
      this.takeKit_(spot.dataset.action as KitAction, spot);
    } else {
      PartCloseupModal.getInstance().showCloseup(spot.dataset.closeup as never);
    }
  }

  private takeKit_(action: KitAction, spot: SVGElement): void {
    if (action === 'take-radio' || action === 'take-clipboard') {
      document.dispatchEvent(new CustomEvent(FIELD_OPEN, { detail: { item: action === 'take-radio' ? 'radio' : 'clipboard' } }));

      return;
    }
    const papers = this.sheetsOf_('documents');
    if (action === 'take-documents' && papers.length === 1) {
      SiteTab.openSheet(papers[0]);

      return;
    }
    const { x, y, width, height } = (spot.querySelector('.pp-hit-path') ?? spot).getBoundingClientRect();
    PartMenu.open(this.kitMenu_(action, spot), x + width / 2, y + height / 2);
  }

  /** What is in the folder or in the crate; for the other things, the same as a click */
  private kitMenu_(action: KitAction, anchor: SVGElement): MenuRequest<() => void> {
    const title = anchor.getAttribute('aria-label') ?? '';
    const run = (command: () => void): void => command();
    if (action === 'take-documents') {
      return {
        anchor,
        model: { title, items: this.sheetsOf_('documents').map((sheet) => ({ id: sheet.label, label: sheet.label, command: () => SiteTab.openSheet(sheet) })) },
        run,
      };
    }
    if (action === 'open-crate') {
      const spares = Object.entries(PhysicalPlantService.plantOrNull()?.getSpares() ?? {}).filter(([, count]) => count > 0);
      const items = spares.map(([id, count]) => ({ id, label: `${spareName(id)}: ${count}`, command: () => undefined }));

      return { anchor, model: { title, items: items.length > 0 ? items : [{ id: 'empty', label: 'The crate is empty', command: () => undefined }] }, run };
    }

    return { anchor, model: { title, items: [{ id: action, label: verbOf(action) ?? title, command: () => this.takeKit_(action, anchor) }] }, run };
  }

  /** The right-click menu of a hotspot: the same things its close-up offers, done from where the player stands */
  private menuFor_(spot: SVGElement): MenuRequest | null {
    if (spot.dataset.action?.match(/^(?:take|open)-/u)) return this.kitMenu_(spot.dataset.action as KitAction, spot) as MenuRequest;
    return this.partMenuFor_(spot) as MenuRequest | null;
  }

  private partMenuFor_(spot: SVGElement): MenuRequest<MenuCommand> | null {
    const plant = PhysicalPlantService.plantOrNull();
    const data = this.spots_().find((item) => item.id === spot.dataset.hotspot);
    if (!plant || !data) return null;
    if (data.action) {
      const view = data.action === 'go-outside' ? 'outside' : 'inside';

      return { anchor: spot, model: { title: data.label, items: [goItem(view)] }, run: () => this.useFlap_(view, spot) };
    }
    const menu = buildSiteMenu(plant, data);
    if (!menu) return null;
    const { model, viewParts, scope } = menu;

    return {
      anchor: spot,
      model,
      run: (command, at) => {
        if (command.type === 'look') {
          PartCloseupModal.getInstance().showCloseup(data.closeup!);
        } else if (command.type === 'laptop') {
          SiteTab.openLaptop();
        } else if (command.type === 'go') {
          this.useFlap_(command.view, spot);
        } else {
          const line = runPlantAction(plant, command.action, { target: command.target, label: command.label, scope, viewParts });
          this.renderStage_();
          this.syncDomWithState_();
          this.dom_?.querySelector<SVGElement>(`#site-stage [data-hotspot="${data.id}"]`)?.focus({ preventScroll: true });
          if (line && !showConnectorView(plant, line, at)) showResultNote(line, at);
        }
      },
    };
  }

  private visitPart_(partId: string): void {
    const spots = this.isForward_() ? visibleHotspots('forward', this.hasTarget_) : [...visibleHotspots('inside', this.hasTarget_), ...visibleHotspots('outside', this.hasTarget_)];
    // A part can sit in another hotspot's close-up (the forward EuroSat modem is on the router shelf)
    const plant = PhysicalPlantService.plantOrNull();
    const has = (target: string): boolean => plant?.getTargetTraits(target) != null;
    const mode = this.isForward_() ? 'forward' : 'camp';
    const spot =
      spots.find((item) => item.closeup && item.partIds.includes(partId)) ??
      spots.find((item) => item.closeup && closeupFor(item.closeup, mode, has).regions.some((region) => region.target === partId));
    if (!spot?.closeup) return;
    const closeupId = spot.closeup;
    // The sheet is put down first (the Site tab is the way back from every held object)
    EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: 'site' });
    const show = (): void => {
      const closeup = PartCloseupModal.getInstance();
      closeup.showCloseup(closeupId);
      closeup.selectTarget(partId);
    };
    if (this.isForward_() || !plant) {
      show();

      return;
    }
    const here = plant.isOutside() ? 'outside' : 'inside';
    const tent = TentControl.active();
    if (spot.view === here || !tent) {
      this.setView(spot.view);
      show();

      return;
    }
    // The part is on the other side of the tent flap: the same trip and confirm the flap asks for. A held sheet is a
    // modal, so the ask can only be answered once it is down; Cancel picks the sheet back up with focus on Go to.
    tent.requestToggle(
      () => {
        this.setView(plant.isOutside() ? 'outside' : 'inside');
        show();
      },
      () => {
        EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: 'field-power' });
        requestAnimationFrame(() => this.focusGoTo_(partId));
      }
    );
  }

  /** Put keyboard focus back on a sheet's Go to button */
  private focusGoTo_(partId: string): void {
    document.querySelector<HTMLElement>(`#site-power-panel button[data-power-visit="${CSS.escape(partId)}"]`)?.focus({ preventScroll: true });
  }

  protected get html_(): string {
    const stageMarkup = this.stageHtml_();

    return html`
      <div class="site-tab">
        <div class="site-tab-col">
        <div class="site-strip">
          <h2 class="site-strip-title">Site</h2>
          <span class="site-stat site-outside-note" id="site-outside-note" style="display:none">Outside. Go inside to use the laptop.</span>
          <span class="site-stat">Spares <b id="site-spares">0</b></span>
          <span class="site-stat" id="site-internet-wrap">SkyLink <b id="site-path-skylink">-</b></span>
          <span class="site-stat"><span id="site-path-vsat-name">VSAT</span> <b id="site-path-vsat">-</b></span>
          <span class="site-strip-spacer"></span>
          <button type="button" class="btn btn-sm btn-outline-warning" id="site-open-trainer" style="display:none">Trainer</button>
        </div>
        <div class="site-stage-box" id="site-scene-panel"><div class="site-backdrop" id="site-backdrop" aria-hidden="true" style="background-image:url('${this.backdropUrl_}')"></div><div class="site-loading" aria-hidden="true">Walking out to the site</div><div class="pp-stage" id="site-stage" style="--pp-ar:${this.aspect_()}">${stageMarkup}</div></div>
        <nav class="site-field-kit fk-tray" aria-label="Field kit">${SiteTab.trayHtml_()}</nav>
        <div id="site-power-panel" style="display:none"></div>
        <div id="site-service-panel" style="display:none"></div>
        <div id="site-workload-panel" style="display:none"></div>
        <div id="site-notebook-panel" style="display:none"></div>
        <div id="site-handover-panel" style="display:none"></div>
        <div id="site-records-panel" style="display:none"></div>
        <div id="site-path-panel" style="display:none"></div>
        </div>
      </div>
    `;
  }

  /** The kit tray: one art object per kit item; what each opens is filled in by syncWorkspaces_ */
  private static trayHtml_(): string {
    return (
      FIELD_KIT.map(
        (item) =>
          `<button type="button" class="fk-item" data-field-kit="${item.id}"${item.id === 'radio' ? ' data-field-source="pilot-report"' : ''} aria-label="${item.label}" title="${item.label}"><img src="${item.image}" alt="" draggable="false" /><span>${item.label}</span></button>`
      ).join('') + SiteTab.crateHtml_()
    );
  }

  /** The spares crate at the end of the tray: under the field HUD it carries the spares tally the strip used to */
  private static crateHtml_(): string {
    return `<div class="fk-crate" title="Spare parts in the crate"><span class="fk-crate-box"><span class="fk-crate-stencil">Spares</span><span class="fk-crate-count" id="site-spares-crate">0</span></span><span>Spares crate</span></div>`;
  }

  /** Whether a mission item (checklist, brief, dialog history...) exists in this scenario */
  static missionAvailable(mission: MissionItem): boolean {
    return missionItemBridge.available(mission);
  }

  /** Open one page of a kit object: a field workspace, or a mission window after putting the object down */
  static openSheet(sheet: KitSheet): void {
    if ('tabId' in sheet) {
      EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: sheet.tabId });

      return;
    }
    EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: 'site' });
    if ('clipboard' in sheet) {
      SiteTab.openClipboard();

      return;
    }
    missionItemBridge.open(sheet.mission);
  }

  /** Pick the clipboard up at its cover sheet */
  static openClipboard(): void {
    const offered = new Set(SiteTab.availableWorkspaces().map((item) => item.id));
    ClipboardView.get().open(clipboardPages(offered, SiteTab.missionAvailable, () => SiteTab.openClipboard(), SiteTab.unreadNotices));
  }

  /** The tent flap: step out or back in through the tent control, so stepping out asks before it spends a trip */
  private useFlap_(view: SiteView, flap?: Element): void {
    const tent = TentControl.active();
    if (!tent || this.isForward_()) {
      this.setView(view);

      return;
    }
    tent.requestToggle(
      () => {
        this.setView(PhysicalPlantService.plantOrNull()?.isOutside() ? 'outside' : 'inside');
        // The scene repainted: the player stands at the flap on the other side, so focus goes there
        this.dom_?.querySelector<SVGElement>('#site-stage [data-action="go-inside"], #site-stage [data-action="go-outside"]')?.focus({ preventScroll: true });
      },
      undefined,
      flap
    );
  }

  protected addEventListeners_(): void {
    const root = qs<HTMLElement>('.site-tab');
    dragToLook(qs<HTMLElement>('#site-stage'), Site3dStage.getInstance(), () => this.client3d_ !== null && !this.field_?.ownsMouse);
    bindParts(root, {
      selector: '.pp-hotspot',
      point: (spot, by) => {
        this.pointedId_ = spot?.getAttribute('data-hotspot') ?? null;
        this.field_?.point(this.pointedId_, by);
        this.showTag_(this.pointedId_);
      },
      choose: (spot) => {
        if (!spot.hasAttribute('data-pending')) this.activateSpot_(spot as SVGElement);
      },
      reached: (spot) => this.bringIntoView_(spot.getAttribute('data-hotspot')),
      menu: (spot) => this.menuFor_(spot as SVGElement),
    });
    prepareResultNote();
    root.addEventListener('click', (ev) => {
      const target = ev.target as Element;
      const mission = target.closest<HTMLElement>('[data-field-mission]');
      if (mission) {
        SiteTab.openSheet({ label: '', mission: mission.dataset.fieldMission as MissionItem });
        return;
      }
      if (target.closest('[data-field-clipboard]')) {
        SiteTab.openClipboard();
        return;
      }
      const object = target.closest<HTMLElement>('[data-field-object]');
      if (object) {
        EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: object.dataset.fieldObject! });
        return;
      }
      const source = target.closest<HTMLElement>('button[data-field-source]');
      if (source) {
        SiteTab.openSource(source.dataset.fieldSource as SampleProvenance);
        return;
      }
      const summary = target.closest('summary');
      if (summary?.parentElement?.parentElement?.getAttribute('role') === 'tabpanel') {
        ev.preventDefault();
        return;
      }
      const btn = target.closest<HTMLElement>('button');
      if (btn?.id === 'site-open-trainer') {
        PlantTrainerBox.getInstance().show();
      }
    });
  }

  private throttledSync_(): void {
    const now = Date.now();
    if (now - this.lastSyncTime_ < SiteTab.UPDATE_INTERVAL_MS) {
      return;
    }
    this.lastSyncTime_ = now;
    this.syncDomWithState_();
  }

  private cache_(id: string): HTMLElement | null {
    const cached = this.domCache_.get(id);
    if (cached) {
      return cached;
    }
    const el = this.dom_?.querySelector<HTMLElement>(`#${id}`) ?? null;
    if (el) {
      this.domCache_.set(id, el);
    }

    return el;
  }

  private syncDomWithState_(): void {
    const plant = PhysicalPlantService.plantOrNull();
    if (!plant) {
      return;
    }
    this.sync3d_();
    const outside = plant.isOutside();
    const image = siteImageFor(this.view, this.baseImage_(), plant.getWeather());
    if (this.dom_ && (this.client3d_ || this.is3d_() || this.renderedView_ !== this.view || this.renderedImage_ !== this.imageKey_(image))) {
      this.renderStage_();
    }
    const forward = this.isForward_();
    this.powerPanel_?.sync();
    this.servicePanel_?.sync();
    this.workloadPanel_?.sync();
    this.notebookPanel_?.sync();
    this.handoverPanel_?.sync();
    this.recordsPanel_?.sync();
    SiteTab.unreadNotices_ = this.recordsPanel_?.unreadCount() ?? 0;
    this.pathPanel_?.sync();
    this.syncWorkspaces_();
    const note = this.cache_('site-outside-note');
    if (note) note.style.display = outside && !forward ? '' : 'none';
    const spares = Object.values(plant.getSpares()).reduce((a, b) => a + b, 0);
    this.setText_('site-spares', String(spares));
    this.setText_('site-spares-crate', String(spares));
    const net = internetPaths(plant);
    this.setText_('site-path-skylink', skylinkPathLabel(plant));
    this.setText_('site-path-vsat-name', forward ? 'EuroSat' : 'VSAT');
    this.setText_('site-path-vsat', net.vsat ? 'up' : 'down');
    const trainer = this.cache_('site-open-trainer');
    if (trainer) trainer.style.display = isTrainerVisible(isFrontlineAllowed(), ScenarioManager.getInstance().data?.missionType) ? '' : 'none';

    if (this.client3d_) {
      return;
    }
    for (const spot of this.spots_()) {
      const pip = this.dom_.querySelector(`#${spot.id}-pip`);
      if (pip) {
        pip.setAttribute('class', `pp-pip-svg ${spot.partIds.length === 0 ? 'ok' : hotspotPip(plant, spot.partIds)}`);
      }
    }
  }

  /** One full-size workspace; scenario-inapplicable tools never appear in navigation. */
  private syncWorkspaces_(): void {
    const offered = new Set(SiteTab.availableWorkspaces().map((item) => item.id));
    for (const item of FIELD_KIT) {
      const button = this.dom_.querySelector<HTMLElement>(`[data-field-kit="${item.id}"]`);
      if (!button || item.id === 'radio') continue;
      // Picking an object up opens its first page the scenario offers
      const first = offeredSheets(item, offered, SiteTab.missionAvailable)[0];
      delete button.dataset.fieldObject;
      delete button.dataset.fieldMission;
      delete button.dataset.fieldClipboard;
      if (first) {
        if ('tabId' in first) button.dataset.fieldObject = first.tabId;
        else if ('clipboard' in first) button.dataset.fieldClipboard = first.clipboard;
        else button.dataset.fieldMission = first.mission;
      }
      button.hidden = !first;
    }
    this.dom_.querySelector<HTMLElement>('.site-field-kit')?.toggleAttribute('hidden', this.workspace_ !== 'scene');
    const available = SITE_WORKSPACES.filter(([id]) => id === 'scene' || this.cache_(`site-${id}-panel`)?.style.display !== 'none');
    if (!available.some(([id]) => id === this.workspace_)) this.workspace_ = 'scene';
    this.dom_.classList.toggle('is-notebook', this.workspace_ === 'notebook');
    for (const [id, label] of SITE_WORKSPACES) {
      const panel = this.cache_(`site-${id}-panel`);
      const selected = id === this.workspace_;
      if (panel) {
        panel.hidden = !selected;
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-label', label);
        const section = panel.firstElementChild;
        if (section instanceof HTMLDetailsElement) {
          section.open = true;
          section.querySelector('summary')?.setAttribute('tabindex', '-1');
        }
      }
    }
    this.notebookPanel_?.setImmersive(this.active_ && this.workspace_ === 'notebook');
    if (this.active_ && this.workspace_ === 'notebook') this.addNotebookSheets_(offered);
  }

  /** The other books in the notebook's pocket (working document, campaign record, ops log) */
  private addNotebookSheets_(offered: ReadonlySet<string>): void {
    const dialog = document.querySelector<HTMLDialogElement>('dialog.fnb-immersive[open]');
    if (!dialog || dialog.querySelector('.field-kit-sheets')) return;
    const nav = kitSheetsNav('field-notebook', offered, SiteTab.missionAvailable, SiteTab.openSheet);
    if (nav) dialog.prepend(nav);
  }

  private setText_(id: string, text: string): void {
    const el = this.cache_(id);
    if (el && el.textContent !== text) {
      el.textContent = text;
    }
  }

  public activate(): void {
    this.active_ = true;
    if (this.dom_) {
      this.dom_.style.display = 'block';
    }
    PhysicalPlantService.setSiteTabShown(true);
    this.syncDomWithState_();
  }

  public deactivate(): void {
    this.active_ = false;
    PartMenu.close(false);
    hideResultNote();
    this.notebookPanel_?.setImmersive(false);
    PhysicalPlantService.setSiteTabShown(false);
    if (this.dom_) {
      this.dom_.style.display = 'none';
    }
  }

  public dispose(): void {
    PartMenu.close(false);
    hideResultNote();
    PhysicalPlantService.setSiteTabShown(false);
    EventBus.getInstance().off(Events.UPDATE, this.boundUpdateHandler_);
    this.stop3dStatus_?.();
    Site3dStage.getInstance().restoreLost = null;
    this.leave3d_();
    this.powerPanel_ = null;
    this.servicePanel_ = null;
    this.workloadPanel_?.destroy();
    this.workloadPanel_ = null;
    this.notebookPanel_?.destroy();
    this.notebookPanel_ = null;
    this.handoverPanel_?.destroy();
    this.handoverPanel_ = null;
    this.recordsPanel_?.destroy();
    this.recordsPanel_ = null;
    this.pathPanel_?.destroy();
    this.pathPanel_ = null;
    this.domCache_.clear();
    this.dom_?.remove();
  }
}
