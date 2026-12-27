import { isLocalDevServer } from '@app/campaigns/frontline/frontline-gate';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { contactUrl, feedbackEntry } from '@app/feedback/feedback-entry';
import { ERROR_REPORTS_LIVE, errorReportsOn, setErrorReports } from '@app/logging/error-reporter';
import { missionRuntime } from '@app/mission-runtime';
import { endTour, isRoomStanding, startTour } from '@app/onboarding/controls-tour';
import { adoptFromAccount, hasSeen, isFirstRunAllowed, saveToAccount, setSeen } from '@app/onboarding/first-run';
import { SHORTCUTS } from '@app/onboarding/shortcuts';
import { setupFullscreenButton } from '@app/pages/layout/header/fullscreen-button';
import { selectionText } from '@app/pages/selection-browser';
import { minimalHudShown } from '@app/presentation/minimal-hud/minimal-hud-policy';
import { guardTab } from '@app/presentation/tab-guard';
import { markVersionSeen, notesSince, RELEASE_NOTES, type ReleaseNotes, renderNotes, unseenNotes } from '@app/release-notes/whats-new';
import { Router } from '@app/router';
import { SimClock } from '@app/simulation/sim-clock';
import { AudioPreferences, type VolumeChannel } from '@app/sound/audio-preferences';
import { achievementToast } from '@app/user-account/achievement-toast';
import { Auth } from '@app/user-account/auth';
import { getUserDataService } from '@app/user-account/user-data-service';
import { legalLink, PRIVACY_URL, TERMS_URL } from '@app/utils/legal-links';
import { displayPreferences, LOOK_SPEED, type Quality3d, type TextSize } from './display-preferences';
import { displayViewport, type GameResolution } from './display-viewport';
import { setMenuPause } from './menu-pause';
import './game-menu.css';

type Screen = 'pause' | 'settings' | 'restart' | 'return' | 'setup' | 'shortcuts' | 'whats-new';
const CHANNELS: [VolumeChannel, string][] = [
  ['master', 'Master'],
  ['voice', 'Voice'],
  ['equipment', 'Equipment'],
  ['ambience', 'Ambience'],
  ['music', 'Music'],
  ['ui', 'Interface'],
];

const CREDITS_LINK = '<a class="game-menu-link" href="/credits.txt" target="_blank" rel="noopener">Credits and licenses<small>Opens in a new tab.</small></a>';
const LEGAL_LINKS = `<p class="game-menu-legal">${legalLink(TERMS_URL, 'Terms of service')} ${legalLink(PRIVACY_URL, 'Privacy')}</p>`;

const versionLine = (): string => `<p class="game-menu-note" id="game-menu-version">Version ${__APP_VERSION__}, build ${__GIT_COMMIT_SHA__}</p>`;

/** For missions whose brief is an object in the scene: the page about this mission on the docs site */
const docsLink = (url: string | undefined): string =>
  url
    ? `<a class="game-menu-link" data-docs-link href="${selectionText(url)}" target="_blank" rel="noopener noreferrer">Mission guide<small>Opens in a new tab. Your mission stays paused here.</small></a>`
    : '';

/** Native modal dialog makes the underlying mission inert and contains keyboard focus. */
export class GameMenu {
  private static instance_: GameMenu;
  private dialog_: HTMLDialogElement | null = null;
  private screen_: Screen = 'pause';
  private settingsFromPause_ = false;
  private busy_ = false;
  private initialized_ = false;
  private returnFocus_: HTMLElement | null = null;
  private cleanup_: (() => void) | null = null;
  /** Set when the player resumes while the window still lacks focus; stops blur from re-pausing until focus returns. */
  private blurPauseSuppressed_ = false;
  /** The setup ended with its own button, so the controls tour follows */
  private isTourNext_ = false;
  /** True while the field report is open from the pause menu: the menu is put away but still holds the pause. */
  private reporting_ = false;

