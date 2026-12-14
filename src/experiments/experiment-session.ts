/**
 * @file experiment-session - One running experiment
 * @description A session owns the scenario data built for it and nothing else. Starting a session
 * (launch or reset) always builds a new scenario from the definition, so no state, persisted
 * loadout, URL override or checkpoint from earlier play can reach it. The page that hosts it
 * (src/pages/experiment-page.ts) runs MissionControlPage with `experiment` options, which skips
 * every persistence path (see the persistence audit in that page's header).
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import type { ScenarioData } from '@app/ScenarioData';
import { ScenarioManager } from '@app/scenario-manager';
import { buildExperimentScenario, resolveExperimentParams } from './experiment-scenario';
import type { ExperimentDefinition, ExperimentParams, ExperimentView } from './experiment-types';

/** Tab ids of the bench and of the SDR program in the mission-control canvas */
export const EXPERIMENT_VIEW_TABS: Readonly<Record<ExperimentView, string>> = Object.freeze({ 'sdr-receiver': 'sdr-console', bench: 'ham-station' });

/** What the hosting page offers the views inside a session (the SDR program has its own Reset and Leave) */
export interface ExperimentHost {
  reset(): void;
  leave(): void;
}

export class ExperimentSession {
  private static host_: ExperimentHost | null = null;
  private static current_: ExperimentSession | null = null;
  private static launches_ = 0;

  readonly params: ExperimentParams;
  readonly scenario: ScenarioData;
  /** Counts launches and resets in this page load; useful to tell sessions apart in logs and tests */
  readonly launchNumber: number;
  private readonly endListeners_ = new Set<() => void>();
  /**
   * Reception descriptions in the receiver ("voice clear", percent readable, quality words). Off in every new
   * session so the learner judges reception from the instrument readouts; held for this session only, so a reset
   * or a new launch starts off again.
   */
  describeReception = false;
  /** Readings the learner took in this session (a reset would discard them, so it asks first) */
  recordedCount = 0;

  private constructor(
    readonly definition: ExperimentDefinition,
    params: ExperimentParams
  ) {
    this.params = Object.freeze(resolveExperimentParams(definition, params));
    this.scenario = buildExperimentScenario(definition, this.params);
    this.launchNumber = ++ExperimentSession.launches_;
  }

  /**
   * Build a fresh session from the definition and make it the active scenario. Replaces any
   * running session. The caller (ExperimentPage) builds the mission page afterwards.
   */
  static start(definition: ExperimentDefinition, params: ExperimentParams = definition.defaultParams): ExperimentSession {
    ExperimentSession.current_?.ended_();
    const session = new ExperimentSession(definition, params);
    ScenarioManager.getInstance().loadDetachedScenario(session.scenario);
    ExperimentSession.current_ = session;

    return session;
  }

  /** The page that runs sessions registers itself so views inside a session can ask for a reset or a leave */
  static setHost(host: ExperimentHost | null): void {
    ExperimentSession.host_ = host;
  }

  static requestReset(): void {
    ExperimentSession.host_?.reset();
  }

  static requestLeave(): void {
    ExperimentSession.host_?.leave();
  }

  static current(): ExperimentSession | null {
    return ExperimentSession.current_;
  }

  static end(): void {
    ExperimentSession.current_?.ended_();
    ExperimentSession.current_ = null;
  }

  /**
   * Called once when this session ends: leaving the experiment, a reset or a new launch. Owners of
   * per-session resources (receiver audio) dispose them here. Returns an unsubscribe.
   */
  onEnd(listener: () => void): () => void {
    this.endListeners_.add(listener);

    return () => this.endListeners_.delete(listener);
  }

  private ended_(): void {
    const listeners = [...this.endListeners_];
    this.endListeners_.clear();
    for (const listener of listeners) {
      listener();
    }
  }

  /** resetPolicy 'authored': a new session from the definition, keeping the chosen variant params */
  reset(): ExperimentSession {
    return ExperimentSession.start(this.definition, this.params);
  }

  /** Show a view of the running station (the canvas must already show the ham station). */
  static showView(view: ExperimentView): void {
    EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: EXPERIMENT_VIEW_TABS[view] });
  }

  openInitialView(): void {
    ExperimentSession.showView(this.definition.initialView);
  }
}
