import { isCampaignLoaded, loadCampaign, registerCampaignCard } from '@app/campaigns/campaign-loader';
import { CampaignManager } from '@app/campaigns/campaign-manager';
import { isLocalDevServer, watchFrontlineGate } from '@app/campaigns/frontline/frontline-gate';
import { PILOTS_ID, watchPilotsGate } from '@app/campaigns/nats/pilots/pilots-gate';
import { areSandboxesReleased } from '@app/campaigns/release-scope';
import { SCENARIOS } from '@app/campaigns/scenario-list';
import { DevMenuService } from '@app/dev-menu/dev-menu-service';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { acceptSlowGraphics, acceptsSlowGraphics, checkGraphics } from '@app/graphics/graphics-check';
import { GraphicsPage, needs3d } from '@app/graphics/graphics-page';
import { closePictureLost } from '@app/graphics/lost-picture';
import { loadMissionRuntime, type MissionRuntime, missionRuntime } from '@app/mission-runtime';
import { CampaignSelectionPage } from '@app/pages/campaign-selection';
import { Footer } from '@app/pages/layout/footer/footer';
import { Header } from '@app/pages/layout/header/header';
import { MissionLoadingScreen } from '@app/pages/mission-loading-screen';
import { ScenarioSelectionPage } from '@app/pages/scenario-selection';
import { cancelSelectionExit, leaveSelection } from '@app/pages/selection-browser';
import { clearSelectionNotice, showSelectionNotice } from '@app/pages/selection-notice';
import { PluginManager } from '@app/plugins/plugin-manager';
import { SandboxLoadoutService } from '@app/sandbox/sandbox-loadout';
import { MenuMusic } from '@app/sound/menu-music';
import type { ScenarioData } from './ScenarioData';
import type { SimulationSettings } from './scenario-manager';

/**
 * Navigation options for router
 */
export interface NavigationOptions {
  continueFromCheckpoint?: boolean;
  /** Skip showing completion modal for already-completed scenarios (for replay) */
  forceReplay?: boolean;
  /**
   * Run the mission page as an experiment session (src/experiments): no checkpoint load or save,
   * no equipment-store sync, no opening scene, no completion check. `onReady` runs once the
   * station is on screen.
   */
  experiment?: { onReady: () => void };
  /** `/experiment/CODE` after the learner confirmed the code in a launcher field: start at once */
  experimentConfirmed?: boolean;
}

/**
 * A route contributed from outside the core page set (private edition tools).
 * `pattern` is tested against `location.pathname`; named capture groups become
 * the params passed to `show`. `hide` is called whenever any other route wins.
 */
export interface ExtraRoute {
  pattern: RegExp;
  show: (params: Record<string, string>, path: string) => void;
  hide?: () => void;
}

/**
 * Decode the code segment of /experiment/<code>. A malformed escape such as %E0 would make decodeURIComponent
 * throw; the raw text is returned instead so the page shows its invalid-code entry.
 */