  /** Notes of the versions since the last visit, until the player has seen them */
  private unseen_: ReleaseNotes[] = [];
  private notes_: readonly ReleaseNotes[] = [];

  static getInstance(): GameMenu {
    return (this.instance_ ??= new GameMenu());
  }

  initialize(): void {
    if (this.initialized_) return;
    this.initialized_ = true;
    displayPreferences.apply();
    window.addEventListener('keydown', (event) => {
      // Window bubbling runs after the document's popover/brief handlers.
      if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || this.dialog_?.open || (!this.inMission_() && !this.inSelection_())) return;
      if ([...document.querySelectorAll<HTMLElement>('.modal, dialog[open]')].some((el) => el.getClientRects().length > 0)) return;
      event.preventDefault();
      this.openMenu();
    });
    guardTab(() => this.inMission_());
    window.addEventListener('keydown', (event) => {
      if (event.key !== '?' || event.repeat || event.defaultPrevented || this.dialog_?.open || (!this.inMission_() && !this.inSelection_())) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
      event.preventDefault();
      this.openShortcuts();
    });
    window.addEventListener('blur', () => {
      // Focusing an embedded brief can blur the window while the page still has focus.
      if (!document.hasFocus() && !this.dialog_?.open && !this.blurPauseSuppressed_) this.openPause();
    });
    window.addEventListener('focus', () => {
      this.blurPauseSuppressed_ = false;
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && !this.dialog_?.open) this.openPause();
    });
    const subscribe = (bus: EventBus): void => {
      bus.on(Events.ROUTE_CHANGED, () => {
        this.close_();
        this.offerWhatsNew_();
      });
    };
    subscribe(EventBus.getInstance());
    EventBus.getInstance().on(Events.ROUTE_CHANGED, () => endTour());
    EventBus.onRecreate(subscribe);
    if (isFirstRunAllowed()) {
      this.unseen_ = unseenNotes(__APP_VERSION__);
      if (!this.unseen_.length) markVersionSeen(__APP_VERSION__);
      this.offerWhatsNew_();
    }
  }

  /** Once after an update, on a selection page: a mission is never interrupted for it */
  private offerWhatsNew_(): void {
    if (!this.unseen_.length || !this.inSelection_() || this.dialog_?.open) return;
    this.notes_ = this.unseen_;
    this.unseen_ = [];
    markVersionSeen(__APP_VERSION__);
    this.settingsFromPause_ = false;
    this.open_('whats-new');
  }

  /** The local server also shows notes of a version that is not out yet, so that their text can be read */
  private static menuNotes_(): readonly ReleaseNotes[] {
    return isLocalDevServer() ? RELEASE_NOTES : notesSince('0.0.0', __APP_VERSION__);
  }

  private openWhatsNew_(): void {
    this.settingsFromPause_ = !!this.dialog_?.open;
    this.notes_ = GameMenu.menuNotes_();
    this.open_('whats-new');
  }

  private inMission_(): boolean {
    return /^\/campaigns\/[^/]+\/scenarios\/[^/]+$/u.test(location.pathname) && !!missionRuntime()?.SimulationManager.hasInstance() && !SimClock.isPaused('loading');
  }

  private inSelection_(): boolean {
    return location.pathname === '/' || /^\/campaigns\/[^/]+$/u.test(location.pathname);
  }

  openMenu(): void {
    if (this.reporting_) return;
    if (/^\/experiment(\/|$)/u.test(location.pathname)) {
      // An experiment session has no mission to pause, restart or leave: the watch's Pause opens only the sound and display settings
      this.openSettings();

      return;
    }
    if (!this.inMission_() && !this.inSelection_()) return;
    this.settingsFromPause_ = true;
    this.open_('pause');
  }

  openPause(): void {
    if (this.reporting_ || !this.inMission_()) return;
    this.settingsFromPause_ = true;
    this.open_('pause');
  }

  openShortcuts(): void {
    this.settingsFromPause_ = !!this.dialog_?.open;
    this.open_('shortcuts');
  }

  openSetup(): void {
    this.settingsFromPause_ = false;
    this.isTourNext_ = false;
    this.open_('setup');
  }

  /** On arrival in a station room: the setup the first time, then the controls tour */
  offerFirstRun(): void {
    if (!isFirstRunAllowed() || this.dialog_?.open) return;
    if (!hasSeen('setup')) this.openSetup();
    else if (!hasSeen('tour')) startTour();
  }

  /** The first sign-in shows the setup, unless the account has been through it on another device */
  async offerOnSignIn(): Promise<void> {
    if (!isFirstRunAllowed() || hasSeen('setup') || (await adoptFromAccount())) return;
    if (this.inSelection_() && !this.dialog_?.open) this.openSetup();
  }

  private endSetup_(): void {
    const isFirst = !hasSeen('setup');
    setSeen('setup');
    void saveToAccount();
    // Closed without the button: skipped, both of them
    if (!this.isTourNext_) {
      if (isFirst) setSeen('tour');

      return;
    }
    setSeen('tour', false);
    startTour();
  }

  openSettings(): void {
    this.settingsFromPause_ = !!this.dialog_?.open;
    this.open_('settings');
  }

  private open_(screen: Screen): void {
    if (!this.dialog_) {
      this.dialog_ = document.createElement('dialog');
      this.dialog_.id = 'game-menu';
      this.dialog_.className = 'game-menu';
      this.dialog_.setAttribute('aria-labelledby', 'game-menu-title');
      this.dialog_.addEventListener('keydown', (event) => event.stopPropagation());
      this.dialog_.addEventListener('cancel', (event) => {
        event.preventDefault();
        this.back_();
      });
      document.body.append(this.dialog_);
    }
    if (!this.dialog_.open) {
      this.returnFocus_ = document.activeElement as HTMLElement | null;
      setMenuPause('game-menu', true);
      this.dialog_.showModal();
    }
    this.render_(screen);
  }

  private close_(): void {
    this.cleanup_?.();
    this.cleanup_ = null;
    const wasOpen = !!this.dialog_?.open;
    const screen = this.screen_;
    if (this.reporting_) {
      // The route changed under an open field report: drop the menu's hold; the form keeps its own.
      this.reporting_ = false;
      setMenuPause('game-menu', false);
      return;
    }
    if (!this.dialog_?.open) return;
    this.dialog_.close();
    // Every close path (Resume, Escape, confirms) refocuses the brief; in an unfocused window that emits blur again.
    this.blurPauseSuppressed_ = !document.hasFocus();
    setMenuPause('game-menu', false);
    if (this.returnFocus_?.isConnected) this.returnFocus_.focus({ preventScroll: true });
    if (wasOpen && screen === 'setup') this.endSetup_();
    else if (wasOpen && screen === 'settings') void saveToAccount();
  }

  private back_(): void {
    if (this.busy_) return;
    const isAlone = this.screen_ === 'setup' || ((this.screen_ === 'settings' || this.screen_ === 'shortcuts' || this.screen_ === 'whats-new') && !this.settingsFromPause_);
    if (this.screen_ === 'settings') void saveToAccount();
    if (this.screen_ !== 'pause' && !isAlone) this.render_('pause');
    else this.close_();
  }

  private render_(screen: Screen): void {
    this.cleanup_?.();
    this.cleanup_ = null;
    this.screen_ = screen;
    const mission = this.inMission_() ? missionRuntime()?.ScenarioManager.getInstance().data : null;
    const selectionMenu = screen === 'pause' && !mission;
    const title =
      screen === 'pause'
        ? mission
          ? 'Mission paused'
          : 'Game menu'
        : screen === 'settings'
          ? 'Settings'
          : screen === 'setup'
            ? 'Set up your game'
            : screen === 'shortcuts'
              ? 'Keyboard shortcuts'
              : screen === 'whats-new'
                ? 'What’s new'
                : screen === 'restart'
                  ? 'Restart mission?'
                  : 'Return to missions?';
    const body =
      screen === 'settings'
        ? this.settingsHtml_()
        : screen === 'setup'
          ? this.setupHtml_()
          : screen === 'shortcuts'
            ? this.shortcutsHtml_()
            : screen === 'whats-new'
              ? `${renderNotes(this.notes_, __APP_VERSION__)}<div class="game-menu-actions"><button data-action="back" class="game-menu-primary" autofocus>Continue</button></div>`
              : screen === 'pause'
                ? selectionMenu
                  ? `<nav class="game-menu-actions" aria-label="Game menu"><button data-action="resume" class="game-menu-primary" autofocus>Continue browsing</button><button data-action="settings">Settings</button><button data-action="shortcuts">Keyboard shortcuts</button><button data-action="setup">Setup and controls tour</button>${GameMenu.menuNotes_().length ? '<button data-action="whats-new">What’s new</button>' : ''}${CREDITS_LINK}${LEGAL_LINKS}<a class="game-menu-quit" href="https://signalrange.space/" rel="noreferrer" referrerpolicy="no-referrer">Quit game</a></nav>${versionLine()}`
                  : `<p class="game-menu-mission">${selectionText(mission?.title ?? 'Mission')}</p><p class="game-menu-note">Simulation and dialogue paused.</p>
        <nav class="game-menu-actions" aria-label="Pause menu"><button data-action="resume" class="game-menu-primary" autofocus>Resume mission</button><button data-action="settings">Settings</button><button data-action="shortcuts">Keyboard shortcuts</button><button data-action="setup">Setup and controls tour</button><button data-action="restart">Restart mission</button><button data-action="return">Return to missions</button>${docsLink(mission?.settings?.docsUrl)}${this.reportHtml_(mission)}${CREDITS_LINK}${LEGAL_LINKS}</nav>${this.quickHtml_(mission !== null)}${versionLine()}`
                : `<p class="game-menu-mission">${selectionText(mission?.title ?? 'Mission')}</p><p>${screen === 'restart' ? 'Start this mission from the beginning. This replaces its checkpoint and current run progress; completed mission status is preserved.' : 'Return to mission selection. Your last saved checkpoint will be available to continue.'}</p><p id="game-menu-save-note" class="game-menu-note"></p>
        <div class="game-menu-actions"><button data-action="confirm" class="game-menu-primary">${screen === 'restart' ? 'Restart mission' : 'Save and return'}</button><button data-action="back">Keep playing</button></div>`;
    this.dialog_!.innerHTML =
      `<header class="game-menu-heading"><div><span class="game-menu-eyebrow">SignalRange</span><h1 id="game-menu-title">${title}</h1></div><button data-action="back" class="game-menu-close" aria-label="${selectionMenu ? 'Continue browsing' : screen === 'pause' ? 'Resume mission' : 'Back'}">&#215;</button></header><div class="game-menu-body">${body}<p id="game-menu-status" role="status"></p></div><footer class="game-menu-footer"><span>${screen === 'settings' || screen === 'setup' ? 'Changes saved on this device' : mission ? 'Mission control' : location.pathname === '/' ? 'Campaign selection' : 'Mission selection'}</span><button data-action="back">${selectionMenu ? 'Esc / Back' : screen === 'pause' ? 'Esc / Resume' : 'Back'}</button></footer>`;
    this.dialog_!.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((button) => {
      button.onclick = () => {
        switch (button.dataset.action) {
          case 'resume':
            this.close_();
            break;
          case 'back':
            this.back_();
            break;
          case 'settings':
            this.openSettings();
            break;
          case 'shortcuts':
            this.openShortcuts();
            break;
          case 'whats-new':
            this.openWhatsNew_();
            break;
          case 'setup':
            this.openSetup();
            break;
          case 'setup-done':
            this.isTourNext_ = true;
            this.close_();
            break;
          case 'restart':
            this.render_('restart');
            break;
          case 'return':
            this.render_('return');
            void this.describeReturn_();
            break;
          case 'report':
            this.report_();
            break;
          case 'confirm':
            void this.confirm_();
            break;
        }
      };
    });
    if (screen === 'settings' || screen === 'setup') this.bindSettings_();
    if (screen === 'pause') this.bindQuick_();
    this.dialog_!.querySelector<HTMLElement>('[autofocus], .game-menu-body button, input')?.focus({ preventScroll: this.screen_ === 'whats-new' });
  }

  /**
   * Players report from inside the mission so they never have to leave it. With the in-game form available the
   * entry opens it; otherwise it is a link to the contact page with this mission already filled in.
   */
  private reportHtml_(mission: { title?: string; number?: number } | null): string {
    if (feedbackEntry()?.available()) return '<button data-action="report">Report a problem</button>';
    const scenario = [mission?.number ? `Scenario ${mission.number}` : '', mission?.title ?? ''].filter(Boolean).join(' - ');
    const href = contactUrl({ campaign: location.pathname.split('/')[2], scenario, build: `v${__APP_VERSION__} | ${__GIT_COMMIT_SHA__}` });

    return `<a class="game-menu-link" data-report-link href="${selectionText(href)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" aria-label="Report a problem (opens the contact page in a new tab; your mission stays paused here)">Report a problem<small>Opens the contact page in a new tab. Your mission stays paused here.</small></a>`;
  }

  /** Puts the menu away so the capture shows the mission, keeps the pause, and comes back when the form closes. */
  private report_(): void {
    const entry = feedbackEntry();
    if (!entry?.available() || !this.dialog_?.open) return;
    this.cleanup_?.();
    this.cleanup_ = null;
    this.reporting_ = true;
    this.dialog_.close();
    entry.open(() => {
      if (!this.reporting_) return;
      this.reporting_ = false;
      if (!this.inMission_()) {
        setMenuPause('game-menu', false);
        return;
      }
      const returnFocus = this.returnFocus_;
      this.open_('pause');
      this.returnFocus_ = returnFocus;
    });
  }

  /**
   * The field HUD hides the site header, so its sound and fullscreen switches live here, on the pause screen.
   * Other campaigns keep them in the header.
   */
  private quickHtml_(inMission: boolean): string {
    if (!inMission || !minimalHudShown()) return '';
    const prefs = AudioPreferences.getInstance();

    return `<div class="game-menu-quick" role="group" aria-label="Sound and screen"><button type="button" data-quick="sfx" aria-pressed="${prefs.sfxEnabled}">Equipment sounds</button><button type="button" data-quick="ambience" aria-pressed="${prefs.ambienceEnabled}">Ambience</button><button type="button" id="game-menu-fullscreen">Fullscreen</button><span id="game-menu-fullscreen-status" class="visually-hidden" role="status"></span></div>`;
  }

  private bindQuick_(): void {
    const root = this.dialog_!;
    const fullscreen = root.querySelector<HTMLButtonElement>('#game-menu-fullscreen');
    if (!fullscreen) return;
    const audio = AudioPreferences.getInstance();
    root.querySelectorAll<HTMLButtonElement>('[data-quick]').forEach((button) => {
      button.onclick = () => {
        const sfx = button.dataset.quick === 'sfx';
        const on = !(sfx ? audio.sfxEnabled : audio.ambienceEnabled);
        audio.set(sfx ? { sfx: on } : { ambience: on });
        button.setAttribute('aria-pressed', String(on));
      };
    });
    this.cleanup_ = setupFullscreenButton(fullscreen, root.querySelector('#game-menu-fullscreen-status')!);
  }

  private setupHtml_(): string {
    const tour = isRoomStanding() ? 'Continue to the controls tour' : 'Done';

    return `<p>Set the sound, the text size, the motion and the colors. You can change them later in Settings. The controls tour takes about two minutes and starts in a station room.</p>
      <div class="game-menu-actions"><button data-action="setup-done" class="game-menu-primary">${tour}</button><button data-action="back">Skip</button></div>${this.settingsHtml_()}`;
  }

  private shortcutsHtml_(): string {
    return SHORTCUTS.map(
      ({ group, keys }) =>
        `<section class="game-settings-section"><h2>${group}</h2><dl class="game-shortcuts">${keys.map(([key, does]) => `<dt><kbd>${key}</kbd></dt><dd>${does}</dd>`).join('')}</dl></section>`
    ).join('');
  }

  private settingsHtml_(): string {
    const prefs = AudioPreferences.getInstance().prefs;
    return `<section class="game-settings-section"><h2>Audio</h2>${CHANNELS.map(([channel, label]) => `<label class="game-setting" for="setting-${channel}"><span>${label}</span><input type="range" id="setting-${channel}" data-channel="${channel}" min="0" max="100" step="1" value="${Math.round(prefs[`${channel}Volume`] * 100)}"/><output for="setting-${channel}">${Math.round(prefs[`${channel}Volume`] * 100)}%</output></label>`).join('')}
      <label class="game-setting-toggle"><input id="setting-sfx" type="checkbox" ${prefs.sfx ? 'checked' : ''}/>Enable equipment and interface sounds</label><label class="game-setting-toggle"><input id="setting-ambience-enabled" type="checkbox" ${prefs.ambience ? 'checked' : ''}/>Enable room ambience</label></section>
      <section class="game-settings-section"><h2>Display & accessibility</h2><label class="game-setting-select" for="setting-resolution"><span>Game resolution</span><select id="setting-resolution" aria-describedby="setting-resolution-note"><option value="native">Native (automatic)</option><option value="1440p">2560 × 1440 (1440p)</option><option value="1080p">1920 × 1080 (1080p)</option></select></label><p id="setting-resolution-note" class="game-menu-note">Scales the interface to fill your window without changing your monitor resolution. Adapts to smaller windows; ultrawide screens keep their extra width.</p><p id="setting-resolution-status" class="game-menu-note" role="status"></p><label class="game-setting-select" for="setting-quality3d"><span>3D quality</span><select id="setting-quality3d" aria-describedby="setting-quality3d-note"><option value="auto">Automatic</option><option value="high">High</option><option value="low">Low</option></select></label><p id="setting-quality3d-note" class="game-menu-note">Automatic turns effects off to keep 60 pictures a second. High keeps every effect and may be slower. Choose Low if 3D places still stutter.</p><label class="game-setting-select" for="setting-text"><span>Reading text</span><select id="setting-text"><option value="standard">Standard</option><option value="large">Large</option><option value="largest">Largest</option></select></label><p class="game-menu-note">Adjusts dialogue, objective text, and mission descriptions.</p><label class="game-setting-toggle"><input id="setting-motion" type="checkbox"/>Reduce motion</label><p class="game-menu-note">Your system's reduced motion preference is also respected.</p>
      <label class="game-setting-select" for="setting-colors"><span>Status colors</span><select id="setting-colors" aria-describedby="setting-colors-note"><option value="standard">Standard</option><option value="safe">Color-vision safe</option></select></label><p id="setting-colors-note" class="game-menu-note">Safe colors for red-green color blindness. Each lamp state also gets its own shape.</p>
      <label class="game-setting-select" for="setting-look"><span>Look around</span><select id="setting-look" aria-describedby="setting-look-note"><option value="free">Free look</option><option value="drag">Drag</option></select></label><p id="setting-look-note" class="game-menu-note">Used in field missions. Free look turns your head with the mouse after a click on the scene; Escape gives the cursor back. A touch screen always drags.</p>
      <label class="game-setting" for="setting-look-speed"><span>Look speed</span><input type="range" id="setting-look-speed" min="${LOOK_SPEED.min}" max="${LOOK_SPEED.max}" step="${LOOK_SPEED.step}" value="${displayPreferences.prefs.lookSpeed}"/><output for="setting-look-speed">${Math.round(displayPreferences.prefs.lookSpeed * 100)}%</output></label><label class="game-setting-toggle"><input id="setting-look-invert" type="checkbox"/>Invert up and down</label>
      <label class="game-setting-select" for="setting-achievements"><span>Achievement notifications</span><select id="setting-achievements"><option value="compact">Compact (Steam-style)</option><option value="card">Detailed card</option></select></label><button id="setting-fullscreen" type="button">Toggle fullscreen</button><span id="setting-fullscreen-status" role="status"></span></section>${this.errorReportsHtml_()}`;
  }

  private errorReportsHtml_(): string {
    if (!ERROR_REPORTS_LIVE) return '';

    return `<section class="game-settings-section"><h2>Privacy</h2>
      <label class="game-setting-toggle"><input id="setting-error-reports" type="checkbox" aria-describedby="setting-error-reports-note" ${errorReportsOn() ? 'checked' : ''}/>Send crash reports</label>
      <p id="setting-error-reports-note" class="game-menu-note">When the game has an error, it sends the error, the game version and the mission. It does not send your name, your email or anything you typed.</p></section>`;
  }

  private bindSettings_(): void {
    const root = this.dialog_!;
    const audio = AudioPreferences.getInstance();
    root.querySelectorAll<HTMLInputElement>('[data-channel]').forEach((input) => {
      input.oninput = () => {
        const channel = input.dataset.channel as VolumeChannel;
        audio.set({ [`${channel}Volume`]: Number(input.value) / 100 });
        input.nextElementSibling!.textContent = `${input.value}%`;
      };
    });
    const errorReports = root.querySelector<HTMLInputElement>('#setting-error-reports');
    if (errorReports) errorReports.onchange = () => setErrorReports(errorReports.checked);
    root.querySelector<HTMLInputElement>('#setting-sfx')!.onchange = (e) => audio.set({ sfx: (e.target as HTMLInputElement).checked });
    root.querySelector<HTMLInputElement>('#setting-ambience-enabled')!.onchange = (e) => audio.set({ ambience: (e.target as HTMLInputElement).checked });
    const size = root.querySelector<HTMLSelectElement>('#setting-text')!;
    const resolution = root.querySelector<HTMLSelectElement>('#setting-resolution')!;
    resolution.value = displayPreferences.prefs.resolution;
    resolution.onchange = () => displayPreferences.set({ resolution: resolution.value as GameResolution });
    const quality3d = root.querySelector<HTMLSelectElement>('#setting-quality3d')!;
    quality3d.value = displayPreferences.prefs.quality3d;
    quality3d.onchange = () => displayPreferences.set({ quality3d: quality3d.value as Quality3d });
    const syncResolution = (): void => {
      const viewport = displayViewport();
      root.querySelector('#setting-resolution-status')!.textContent = `Current layout: ${Math.round(viewport.width)} × ${Math.round(viewport.height)}`;
    };
    syncResolution();
    window.addEventListener('game-display-change', syncResolution);
    size.value = displayPreferences.prefs.textSize;
    size.onchange = () => displayPreferences.set({ textSize: size.value as TextSize });
    const motion = root.querySelector<HTMLInputElement>('#setting-motion')!;
    motion.checked = displayPreferences.prefs.reducedMotion;
    motion.onchange = () => displayPreferences.set({ reducedMotion: motion.checked });
    const colors = root.querySelector<HTMLSelectElement>('#setting-colors')!;
    colors.value = displayPreferences.prefs.colorVision;
    colors.onchange = () => displayPreferences.set({ colorVision: colors.value === 'safe' ? 'safe' : 'standard' });
    const look = root.querySelector<HTMLSelectElement>('#setting-look')!;
    look.value = displayPreferences.prefs.lookAround;
    look.onchange = () => displayPreferences.set({ lookAround: look.value === 'drag' ? 'drag' : 'free' });
    const lookSpeed = root.querySelector<HTMLInputElement>('#setting-look-speed')!;
    lookSpeed.oninput = () => {
      displayPreferences.set({ lookSpeed: Number(lookSpeed.value) });
      lookSpeed.nextElementSibling!.textContent = `${Math.round(Number(lookSpeed.value) * 100)}%`;
    };
    const invert = root.querySelector<HTMLInputElement>('#setting-look-invert')!;
    invert.checked = displayPreferences.prefs.invertLook;
    invert.onchange = () => displayPreferences.set({ invertLook: invert.checked });
    const style = root.querySelector<HTMLSelectElement>('#setting-achievements')!;
    style.value = achievementToast.style;
    style.onchange = () => achievementToast.setStyle(style.value === 'card' ? 'card' : 'compact');
    const button = root.querySelector<HTMLButtonElement>('#setting-fullscreen')!;
    const cleanupFullscreen = setupFullscreenButton(button, root.querySelector('#setting-fullscreen-status')!);
    this.cleanup_ = () => {
      cleanupFullscreen();
      window.removeEventListener('game-display-change', syncResolution);
    };
  }

  private async describeReturn_(): Promise<void> {
    const session = await Auth.getSession();
    if (this.screen_ !== 'return' || !this.dialog_?.open) return;
    this.dialog_.querySelector('#game-menu-save-note')!.textContent = session
      ? 'Your current position will be saved before leaving.'
      : 'Guest session: progress cannot be saved. Sign in from the header to keep this run.';
    this.dialog_.querySelector('[data-action="confirm"]')!.textContent = session ? 'Save and return' : 'Leave without saving';
  }

  private async confirm_(): Promise<void> {
    if (this.busy_) return;
    this.busy_ = true;
    this.dialog_!.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
      button.disabled = true;
    });
    const status = this.dialog_!.querySelector<HTMLElement>('#game-menu-status')!;
    status.textContent = this.screen_ === 'restart' ? 'Preparing mission…' : 'Saving checkpoint…';
    try {
      const runtime = missionRuntime();
      if (!runtime) throw new Error('No mission is running');
      const mission = runtime.ScenarioManager.getInstance().data;
      const campaignPath = location.pathname.split('/scenarios/')[0];
      const signedIn = !!(await Auth.getSession());
      if (this.screen_ === 'restart') {
        await runtime.SimulationManager.getInstance().progressSaveManager.waitForPendingSave();
        if (signedIn) {
          await getUserDataService().deleteCheckpoint(mission.id);
          await getUserDataService().resetScenarioForReplay(mission.id);
        }
        await runtime.clearPersistedStore();
        this.close_();
        // The old run's plant may still be outside the tent. Tear it down now so a stray tab or
        // asset event during the navigation cannot raise the "You are outside" confirm.
        runtime.PhysicalPlantService.destroy();
        runtime.HamStationService.destroy();
        Router.getInstance().navigate(`${campaignPath}/scenarios/${mission.id}`, { forceReplay: true });
      } else {
        if (signedIn) {
          await runtime.SimulationManager.getInstance().progressSaveManager.saveCheckpoint();
          await getUserDataService().updateScenarioProgress(mission.id, { lastPlayed: new Date().toISOString(), scenarioNumber: mission.number });
        }
        this.close_();
        Router.getInstance().navigate(campaignPath);
      }
    } catch {
      status.textContent = 'Could not finish this action. Your mission remains paused. Please try again.';
    } finally {
      this.busy_ = false;
      this.dialog_!.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
        button.disabled = false;
      });
    }
  }
}
