import satellitePng from '@app/assets/icons/satellite.png';
import { BaseElement } from '@app/components/base-element';
import { html } from '@app/engine/utils/development/formatter';
import { qs } from '@app/engine/utils/query-selector';
import { Satellite, Transponder } from '@app/equipment/satellite/satellite';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { ScenarioManager } from '@app/scenario-manager';
import { SimulationManager } from '@app/simulation/simulation-manager';
import { TrafficControlManager } from '@app/traffic/traffic-control-manager';
import { formatFrequencyMHz } from '@app/utils/format-number';
import './satellite-dashboard-tab.css';

/**
 * SatelliteDashboardTab - Satellite status and transponder overview
 *
 * Displays:
 * - Satellite identification (NORAD ID)
 * - Position (Azimuth/Elevation)
 * - Health status
 * - Transponder list with frequencies
 * - Active signal count
 */
export class SatelliteDashboardTab extends BaseElement {
  private readonly satellite: Satellite;
  private readonly domCache_: Map<string, HTMLElement> = new Map();
  private updateHandler_: (() => void) | null = null;

  /** Whether traffic control is enabled for this satellite */
  private trafficControlEnabled_: boolean = false;

  /** Throttling for traffic control sync (1 second interval) */
  private static readonly TRAFFIC_UPDATE_INTERVAL_MS = 1000;
  private lastTrafficSyncTime_: number = 0;

  constructor(satellite: Satellite, containerId: string) {
    super();
    this.satellite = satellite;

    this.init_(containerId, 'replace');
    this.dom_ = qs('.satellite-dashboard-tab');

    this.cacheDomElements_();
    this.syncDomWithState_();

    // Call late initialization after dom_ is set
    this.addEventListenersLate_();
  }