export function decodeExperimentCode(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined;
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Simple Router for 3 pages: login, student, instructor
 */
export class Router {
  /** Give up waiting for plugins after this long and route without them, ms */
  static readonly PLUGIN_READY_TIMEOUT_MS = 10_000;
  private static instance: Router;
  private currentPath: string = '/';
  private navigationOptions_: NavigationOptions = {};
  private readonly extraRoutes_: ExtraRoute[] = [];
  /**
   * Until every plugin has registered, an unknown path is held rather than
   * redirected to '/' (a deep link to a plugin route survives the async
   * import) and scenario pages are held too (a sandbox loadout may name a
   * plugin antenna). PluginManager.isReady is true from the start when the
   * manifest has nothing to load, so the plugin-free build keeps handling
   * routes synchronously.
   */
  private pluginsReady_ = PluginManager.getInstance().isReady;
  /** Path deferred while plugins were loading; replayed once they are ready. */
  private heldPath_: string | null = null;
  /** The address without a mission that led to the list on screen */
  private missedPath_: string | null = null;
  /** Bumped on every route change so a stale async scenario launch can tell it was abandoned. */
  private routeGeneration_ = 0;
  private isPerfReady_ = false;
  private graphicsPage_: GraphicsPage | null = null;
  private tleScreen_: MissionLoadingScreen | null = null;

  private constructor() {}

  static getInstance(): Router {
    if (!Router.instance) {
      Router.instance = new Router();
    }
    return Router.instance;
  }

  init(): void {
    // Register campaigns
    for (const id of ['nats', 'nats-eu', 'ham-sdr', 'ccs', 'signal-hunter']) registerCampaignCard(id);
    // Campaign 6 (Frontline Signals) is a public alpha; frontline-gate.ts can make it
    // developer-only again (the dev flag can flip after auth resolves, so re-run the route)
    watchFrontlineGate(() => this.reopen_('/campaigns/frontline'));
    registerCampaignCard('range-watch');
    watchPilotsGate(() => this.reopen_(`/campaigns/${PILOTS_ID}`));
    // Dev-only perf harness (Phase 3 P3-WP0): dev server builds only, never listed in menus
    if (process.env.NODE_ENV === 'development') {
      if (window.location.pathname.startsWith('/campaigns/perf')) this.addPerfHarness_();
      this.addGalleryRoute_();
    }

    this.addLevelEditorRoute_();

    // Listen for popstate (back/forward buttons)
    globalThis.addEventListener('popstate', () => this.handleRoute());

    // Intercept link clicks
    document.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'A' && target.dataset.link) {
        e.preventDefault();
        const href = target.getAttribute('href');
        if (href) this.navigate(href);
      }
    });

    // Plugins (private edition tools, external plugins) register routes and
    // equipment through the PluginManager, which App starts before init().
    // Nothing to wait for in a plugin-free build: isReady is already true.
    const plugins = PluginManager.getInstance();

    if (!plugins.isReady) {
      // A plugin chunk that never settles (a stalled import during a dev
      // recompile) must not leave the page blank forever (nats-s01-F15)
      const timeout = new Promise<void>((_, reject) => {
        window.setTimeout(() => reject(new Error(`plugins not ready after ${Router.PLUGIN_READY_TIMEOUT_MS} ms`)), Router.PLUGIN_READY_TIMEOUT_MS);
      });
      Promise.race([plugins.ready, timeout])
        .catch((err: unknown) => console.warn('[router] plugins unavailable', err))
        .finally(() => {
          this.pluginsReady_ = true;
          if (this.heldPath_ !== null) {
            this.heldPath_ = null;
            this.handleRoute();
          }
        });
    }

    // Handle initial route
    this.handleRoute();
  }

  /** Pages that build equipment or may be a plugin route wait for plugins. */
  private static needsPlugins_(path: string): boolean {
    return path === '/sandbox' || /^\/campaigns\/[^/]+\/scenarios\/[^/]+$/u.test(path) || path === '/mission-control' || Router.EXPERIMENT_ROUTE.test(path);
  }

  /**
   * Dev-only `/gallery` and `/gallery/<entry>/<state>` (src/dev-gallery). Called only under the
   * NODE_ENV development guard in init(), so a production bundle drops the dynamic import and the chunk.
   */
  private addGalleryRoute_(): void {
    let page: typeof import('@app/dev-gallery/gallery-page') | null = null;
    this.addRoute({
      pattern: /^\/gallery(?:\/(?<entry>[^/]+)\/(?<state>[^/]+))?\/?$/u,
      show: (params) => {
        void import('@app/dev-gallery/gallery-page').then((mod) => {
          page = mod;

          return mod.showGallery(params);
        });
      },
      hide: () => page?.hideGallery(),
    });
  }

  /**
   * `/level-editor/<site>` (src/site3d/editor), for developers and admins. The editor is a chunk of
   * its own that is asked for only after the check, so a player downloads none of it.
   */
  private addLevelEditorRoute_(): void {
    let editor: typeof import('@app/site3d/editor/entry') | null = null;
    let site: string | null = null;
    const dev = DevMenuService.getInstance();
    const open = (): void => {
      if (site === null || !(dev.isDev() || isLocalDevServer())) return;
      const wanted = site;
      void import('@app/site3d/editor/entry').then((mod) => {
        editor = mod;
        if (site === wanted) mod.showEditor(wanted);
      });
    };
    // Who is signed in is known only after the first route has run
    dev.onChange(() => {
      if (!editor?.isEditorOpen()) open();
    });
    this.addRoute({
      pattern: /^\/level-editor(?:\/(?<site>[a-z0-9-]+))?\/?$/u,
      show: (params) => {
        site = params.site ?? 'vt-01';
        open();
      },
      hide: () => {
        site = null;
        editor?.hideEditor();
      },
    });
  }

  /** Dev server only: the harness brings its own campaign, so its route is run again when it is here */
  private addPerfHarness_(): void {
    if (!__DEV_HOOKS__) return;
    void import('@app/campaigns/perf/perf-constellation').then(({ registerPerfHarness }) => {
      registerPerfHarness(CampaignManager.getInstance());
      this.heldPath_ = null;
      this.isPerfReady_ = true;
      this.handleRoute();
    });
  }

  /** Register a route outside the core page set. See ExtraRoute. */
  addRoute(route: ExtraRoute): void {
    this.extraRoutes_.push(route);
  }

  private matchExtraRoute_(path: string): { route: ExtraRoute; params: Record<string, string> } | null {
    for (const route of this.extraRoutes_) {
      const match = route.pattern.exec(path);
      if (match) {
        return { route, params: { ...(match.groups ?? {}) } };
      }
    }
    return null;
  }

  navigate(path: string, options?: NavigationOptions): void {
    // A download that finishes during the selection fade belongs to the route being left
    this.routeGeneration_++;
    leaveSelection(() => {
      this.navigationOptions_ = options || {};
      globalThis.history.pushState({}, '', path);
      this.handleRoute();
    });
  }

  private handleRoute(): void {
    cancelSelectionExit();
    this.routeGeneration_++;
    this.tleScreen_?.dispose();
    this.tleScreen_ = null;
    this.graphicsPage_?.dispose();
    this.graphicsPage_ = null;
    closePictureLost();
    clearSelectionNotice();
    this.missedPath_ = null;
    const path = globalThis.location.pathname;
    this.currentPath = path;
    const selection = path === '/' || /^\/campaigns\/[^/]+$/u.test(path);
    // Keep the menu loop through mission preparation; Start fades it into the station.
    if (selection) MenuMusic.getInstance().setActive(true);
    else if (!/^\/campaigns\/[^/]+\/scenarios\/[^/]+$/u.test(path) && path !== '/mission-control') MenuMusic.getInstance().setActive(false);
    document.body.classList.toggle('selection-menu', path === '/' || /^\/campaigns\/[^/]+$/u.test(path));

    // Tag <body> with the active campaign and its chrome variant so per-campaign
    // themes (e.g. .campaign-nats-eu) can scope CSS variable overrides and
    // shared layouts (e.g. .chrome-tactical) can scope structure
    this.updateCampaignBodyClass_(/^\/campaigns\/([^/]+)/.exec(path)?.[1]);

    // Hide all pages
    this.hideAll();

    // Plugin antennas and plugin routes must exist before these pages build;
    // the path is replayed from init() once the PluginManager settles.
    if (!this.pluginsReady_ && Router.needsPlugins_(path)) {
      this.heldPath_ = path;
      return;
    }

    if (process.env.NODE_ENV === 'development' && !this.isPerfReady_ && path.startsWith('/campaigns/perf')) return;

    // Extra (plugin) routes take precedence over the core page set
    const extra = this.matchExtraRoute_(path);
    if (extra) {
      missionRuntime()?.SimulationManager.destroy();
      extra.route.show(extra.params, path);
      this.finishStartup_();
      EventBus.getInstance().emit(Events.ROUTE_CHANGED, { path });
      return;
    }

    // Route pattern matching
    if (path === '/' && Router.experimentQueryCode_()) {
      // `/?experiment=CODE` (a shared link): the experiment page asks before starting
      globalThis.history.replaceState({}, '', Router.experimentPathFromQuery_());
      this.handleRoute();
      return;
    } else if (Router.EXPERIMENT_ROUTE.test(path)) {
      // `/experiment` and `/experiment/CODE`: no account or campaign progress needed
      this.showPage('experiment', { experimentCode: Router.EXPERIMENT_ROUTE.exec(path)?.[1] });
    } else if (path === '/') {
      // Root - show campaign selection
      this.showPage('campaigns');
    } else if (path === '/mission-control') {
      // Mission Control - app-shell interface
      this.showPage('mission-control');
    } else if (path === '/sandbox' && !areSandboxesReleased()) {
      this.showMissionList_(undefined, 'Free play is under construction. Choose a campaign from the list.');
      return;
    } else if (path === '/sandbox') {
      // Sandbox - special case
      this.showPage('sandbox');
    } else if (path.match(/^\/campaigns\/([^/]+)$/)) {
      // /campaigns/:campaignId - show scenario selection for campaign
      const match = path.match(/^\/campaigns\/([^/]+)$/);
      const campaignId = match?.[1];
      if (!CampaignManager.getInstance().getCampaign(campaignId ?? '')) {
        this.showMissionList_(campaignId, 'There is no campaign at this address. Choose one from the list.');
        return;
      }
      if (CampaignManager.getInstance().getCampaign(campaignId ?? '')?.isDisabled) {
        this.showMissionList_(undefined, 'This campaign is under construction. Choose another from the list.');
        return;
      }
      this.showPage('campaign-scenarios', { campaignId });
    } else if (path.match(/^\/campaigns\/([^/]+)\/scenarios\/([^/]+)$/)) {
      // /campaigns/:campaignId/scenarios/:scenarioId - show simulation
      const match = path.match(/^\/campaigns\/([^/]+)\/scenarios\/([^/]+)$/);
      const campaignId = match?.[1];
      const scenarioId = match?.[2];
      if (!SCENARIOS.some((s) => s.id === scenarioId)) {
        this.showMissionList_(campaignId, 'There is no mission at this address. Choose one from the list.');
        return;
      }
      const isCampaignDisabled = CampaignManager.getInstance().getCampaign(campaignId ?? '')?.isDisabled;
      if (isCampaignDisabled || SCENARIOS.find((s) => s.id === scenarioId)?.isDisabled) {
        this.showMissionList_(isCampaignDisabled ? undefined : campaignId, 'This mission is under construction. Choose another from the list.');
        return;
      }
      this.showPage('scenario', { campaignId, scenarioId });
    } else if (/^\/scenarios\/[^/]+$/u.test(path)) {
      // The first version had these addresses; its missions were replaced
      this.showMissionList_('nats', 'This link is from an older version of SignalRange. Choose a mission from the list.');
      return;
    } else {
      if (!this.pluginsReady_) {
        // Plugin routes still loading; re-evaluated once they register
        this.heldPath_ = path;
        return;
      }
      // Unknown route - redirect to campaign selection
      this.navigate('/');
      return;
    }

    // Emit route change event
    EventBus.getInstance().emit(Events.ROUTE_CHANGED, { path });
  }

  /** For an address without a mission: the list of its campaign, or all campaigns, with one line that says why */
  private showMissionList_(campaignId: string | undefined, text: string): void {
    const missed = this.currentPath;
    const isKnown = campaignId && CampaignManager.getInstance().getCampaign(campaignId);
    // Replaced, so that Back does not lead here again
    globalThis.history.replaceState({}, '', isKnown ? `/campaigns/${campaignId}` : '/');
    this.handleRoute();
    this.missedPath_ = missed;
    showSelectionNotice(text);
  }

  /** A campaign for developers was listed after the first route: open what the address asked for */
  private reopen_(campaignPath: string): void {
    if (this.missedPath_?.startsWith(campaignPath)) globalThis.history.replaceState({}, '', this.missedPath_);
    if (globalThis.location.pathname.startsWith(campaignPath)) this.handleRoute();
  }

  /**
   * Tag <body> with the active campaign and the chrome variant it wears.
   *
   * Two classes, two jobs: `campaign-<id>` carries the hue (one accent per
   * campaign), `chrome-<variant>` carries layout/typography shared by the
   * campaigns that are meant to feel like the same system. A campaign that
   * declares no variant gets `chrome-standard`, which is the historic layout
   * and has no rules of its own.
   */
  private updateCampaignBodyClass_(campaignId?: string): void {
    const body = document.body;
    for (const cls of Array.from(body.classList)) {
      if (cls.startsWith('campaign-') || cls.startsWith('chrome-')) {
        body.classList.remove(cls);
      }
    }
    if (campaignId) {
      body.classList.add(`campaign-${campaignId}`);

      const variant = CampaignManager.getInstance().getCampaign(campaignId)?.chromeVariant ?? 'standard';

      body.classList.add(`chrome-${variant}`);
    }
  }

  /** A mission in 3D first needs a browser that can draw it */
  private startScenario_(runtime: MissionRuntime, options: NavigationOptions): void {
    const returnPath = /^\/campaigns\/[^/]+/u.exec(globalThis.location.pathname)?.[0] ?? '/';
    const { data } = runtime.ScenarioManager.getInstance();
    const graphics = needs3d(returnPath.split('/')[2], SandboxLoadoutService.isSandboxScenario(data)) ? checkGraphics() : 'hardware';
    if (graphics !== 'hardware' && !(graphics === 'software' && acceptsSlowGraphics())) {
      const again = (): void => {
        this.graphicsPage_?.dispose();
        this.graphicsPage_ = null;
        this.startScenario_(runtime, options);
      };
      this.graphicsPage_ = new GraphicsPage({
        graphics,
        imageUrl: data.imageUrl,
        onBack: () => this.navigate(returnPath),
        onRetry: again,
        onContinue: () => {
          acceptSlowGraphics();
          again();
        },
      });
      return;
    }
    const constellations = runtime.ScenarioManager.getInstance().settings?.constellations;
    if (constellations?.length) {
      // TLE sets load asynchronously; the registry reads them synchronously, so
      // they must be in place before the simulation starts
      this.tleScreen_ = new MissionLoadingScreen(runtime.ScenarioManager.getInstance().data, () => this.navigate(returnPath));
      this.tleScreen_.setStatus('Downloading satellite data…');
      this.loadTleSets_(runtime, constellations, options, returnPath);
    } else {
      runtime.MissionControlPage.create(options);
      runtime.MissionControlPage.getInstance().show();
    }
  }

  private hideAll(): void {
    // One page failing to tear down must not abort navigation: the URL has
    // already changed, and a throw here left players on a dead scenario
    // after Mission Complete (nats-s24-F6)
    const hides: Array<() => void> = [
      () => CampaignSelectionPage.getInstance().hide(),
      () => ScenarioSelectionPage.getInstance().hide(),
      () => missionRuntime()?.SandboxPage.getInstance()?.hide(),
      () => missionRuntime()?.MissionControlPage.getInstance()?.hide(),
      () => missionRuntime()?.ExperimentPage.getInstance().hide(),
      ...this.extraRoutes_.map((route) => () => route.hide?.()),
    ];
    for (const hide of hides) {
      try {
        hide();
      } catch (error) {
        console.error('Page teardown failed:', error);
      }
    }
  }

  private showPage(pageName: string, params?: { campaignId?: string; scenarioId?: string; experimentCode?: string }): void {
    missionRuntime()?.SimulationManager.destroy();
    const options = this.navigationOptions_;
    switch (pageName) {
      case 'campaigns':
        // Campaign selection page
        Header.getInstance().makeSmall(true);
        Footer.getInstance().makeSmall(true);
        CampaignSelectionPage.getInstance().show();
        break;
      case 'campaign-scenarios':
        // Scenario selection for a specific campaign
        Header.getInstance().makeSmall(true);
        Footer.getInstance().makeSmall(true);
        if (params?.campaignId) {
          ScenarioSelectionPage.getInstance().setCampaign(params.campaignId);
        }
        ScenarioSelectionPage.getInstance().show();
        // The player will start a mission next. If this fetch fails, the start of the mission tries again.
        void Router.loadMissionCode_(params?.campaignId).catch(() => {});
        break;
      case 'sandbox':
        // Sandbox mode
        Header.getInstance().makeSmall(true);
        this.whenLoaded_({ title: 'Free Play', imageUrl: 'sandbox.jpg' }, undefined, (runtime) => {
          runtime.ScenarioManager.getInstance().scenario = 'sandbox';
          runtime.SandboxPage.create(options);
          runtime.SandboxPage.getInstance().show();
        });
        break;
      case 'scenario':
        // Scenario simulation
        Header.getInstance().makeSmall(true);
        Footer.getInstance().makeSmall(true);
        if (params?.scenarioId) {
          const id = params.scenarioId;
          const card = SCENARIOS.find((s) => s.id === id);
          if (!card) throw new Error(`Scenario ${id} not found`);
          this.whenLoaded_(card, CampaignManager.getInstance().getCampaignForScenario(id)?.id, (runtime) => {
            if (!this.chooseMission_(runtime, card)) return;
            this.startScenario_(runtime, options);
          });
        }
        break;
      case 'experiment': {
        Header.getInstance().makeSmall(true);
        Footer.getInstance().makeSmall(true);
        const rev = Number.parseInt(new URLSearchParams(globalThis.location.search).get('rev') ?? '', 10);
        this.whenLoaded_({ title: 'Experiment', imageUrl: 'sandbox.jpg' }, undefined, (runtime) =>
          runtime.ExperimentPage.getInstance().show({
            code: decodeExperimentCode(params?.experimentCode),
            revision: Number.isFinite(rev) ? rev : undefined,
            confirmed: options.experimentConfirmed === true,
          })
        );
        break;
      }
      case 'mission-control':
        // Mission Control interface
        Header.getInstance().makeSmall(true);
        Footer.getInstance().makeSmall(true);
        this.whenLoaded_({ title: 'Mission Control', imageUrl: 'sandbox.jpg' }, undefined, (runtime) => {
          runtime.MissionControlPage.create();
          runtime.MissionControlPage.getInstance().show();
        });
        break;
    }

    // Reset navigation options after use
    this.finishStartup_();
    this.navigationOptions_ = {};
  }

  /** Everything a mission needs before it is built. The menu before a campaign is chosen must not ask for any of it. */
  private static async loadMissionCode_(campaignId?: string): Promise<MissionRuntime> {
    const [runtime] = await Promise.all([loadMissionRuntime(), PluginManager.getInstance().loadMissionPlugins(), campaignId && loadCampaign(campaignId)]);
    return runtime;
  }

  /** Run `open` when the mission code and the campaign are here: at once if they are, else behind a loading screen. */
  private whenLoaded_(card: Pick<ScenarioData, 'title' | 'imageUrl' | 'dialogClips'>, campaignId: string | undefined, open: (runtime: MissionRuntime) => void): void {
    const ready = missionRuntime();
    if (ready && PluginManager.getInstance().isMissionReady && (!campaignId || isCampaignLoaded(campaignId))) {
      open(ready);
      return;
    }
    const generation = this.routeGeneration_;
    const back = /^\/campaigns\/[^/]+/u.exec(globalThis.location.pathname)?.[0] ?? '/';
    this.tleScreen_ = new MissionLoadingScreen(card, () => this.navigate(back));
    const screen = this.tleScreen_;
    const load = (): void => {
      screen.setStatus('Downloading the mission…');
      Router.loadMissionCode_(campaignId).then(
        (runtime) => {
          // The player left this route while the code downloaded
          if (generation !== this.routeGeneration_) return;
          screen.dispose();
          this.tleScreen_ = null;
          open(runtime);
        },
        (error: unknown) => {
          if (generation !== this.routeGeneration_) return;
          console.error('Mission code load failed:', error);
          screen.fail('Could not download this mission. Check your connection and retry.', load);
        }
      );
    };
    load();
  }

  /** False when the mission has a frequency conflict that its author did not list. The player gets a message, not an empty page. */
  private chooseMission_(runtime: MissionRuntime, card: Pick<ScenarioData, 'id' | 'title' | 'imageUrl' | 'dialogClips'>): boolean {
    try {
      runtime.ScenarioManager.getInstance().scenario = card.id;
      return true;
    } catch (error) {
      // By name: the class is in the mission code, which this file does not import
      if (!(error instanceof Error) || error.name !== 'SpectrumConflictError') throw error;
      console.error(error.message);
      const back = /^\/campaigns\/[^/]+/u.exec(globalThis.location.pathname)?.[0] ?? '/';
      this.tleScreen_ = new MissionLoadingScreen(card, () => this.navigate(back));
      this.tleScreen_.fail('This mission has a frequency conflict and cannot start. The browser console names the signals.');
      return false;
    }
  }

  /** Download the constellation TLE sets, then build the mission page; Retry repeats this with the same options. */
  private loadTleSets_(runtime: MissionRuntime, constellations: NonNullable<SimulationSettings['constellations']>, options: NavigationOptions, returnPath: string): void {
    const generation = this.routeGeneration_;
    const screen = this.tleScreen_;
    runtime.ensureTleSets(constellations, runtime.loadTleSet).then(
      () => {
        // The player left this route while the sets downloaded: do not build a page for it
        if (generation !== this.routeGeneration_) return;
        // The mission page raises its own loading screen; drop this one first so only one shows
        screen?.dispose();
        this.tleScreen_ = null;
        runtime.MissionControlPage.create(options);
        runtime.MissionControlPage.getInstance().show();
      },
      (error: unknown) => {
        if (generation !== this.routeGeneration_) return;
        console.error('TLE set load failed:', error);
        screen?.fail('Could not download the satellite data for this mission. Check your connection and retry.', () => {
          this.routeGeneration_++;
          screen.setStatus('Downloading satellite data…');
          this.loadTleSets_(runtime, constellations, options, returnPath);
        });
      }
    );
  }

  private finishStartup_(): void {
    const screen = document.getElementById('startup-screen');
    if (!screen) return;
    // The first route has now sized the shell and mounted its loading/page UI.
    requestAnimationFrame(() => screen.remove());
  }

  /** `/experiment` or `/experiment/<code>` */
  static readonly EXPERIMENT_ROUTE = /^\/experiment(?:\/([^/]+))?\/?$/u;

  private static experimentQueryCode_(): string | null {
    return new URLSearchParams(globalThis.location.search).get('experiment')?.trim() || null;
  }

  private static experimentPathFromQuery_(): string {
    const params = new URLSearchParams(globalThis.location.search);
    const code = params.get('experiment')?.trim() ?? '';
    const rev = params.get('rev');

    return `/experiment/${encodeURIComponent(code)}${rev ? `?rev=${encodeURIComponent(rev)}` : ''}`;
  }

  getCurrentPath(): string {
    return this.currentPath;
  }

  static destroy(): void {
    Router.instance = null;
  }
}
