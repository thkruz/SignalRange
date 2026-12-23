import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { ExperimentSession } from '@app/experiments/experiment-session';
import { HamStationManager } from '@app/ham/ham-station-manager';
import { HamStationService } from '@app/ham/ham-station-service';
import { SdrApp, type SdrAppOptions } from '@app/ham/ui/bench/sdr-app';
import { experimentControls } from '@app/ham/ui/experiment-controls';
import { NullSdrAudioPort, type SdrAudioPort } from '@app/ham/ui/sdr/sdr-audio-port';
import { StationSdrAudioPort } from '@app/ham/ui/sdr/station-audio-port';
import { button, h } from '@app/ham/ui/ui-kit';
import { ScenarioManager } from '@app/scenario-manager';
import { stopSimulatedEngine } from '@app/sdr/engine/engine-client';
import { SANDBOX_SCENE } from '@app/sdr/engine/sim/sandbox-scene';
import '@app/ham/ui/bench/bench.css';
import './sdr-console-tab.css';
import './ham-sdr-console-tab.css';
import { SIGNALBENCH_NAME } from '@app/sdr/app/signalbench';

/**
 * Receiver audio per experiment session. It outlives the SDR view (rebuilt on every visit from the bench) so the
 * receiver keeps playing while the learner works at the bench, and it ends with the session (reset, leave, new launch).
 */
const sessionAudio_ = new WeakMap<ExperimentSession, StationSdrAudioPort>();

/**
 * Receiver audio for a scenario with no experiment session (the Campaign 3 sandbox, `settings.hamReceiverAudio`).
 * Same lifetime rule as the session port: it outlives the SDR view and ends with the scenario (releaseScenarioReceiverAudio).
 */
let scenarioAudio_: { manager: HamStationManager; port: StationSdrAudioPort } | null = null;

/** Stop the scenario's receiver audio and close its audio context (the scenario page is leaving) */
export function releaseScenarioReceiverAudio(): void {
  scenarioAudio_?.port.dispose();
  scenarioAudio_ = null;
  // The simulated radio belongs to the scenario too; a real radio the learner started is left alone
  stopSimulatedEngine();
}

/**
 * The default bench, as a standalone manager built from the scenario's own station config: the real radio's samples are
 * attenuated by how much worse the bench's feed is than this one. Built once per scenario station.
 */
let referenceBench_: { config: unknown; manager: HamStationManager } | null = null;

function defaultBench_(): HamStationManager | null {
  const config = ScenarioManager.getInstance().settings.hamStation;
  if (!config) return null;
  if (referenceBench_?.config !== config) referenceBench_ = { config, manager: HamStationManager.createForTest(structuredClone(config)) };

  return referenceBench_.manager;
}

/** The scenario's simulated radio, when it declares one (sandbox) */
function simulatedRadioOption(): Pick<SdrAppOptions, 'simulatedRadio'> {
  const sim = ScenarioManager.getInstance().settings.hamSimulatedRadio;
  if (!sim) return {};
  if (sim.scene) {
    return { simulatedRadio: { seed: sim.seed, scene: sim.scene, antenna: { stations: sim.scene.stations, reference: () => null, realSamples: false } } };
  }
  const antenna = sim.antennaModel ? { antenna: { stations: SANDBOX_SCENE, reference: defaultBench_, realSamples: true } } : {};

  return { simulatedRadio: { seed: sim.seed, ...antenna } };
}

/** The game has no real radio. The specs of the shared hardware code open it here, never in a production build. */
function testHostOption(): Pick<SdrAppOptions, 'realRadio'> {
  const wanted = process.env.NODE_ENV !== 'production' && (window as { SR_TEST_REAL_RADIO?: boolean }).SR_TEST_REAL_RADIO === true;

  return wanted ? { realRadio: true } : {};
}

/** SignalBench workspace backed by the Technician station's actual USB receiver. */
export class HamSdrConsoleTab {
  readonly dom: HTMLElement;
  private readonly app_: SdrApp;
  private readonly sources_: HTMLElement;
  private readonly feedback_: HTMLElement;
  private laptopId_ = '';
  private sourceKey_ = '';
  private active_ = true;
  private sessionPort_: StationSdrAudioPort | null = null;

  constructor(
    private readonly manager_: HamStationManager,
    containerId: string
  ) {
    this.feedback_ = h('div', { class: 'ham-console-feedback', role: 'status', 'data-testid': 'ham-console-feedback', hidden: true });
    this.sources_ = h('div', { class: 'ham-console-sources', role: 'toolbar', 'aria-label': `${SIGNALBENCH_NAME} menu` });
    this.app_ = new SdrApp(
      {
        manager: manager_,
        journal: [],
        act: (action) => {
          const result = manager_.act(action);
          this.feedback_.textContent = result.message;
          this.feedback_.hidden = !result.message;
          const service = HamStationService.getInstance();
          if (service?.manager === manager_) service.flush();
          this.refresh_();
          return result;
        },
        feedback: (message) => {
          this.feedback_.textContent = message;
          this.feedback_.hidden = !message;
        },
      },
      { audioPort: this.createAudioPort_(), ...this.sessionOptions_(), ...simulatedRadioOption(), ...testHostOption() }
    );
    this.dom = h(
      'div',
      { class: 'sdr-console-tab ham-console', 'data-testid': 'ham-sdr-console' },
      h('div', { class: 'ham-console-window' }, this.sources_, this.app_.el),
      this.feedback_
    );
    document.getElementById(containerId)?.replaceChildren(this.dom);
    EventBus.getInstance().on(Events.HAM_STATION_UPDATED, this.refresh_);
    this.refresh_();
  }

  activate(): void {
    this.active_ = true;
    this.dom.style.display = '';
    this.refresh_();
  }

