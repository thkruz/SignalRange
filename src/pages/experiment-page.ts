/**
 * @file experiment-page - Route `/experiment[/CODE]`: code entry, confirmation and the running session
 * @description Hosts one ExperimentSession on the normal mission-control shell with the
 * `experiment` navigation option.
 *
 * Persistence audit (what an experiment session does NOT touch):
 * - `__APP_STORE__` equipment store (sync/storage): never read, written or cleared. The mission page
 *   skips syncEquipmentWithStore(); no equipment-change listeners save to it.
 * - Checkpoints (backend and `signalrange.checkpoint.v1:*` recovery copies): no ProgressSaveManager
 *   is initialised, so there is no load, no 30 s or pagehide save, no deleteCheckpoint.
 * - Campaign progress, completion, mission records and achievements: no objectives, so no
 *   OBJECTIVE_* events, no ScenarioCompletionHandler, no completed-scenario check.
 * - Sandbox loadouts (`sandbox-loadout:*`) and `?antenna=` URL overrides: never applied, the scenario
 *   is loaded with ScenarioManager.loadDetachedScenario(), not the `scenario` setter.
 * - Campaign documents and quiz history: no working document, no quizzes.
 *
 * Lifecycle: every launch and reset tears down the mission page (which destroys the EventBus, the
 * ham station service and manager and every other singleton the page started) and builds a new
 * scenario from the definition. Leaving the route does the same through Router.hideAll().
 */

import { ExperimentCodeField } from '@app/experiments/experiment-code-field';
import { experimentRegistry } from '@app/experiments/experiment-registry';
import { ExperimentSession } from '@app/experiments/experiment-session';
import type { ExperimentDefinition, ExperimentView } from '@app/experiments/experiment-types';
import { FmReceiverAudio } from '@app/ham/audio/fm-receiver-audio';
import { HamStationService } from '@app/ham/ham-station-service';
import { experimentControls } from '@app/ham/ui/experiment-controls';
import { Body } from '@app/pages/layout/body/body';
import { MissionControlPage } from '@app/pages/mission-control/mission-control-page';
import { ImmersiveView } from '@app/presentation/immersive-view';
import { Router } from '@app/router';
import { SimulationManager } from '@app/simulation/simulation-manager';
import { AudioPreferences } from '@app/sound/audio-preferences';

export interface ExperimentRouteParams {
  /** Code from the path or query (not yet validated) */
  code?: string;
  /** Revision a companion-app link asked for */
  revision?: number;
  /** The learner already confirmed this code (launcher field): start without asking again */
  confirmed?: boolean;
}

/** Development builds only: read-only handles for scripted live checks (station state, the playing receiver audio) */
function exposeDevProbe_(): void {
  if (process.env.NODE_ENV !== 'development') {
    return;
  }
  (globalThis as unknown as Record<string, unknown>).__srExperimentProbe = {
    session: () => ExperimentSession.current(),
    manager: () => HamStationService.getInstance()?.manager ?? null,
    audio: () => FmReceiverAudio.active,
    prefs: () => AudioPreferences.getInstance(),
  };
}

export class ExperimentPage {
  private static instance_: ExperimentPage | null = null;
  private dom_: HTMLDivElement | null = null;
  private tag_: HTMLDivElement | null = null;
  private session_: ExperimentSession | null = null;

  static getInstance(): ExperimentPage {
    ExperimentPage.instance_ ??= new ExperimentPage();

    return ExperimentPage.instance_;
  }

  /** The running session, if any (hook for UI packages) */
  get session(): ExperimentSession | null {
    return this.session_;
  }

  show(params: ExperimentRouteParams = {}): void {
    if (params.code && params.confirmed) {
      const result = experimentRegistry().lookup(params.code, params.revision);
      if (result.status === 'found') {
        this.launch_(result.experiment);

        return;
      }
    }
    this.renderEntry_(params);
  }