  protected get html_(): string {
    const healthPercent = Math.round(this.satellite.health * 100);
    const healthStatus = this.satellite.health >= 0.9 ? 'Healthy' : this.satellite.health >= 0.5 ? 'Degraded' : 'Critical';
    const healthBadgeClass = this.satellite.health >= 0.9 ? 'status-badge-green' : this.satellite.health >= 0.5 ? 'status-badge-amber' : 'status-badge-red';

    return html`
      <div class="satellite-dashboard-tab">
        <div class="row g-2 pb-6">
          <!-- Satellite Info Card -->
          <div class="col-lg-6">
            <div class="card h-100">
              <div class="card-header">
                <h3 class="card-title">Satellite Information</h3>
              </div>
              <div class="card-body">
                <div class="text-center mb-3">
                  <img src="${satellitePng}" alt="Satellite" class="satellite-icon-lg" />
                </div>
                <div class="d-flex justify-content-between align-items-center mb-2">
                  <span class="text-muted small">NORAD ID:</span>
                  <span class="fw-bold font-monospace">${this.satellite.noradId}</span>
                </div>
                ${this.renderLookAngles_()}
                <hr class="my-2" />
                <div class="d-flex justify-content-between align-items-center">
                  <span class="text-muted small">Health:</span>
                  <span id="sat-health-badge" class="status-badge ${healthBadgeClass}">${healthStatus} (${healthPercent}%)</span>
                </div>
              </div>
            </div>
          </div>

          <!-- Transponders Card -->
          <div class="col-lg-6">
            <div class="card h-100">
              <div class="card-header">
                <h3 class="card-title">Transponders</h3>
              </div>
              <div class="card-body">
                <div class="d-flex justify-content-between align-items-center mb-3">
                  <span class="text-muted small">Total:</span>
                  <span class="fw-bold">${this.satellite.transponders.length}</span>
                </div>
                <div class="d-flex justify-content-between align-items-center mb-3">
                  <span class="text-muted small">Active:</span>
                  <span id="sat-active-transponders" class="fw-bold">${this.satellite.transponders.filter((t) => t.isActive).length}</span>
                </div>
                <hr class="my-2" />
                <div class="transponder-list">
                  ${this.renderTransponderList_()}
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Traffic Control Row (visible when traffic ownership is configured for this satellite) -->
        <div class="row g-2 d-none" id="sat-traffic-control-section">
          <div class="col-12">
            <div class="card">
              <div class="card-header">
                <h3 class="card-title">Traffic Control</h3>
              </div>
              <div class="card-body">
                <div class="row g-3 align-items-center">
                  <div class="col-auto">
                    <span class="text-muted">Current Owner:</span>
                    <span id="sat-traffic-owner" class="fw-bold font-monospace ms-2">--</span>
                  </div>
                  <div class="col-auto">
                    <span class="text-muted">Handover To:</span>
                    <select id="sat-handover-target" class="form-select form-select-sm ms-2" style="width: auto; display: inline-block;">
                      <option value="">-- Select Station --</option>
                    </select>
                  </div>
                  <div class="col-auto">
                    <span class="text-muted">Target Status:</span>
                    <span id="sat-target-status" class="ms-2">
                      <span class="led led-off me-1"></span>
                      <span class="status-text">No handover in progress</span>
                    </span>
                  </div>
                  <div class="col-auto">
                    <span class="text-muted">Target C/N:</span>
                    <span id="sat-target-cn" class="fw-bold font-monospace ms-2">-- dB</span>
                  </div>
                  <div class="col-auto ms-auto">
                    <button id="sat-execute-handover" class="btn btn-primary" disabled>
                      EXECUTE HANDOVER
                    </button>
                  </div>
                </div>
                <div id="sat-handover-reason" class="text-warning mt-2 d-none" role="status"></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderTransponderList_(): string {
    if (this.satellite.transponders.length === 0) {
      return html`<div class="text-muted text-center">No transponders configured</div>`;
    }

    return this.satellite.transponders
      .map(
        (tp: Transponder) => html`
      <div class="transponder-item">
        <div>
          <div class="transponder-id">${tp.id}</div>
          ${this.renderTransponderFrequencies_(tp)}
        </div>
        <span class="status-badge ${tp.isActive ? 'status-badge-green' : 'status-badge-off'}">
          ${tp.isActive ? 'ON' : 'OFF'}
        </span>
      </div>
    `
      )
      .join('');
  }

  /**
   * Render the frequency lines for one transponder.
   *
   * A transponder with `frequencyOffset === 0` has no translated path - its
   * "downlink" is just the (unused) uplink slot echoed back, which reads as a
   * wrong frequency on the dashboard. Those entries carry a beacon instead, so
   * show the beacon frequency the operator actually tunes.
   */
  private renderTransponderFrequencies_(tp: Transponder): string {
    const lines: string[] = [];
    const isBeaconOnly = !tp.frequencyOffset && !!tp.beacon;

    if (!isBeaconOnly) {
      lines.push(`UL: ${formatFrequencyMHz(tp.uplinkFrequency)} MHz / DL: ${formatFrequencyMHz(tp.downlinkFrequency)} MHz`);
    }
    if (tp.beacon) {
      lines.push(`Beacon: ${formatFrequencyMHz(tp.beacon.frequency)} MHz`);
    }

    return lines.map((line) => html`<div class="transponder-freq">${line}</div>`).join('');
  }

  /**
   * Look angles name the station they are seen from (phase 29 D4,
   * nats-r4-s03-F2): one "Az / El (station)" row per ground station in the
   * scenario, each from that station's antenna. With no station (a bare
   * satellite page) the satellite's own az/el rows remain.
   */
  private renderLookAngles_(): string {
    const stations = this.lookAngleStations_();
    if (stations.length === 0) {
      return html`
        <div class="d-flex justify-content-between align-items-center mb-2">
          <span class="text-muted small">Azimuth:</span>
          <span id="sat-azimuth" class="fw-bold font-monospace">${this.satellite.az.toFixed(1)}&deg;</span>
        </div>
        <div class="d-flex justify-content-between align-items-center mb-2">
          <span class="text-muted small">Elevation:</span>
          <span id="sat-elevation" class="fw-bold font-monospace">${this.satellite.el.toFixed(1)}&deg;</span>
        </div>
        <div class="d-flex justify-content-between align-items-center mb-2">
          <span class="text-muted small">Rotation:</span>
          <span id="sat-rotation" class="fw-bold font-monospace">${this.satellite.rotation.toFixed(1)}&deg;</span>
        </div>
      `;
    }

    return stations
      .map(
        ({ id }) => html`
          <div class="d-flex justify-content-between align-items-center mb-2">
            <span class="text-muted small">Az / El from ${id}:</span>
            <span id="sat-look-angles-${id}" data-look-station="${id}" class="sat-look-angles fw-bold font-monospace">--</span>
          </div>
          <div class="d-flex justify-content-between align-items-center mb-2">
            <span class="text-muted small">Polarization from ${id}:</span>
            <span id="sat-polarization-${id}" data-pol-station="${id}" class="sat-polarization fw-bold font-monospace">--</span>
          </div>
        `
      )
      .join('');
  }

  /** Every scenario ground station with an antenna to see the satellite from */
  private lookAngleStations_(): { id: string; antenna: { viewOf(sat: Satellite): { az: number; el: number; rotation?: number } } }[] {
    const stations = SimulationManager.getInstance().groundStations ?? [];

    return stations.flatMap((gs) => {
      const antenna = gs.antennas?.[0];
      return antenna && typeof antenna.viewOf === 'function' ? [{ id: gs.state.id, antenna }] : [];
    });
  }

  private syncLookAngles_(): void {
    for (const { id, antenna } of this.lookAngleStations_()) {
      const el = this.dom_?.querySelector<HTMLElement>(`[data-look-station="${id}"]`);
      if (!el) continue;
      const view = antenna.viewOf(this.satellite);
      el.textContent = `${view.az.toFixed(1)}° / ${view.el.toFixed(1)}°`;
      // The feed skew this station's ACU drives to (geoPolarizationSkewDeg
      // for a slotted GEO, via the antenna's view): one per station, since
      // VT-01 and ME-02 need different angles (nats-r5-s03-F2)
      const polEl = this.dom_?.querySelector<HTMLElement>(`[data-pol-station="${id}"]`);
      if (polEl) polEl.textContent = typeof view.rotation === 'number' ? `${view.rotation.toFixed(1)}°` : '--';
    }
  }

  private cacheDomElements_(): void {
    const ids = ['sat-azimuth', 'sat-elevation', 'sat-rotation', 'sat-health-badge', 'sat-active-transponders'];

    ids.forEach((id) => {
      const el = this.dom_?.querySelector<HTMLElement>(`#${id}`);
      if (el) {
        this.domCache_.set(id, el);
      }
    });
  }

  private syncDomWithState_(): void {
    const azEl = this.domCache_.get('sat-azimuth');
    if (azEl) azEl.textContent = `${this.satellite.az.toFixed(1)}\u00B0`;

    const elEl = this.domCache_.get('sat-elevation');
    if (elEl) elEl.textContent = `${this.satellite.el.toFixed(1)}\u00B0`;

    this.syncLookAngles_();

    const rotEl = this.domCache_.get('sat-rotation');
    if (rotEl) rotEl.textContent = `${this.satellite.rotation.toFixed(1)}\u00B0`;

    const healthPercent = Math.round(this.satellite.health * 100);
    const healthStatus = this.satellite.health >= 0.9 ? 'Healthy' : this.satellite.health >= 0.5 ? 'Degraded' : 'Critical';
    const healthBadgeClass = this.satellite.health >= 0.9 ? 'status-badge-green' : this.satellite.health >= 0.5 ? 'status-badge-amber' : 'status-badge-red';

    const healthEl = this.domCache_.get('sat-health-badge');
    if (healthEl) {
      healthEl.textContent = `${healthStatus} (${healthPercent}%)`;
      healthEl.className = `status-badge ${healthBadgeClass}`;
    }

    const activeEl = this.domCache_.get('sat-active-transponders');
    if (activeEl) activeEl.textContent = String(this.satellite.transponders.filter((t) => t.isActive).length);

    const rxEl = this.domCache_.get('sat-rx-count');
    if (rxEl) rxEl.textContent = String(this.satellite.rxSignal.length + this.satellite.externalSignal.length);

    const txEl = this.domCache_.get('sat-tx-count');
    if (txEl) txEl.textContent = String(this.satellite.txSignal.length);
  }

  protected addEventListeners_(): void {
    // Called from init_() before this.dom_ is set - do nothing here
    // All initialization that needs DOM is done in addEventListenersLate_()
  }

  /**
   * Late initialization called from constructor after this.dom_ is set.
   * This handles all setup that requires DOM access.
   */
  private addEventListenersLate_(): void {
    // Initialize traffic control if this satellite is in traffic ownership config
    this.initTrafficControl_();

    // Subscribe to update events for live data (includes throttled traffic control sync)
    this.updateHandler_ = () => {
      this.syncDomWithState_();

      // Throttled traffic control sync
      if (this.trafficControlEnabled_) {
        const now = Date.now();
        if (now - this.lastTrafficSyncTime_ >= SatelliteDashboardTab.TRAFFIC_UPDATE_INTERVAL_MS) {
          this.lastTrafficSyncTime_ = now;
          this.syncTrafficControl_();
        }
      }
    };
    EventBus.getInstance().on(Events.UPDATE, this.updateHandler_);
  }

  /**
   * Initialize traffic control section if this satellite is in traffic ownership config
   */
  private initTrafficControl_(): void {
    const settings = ScenarioManager.getInstance().settings;
    const trafficOwnership = settings.trafficOwnership;

    // Check if this satellite is in traffic ownership config
    const satOwnership = trafficOwnership?.find((o) => o.satelliteNoradId === this.satellite.noradId);
    if (!satOwnership) return;

    this.trafficControlEnabled_ = true;

    // Show the traffic control section (remove Bootstrap d-none class)
    const section = qs('#sat-traffic-control-section', this.dom_);
    section.classList.remove('d-none');

    // Populate handover target dropdown with all ground stations
    const targetSelect = qs<HTMLSelectElement>('#sat-handover-target', this.dom_);
    if (targetSelect) {
      const sim = SimulationManager.getInstance();

      targetSelect.innerHTML =
        '<option value="">-- Select Station --</option>' + sim.groundStations.map((gs) => `<option value="${gs.state.id}">${gs.state.id} - ${gs.state.name}</option>`).join('');

      // Handle target selection - initiate handover from current owner to selected target
      targetSelect.addEventListener('change', () => {
        const targetId = targetSelect.value;
        if (!targetId) return;

        const tcm = TrafficControlManager.getInstance();
        const ownership = tcm.getOwnershipState(this.satellite.noradId);

        // Initiate handover if not already in progress and target is different from owner
        if (ownership && !ownership.isHandoverInProgress && ownership.owningGroundStationId !== targetId) {
          tcm.initiateHandover(this.satellite.noradId, targetId);
        }
      });
    }

    // Handle execute handover button
    const executeBtn = qs<HTMLButtonElement>('#sat-execute-handover', this.dom_);
    if (executeBtn) {
      executeBtn.addEventListener('click', () => {
        TrafficControlManager.getInstance().executeHandover(this.satellite.noradId);
      });
    }

    // Cache traffic control DOM elements
    const trafficOwnerEl = qs('#sat-traffic-owner', this.dom_);
    const targetStatusEl = qs('#sat-target-status', this.dom_);
    const targetCnEl = qs('#sat-target-cn', this.dom_);
    const executeBtnEl = qs('#sat-execute-handover', this.dom_);

    if (trafficOwnerEl) this.domCache_.set('sat-traffic-owner', trafficOwnerEl);
    if (targetStatusEl) this.domCache_.set('sat-target-status', targetStatusEl);
    if (targetCnEl) this.domCache_.set('sat-target-cn', targetCnEl);
    if (executeBtnEl) this.domCache_.set('sat-execute-handover', executeBtnEl);
    const reasonEl = this.dom_.querySelector<HTMLElement>('#sat-handover-reason');
    if (reasonEl) this.domCache_.set('sat-handover-reason', reasonEl);
  }

  /**
   * Sync traffic control UI with current state
   */
  private syncTrafficControl_(): void {
    const tcm = TrafficControlManager.getInstance();
    const ownership = tcm.getOwnershipState(this.satellite.noradId);

    // Update owner display
    const ownerDisplay = this.domCache_.get('sat-traffic-owner');
    if (ownerDisplay) {
      ownerDisplay.textContent = ownership?.owningGroundStationId ?? '--';
    }

    let handoverReason: string | null = null;
    // Update target status and C/N
    const targetStatusEl = this.domCache_.get('sat-target-status');
    const targetCnEl = this.domCache_.get('sat-target-cn');

    if (ownership?.isHandoverInProgress && ownership.handoverTargetStationId) {
      const readiness = tcm.checkStationReadiness(ownership.handoverTargetStationId, this.satellite.noradId);
      handoverReason = readiness.notReadyReason ?? null;

      if (targetStatusEl) {
        const led = targetStatusEl.querySelector('.led');
        const statusText = targetStatusEl.querySelector('.status-text');
        if (led) led.className = `led ${readiness.isReady ? 'led-green' : 'led-amber'} me-1`;
        if (statusText) statusText.textContent = readiness.isReady ? 'Ready' : 'Not Ready';
      }

      if (targetCnEl) {
        targetCnEl.textContent = readiness.cnRatio_dB === null ? '-- dB' : `${readiness.cnRatio_dB.toFixed(1)} dB`;
      }
    } else {
      if (targetStatusEl) {
        const led = targetStatusEl.querySelector('.led');
        const statusText = targetStatusEl.querySelector('.status-text');
        // No target to be ready: after a handover the new owner holds the
        // traffic, so "Not Ready" read as a fault (nats-s11-F6)
        if (led) led.className = 'led led-off me-1';
        if (statusText) statusText.textContent = 'No handover in progress';
      }
      if (targetCnEl) {
        targetCnEl.textContent = '-- dB';
      }
    }

    const reasonEl = this.domCache_.get('sat-handover-reason');
    if (reasonEl) {
      const text = handoverReason ? `Handover not available. ${handoverReason}.` : '';
      if (reasonEl.textContent !== text) reasonEl.textContent = text;
      reasonEl.classList.toggle('d-none', text === '');
    }

    // Update execute button state
    const executeBtn = this.domCache_.get('sat-execute-handover') as HTMLButtonElement | undefined;
    if (executeBtn) {
      const canExecute = ownership?.isHandoverInProgress && ownership.sourceStationReady && ownership.targetStationReady;
      executeBtn.disabled = !canExecute;
    }
  }

  public activate(): void {
    this.dom_.style.display = 'block';
  }

  public deactivate(): void {
    this.dom_.style.display = 'none';
  }

  public dispose(): void {
    if (this.updateHandler_) {
      EventBus.getInstance().off(Events.UPDATE, this.updateHandler_);
      this.updateHandler_ = null;
    }
    this.domCache_.clear();
    this.dom_.remove();
  }
}