  deactivate(): void {
    this.active_ = false;
    this.dom.style.display = 'none';
  }

  dispose(): void {
    if (this.sessionPort_) {
      this.app_.detachAudioPort();
      this.sessionPort_.setOnChange(() => undefined);
      this.sessionPort_ = null;
    }
    EventBus.getInstance().off(Events.HAM_STATION_UPDATED, this.refresh_);
    this.app_.dispose();
    this.dom.remove();
  }

  /** An experiment session: descriptions off until the learner asks, and "Heard earlier" starts empty and fills from recorded readings */
  private sessionOptions_(): Pick<SdrAppOptions, 'descriptions' | 'history' | 'onRecorded'> {
    const session = ExperimentSession.current();
    if (!session || HamStationService.getInstance()?.manager !== this.manager_) return {};

    return {
      descriptions: { get: () => session.describeReception, set: (on) => (session.describeReception = on) },
      history: 'recorded',
      onRecorded: (total) => {
        session.recordedCount = total;
      },
    };
  }

  /** Reset and Leave in the program's own menu bar: the laptop window is modal, so the bench tag is out of reach here */
  private experimentMenu_(): HTMLElement | null {
    const session = ExperimentSession.current();
    if (!session || HamStationService.getInstance()?.manager !== this.manager_) return null;

    return experimentControls({
      className: 'ham-console-experiment',
      buttonClass: 'ham-console-menu-btn',
      idPrefix: 'ham-console',
      labels: { reset: 'Reset experiment', leave: 'Leave experiment' },
      resetNeedsConfirm: () => session.recordedCount > 0,
      onReset: () => ExperimentSession.requestReset(),
      onLeave: () => ExperimentSession.requestLeave(),
    });
  }

  /**
   * Receiver audio for an experiment whose transmission has a recording and whose station is this one;
   * every other ham scenario keeps the silent port. The audio ends with the session (reset, leave).
   */
  private createAudioPort_(): SdrAudioPort {
    const session = ExperimentSession.current();
    const def = session?.definition;
    const recording = def?.transmission.recording;
    if (!session && HamStationService.getInstance()?.manager === this.manager_) return this.createScenarioAudioPort_();
    if (!session || !def || !recording || HamStationService.getInstance()?.manager !== this.manager_) return new NullSdrAudioPort();
    let port = sessionAudio_.get(session);
    if (!port || port.station !== this.manager_) {
      // The station was rebuilt under the same session: stop the old port instead of leaving it to the session end
      port?.dispose();
      const t = def.transmission;
      const created = new StationSdrAudioPort(this.manager_, def.receiver.deviceId, { emitterId: t.id, carrierHz: t.frequencyHz, recording, schedule: t.schedule });
      sessionAudio_.set(session, created);
      session.onEnd(() => {
        sessionAudio_.delete(session);
        created.dispose();
      });
      port = created;
    }
    port.setOnChange(() => this.refresh_());
    this.sessionPort_ = port;

    return port;
  }

  /** Receiver audio the scenario declares for itself (sandbox); every other scenario keeps the silent port */
  private createScenarioAudioPort_(): SdrAudioPort {
    const spec = ScenarioManager.getInstance().settings.hamReceiverAudio;
    if (!spec) return new NullSdrAudioPort();
    if (!scenarioAudio_ || scenarioAudio_.manager !== this.manager_) {
      scenarioAudio_?.port.dispose();
      scenarioAudio_ = { manager: this.manager_, port: new StationSdrAudioPort(this.manager_, spec.deviceId, spec.transmission) };
    }
    scenarioAudio_.port.setOnChange(() => this.refresh_());
    this.sessionPort_ = scenarioAudio_.port;

    return scenarioAudio_.port;
  }

  private readonly refresh_ = (): void => {
    // Hidden (the learner is at the bench) with receiver audio playing: keep the receiver state flowing to the audio
    if (!this.active_ && !this.sessionPort_) return;
    const laptops = this.manager_.devices().filter((d) => d.kind === 'laptop' && !d.removed && !d.spare && d.location === this.manager_.location);
    if (!laptops.some((d) => d.id === this.laptopId_)) this.laptopId_ = laptops[0]?.id ?? '';
    const key = JSON.stringify(laptops.map((d) => [d.id, d.label]));
    if (key !== this.sourceKey_) {
      this.sourceKey_ = key;
      this.sources_.replaceChildren(h('span', { class: 'ham-console-menu-item', text: 'Receiver' }));
      if (laptops.length > 1) {
        const picker = h('select', { id: 'ham-console-source', 'data-testid': 'ham-console-source', class: 'ham-console-picker', 'aria-label': 'Receiver computer' });
        for (const laptop of laptops) picker.append(h('option', { value: laptop.id, text: laptop.label }));
        picker.value = this.laptopId_;
        picker.addEventListener('change', () => {
          this.laptopId_ = picker.value;
          this.refresh_();
        });
        this.sources_.append(picker);
      } else if (laptops[0]) {
        this.sources_.append(h('span', { class: 'ham-console-menu-item ham-console-menu-name', text: laptops[0].label }));
      }
      const experiment = this.experimentMenu_();
      if (experiment) this.sources_.append(experiment);
      this.sources_.append(button('ham-console-bench', 'Station bench', () => EventBus.getInstance().emit(Events.SWITCH_TAB, { tabId: 'ham-station' }), 'ham-console-menu-btn'));
    }
    const picker = this.sources_.querySelector<HTMLSelectElement>('#ham-console-source');
    if (picker && picker.value !== this.laptopId_ && document.activeElement !== picker) picker.value = this.laptopId_;
    this.app_.show(this.laptopId_);
  };
}
