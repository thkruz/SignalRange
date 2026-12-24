import { BaseElement } from '@app/components/base-element';
import './modal/confirm-modal.css';
import { getEl } from '@app/engine/utils/get-el';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { Feedback } from '@app/feedback/feedback';
import { GameMenu } from '@app/game-menu/game-menu';
import { Body } from '@app/pages/layout/body/body';
import { Footer } from '@app/pages/layout/footer/footer';
import { Header } from '@app/pages/layout/header/header';
import { SandboxPage } from '@app/pages/sandbox-page';
import { ScenarioSelectionPage } from '@app/pages/scenario-selection';
import { PluginManager } from '@app/plugins/plugin-manager';
import { SimulationManager } from '@app/simulation/simulation-manager';
import { initializeUiSounds } from '@app/sound/ui-sounds';
import { installTestHook } from '@app/testing/sr-test-hook';
import { initializeAchievementNotifications } from '@app/user-account/achievement-notifications';
import { Auth } from '@app/user-account/auth';
import { selectionProgressCache } from '@app/user-account/selection-progress-cache';
import { initUserDataService } from '@app/user-account/user-data-service';
import { Router } from './router';

/**
 * Main Application Class
 * Orchestrates the entire application lifecycle
 *
 * The game loop should be in SimulationManager to allow easy clear/reset without impacting
 * the rest of the app.
 */
export class App extends BaseElement {
  private static instance_: App;
  protected html_: string = ''; // No direct HTML for App
  private readonly router = Router.getInstance();
  private static authReadyPromise_: Promise<void>;
  private feedback_: Feedback | null = null;

  private constructor() {
    super();
  }

  /**
   * Promise that resolves when auth is initialized and ready to use
   */
  static get authReady(): Promise<void> {
    return this.authReadyPromise_;
  }

  static create(): App {
    if (App.instance_) {
      throw new Error('App instance already exists.');
    }

    this.instance_ = new App();
    window.signalRange = this.instance_;
    installTestHook();

    // Initialize UserDataService with configuration from .env
    // The getAccessToken function returns the cached token synchronously
    let cachedAccessToken: string | null = null;

    // Initialize auth and cache the token - track when it's ready
    this.authReadyPromise_ = Auth.getSession().then((session) => {
      cachedAccessToken = session?.access_token || null;
      selectionProgressCache.setAccount(session?.user.id ?? null);
    });

    // Listen for auth state changes to keep token updated
    Auth.onAuthStateChange((_event, user, _profile, accessToken) => {
      cachedAccessToken = accessToken;
      selectionProgressCache.setAccount(user?.id ?? null);
      // Outside the auth callback: it must not wait on a call that needs the session
      if (user) setTimeout(() => void import('@app/game-menu/game-menu').then(({ GameMenu }) => GameMenu.getInstance().offerOnSignIn()), 1000);
    });

    initUserDataService({
      apiBaseUrl: process.env.PUBLIC_USER_API_URL || 'https://user.keeptrack.space',
      getAccessToken: () => cachedAccessToken,
      enableRetry: true,
      maxRetries: 3,
      retryDelay: 1000,
    });

    initializeAchievementNotifications();
    this.instance_.init_();

    return App.instance_;
  }

  static getInstance(): App {
    return App.instance_;
  }

  protected initDom_(): HTMLElement {
    const rootDom = getEl('root');

    // Initialize layout components
    Header.create(rootDom.id);
    Body.create(rootDom.id);
    Footer.create(rootDom.id);

    SimulationManager.getInstance();

    // Start loading plugins before the router resolves the first route: a
    // plugin may contribute routes or the antenna a sandbox loadout names.
    // The router holds those routes until PluginManager.ready settles.
    void PluginManager.getInstance().loadAll();

    // Initialize router
    this.router.init();
    GameMenu.getInstance().initialize();
    initializeUiSounds();
    this.feedback_ = new Feedback();

    return rootDom;
  }

  /** Installed plugins (for the dev menu, e2e specs, and the console). */
  get plugins(): PluginManager {
    return PluginManager.getInstance();
  }

  protected addEventListeners_(): void {
    document.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  /**
   * Trigger a sync event to notify components to save their state
   */
  sync(): void {
    EventBus.getInstance().emit(Events.SYNC);
  }

  static __resetAll__(): void {
    App.instance_?.feedback_?.dispose();
    Header['instance_'] = null;
    Body['instance_'] = null;
    Footer['instance_'] = null;
    ScenarioSelectionPage['instance_'] = null;
    SandboxPage['instance_'] = null;
    SimulationManager['instance_'] = null;
    App.instance_ = null;
  }
}