  /** Router.hideAll(): the mission page is torn down by the router, this ends the session */
  hide(): void {
    ExperimentSession.setHost(null);
    this.session_ = null;
    ExperimentSession.end();
    this.dom_?.remove();
    this.dom_ = null;
    this.tag_?.remove();
    this.tag_ = null;
  }

  /** Rebuild the whole experiment from the authored definition (reset button hook) */
  resetExperiment(): void {
    const current = this.session_;
    if (!current) {
      return;
    }
    this.launch_(current.definition, current);
  }

  /** Leave the experiment for the campaign menu (leave button hook) */
  leaveExperiment(): void {
    ImmersiveView.closeAll();
    Router.getInstance().navigate('/');
  }

  /** Switch between the SDR program and the bench (return-to-bench hook) */
  showView(view: ExperimentView): void {
    if (this.session_) {
      ExperimentSession.showView(view);
    }
  }

  private renderEntry_(params: ExperimentRouteParams): void {
    this.dom_?.remove();
    const parent = document.getElementById(Body.containerId) ?? document.body;
    const page = document.createElement('div');
    page.id = 'experiment-page';
    page.className = 'experiment-page';
    page.innerHTML = `
      <section class="experiment-page__slip" aria-labelledby="experiment-page-title">
        <h1 id="experiment-page-title">Experiment</h1>
        <p>Type the code from your companion app. The station opens ready to use. Nothing you do here changes your campaign progress or sandbox saves.</p>
      </section>`;
    const slip = page.querySelector('section') as HTMLElement;
    const field = new ExperimentCodeField({
      expanded: true,
      initialCode: params.code,
      revision: params.revision,
      onStart: (experiment, code) => {
        // Keep the address shareable and make Back return to the entry slip
        globalThis.history.replaceState({}, '', `/experiment/${code}`);
        this.launch_(experiment);
      },
    });
    slip.append(field.element);
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'experiment-page__back';
    back.textContent = 'Back to campaigns';
    back.addEventListener('click', () => Router.getInstance().navigate('/'));
    slip.append(back);
    parent.append(page);
    this.dom_ = page;
    if (!params.code) {
      field.focus();
    }
  }

  /** Tear down whatever runs, then start a fresh session and its mission page */
  private launch_(definition: ExperimentDefinition, previous: ExperimentSession | null = null): void {
    this.dom_?.remove();
    this.dom_ = null;
    // A reset pressed inside the SDR window: put the laptop down first so the dialog does not outlive its page
    ImmersiveView.closeAll();
    ExperimentSession.setHost({ reset: () => this.resetExperiment(), leave: () => this.leaveExperiment() });
    this.tearDownMission_();

    const session = previous ? previous.reset() : ExperimentSession.start(definition);
    this.session_ = session;
    MissionControlPage.create({
      experiment: {
        onReady: () => {
          if (this.session_ !== session) {
            return;
          }
          session.openInitialView();
          this.showTag_(session);
          exposeDevProbe_();
        },
      },
    });
    MissionControlPage.getInstance()?.show();
  }

  private tearDownMission_(): void {
    this.tag_?.remove();
    this.tag_ = null;
    MissionControlPage.getInstance()?.hide();
    // Also runs when no page existed: drops a half-built simulation and every page singleton
    MissionControlPage.destroy();
    SimulationManager.destroy();
  }

  private showTag_(session: ExperimentSession): void {
    this.tag_?.remove();
    const tag = document.createElement('div');
    tag.className = 'experiment-session-tag';
    tag.setAttribute('role', 'group');
    tag.setAttribute('aria-label', 'Experiment controls');
    const title = document.createElement('span');
    title.textContent = `${session.definition.title} (${session.definition.code})`;
    const controls = experimentControls({
      className: 'experiment-session-tag__controls',
      buttonClass: 'experiment-session-tag__btn',
      resetNeedsConfirm: () => session.recordedCount > 0,
      onReset: () => this.resetExperiment(),
      onLeave: () => this.leaveExperiment(),
    });
    tag.append(title, controls);
    document.body.append(tag);
    this.tag_ = tag;
  }
}
