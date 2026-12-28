/**
 * @file Objective system type definitions
 * @description Defines objectives for scenario-based learning and assessment
 */

import type { Character } from '@app/modal/character-enum';
import { MHz } from '@app/types';

/**
 * Condition types that can be checked during simulation
 */
export type ConditionType =
  | 'antenna-locked' // Antenna is locked on a specific satellite
  | 'gpsdo-locked' // GPSDO has achieved stable lock
  | 'gpsdo-warmed-up' // GPSDO is at operating temperature and warmup complete
  | 'gpsdo-gnss-locked' // GPS antenna has satellite lock (≥4 satellites)
  | 'gpsdo-stability' // GPSDO frequency accuracy <5×10⁻¹¹
  | 'gpsdo-not-in-holdover' // GPSDO not operating in holdover mode
  | 'buc-locked' // BUC is locked to external reference
  | 'buc-reference-locked' // BUC locked to 10MHz reference
  | 'buc-muted' // BUC RF output is muted (safety check)
  | 'buc-loopback-enabled' // BUC loopback mode is enabled
  | 'buc-loopback-disabled' // BUC loopback mode is disabled
  | 'buc-temperature-normal' // BUC temperature within normal range (below max threshold)
  | 'buc-current-normal' // BUC current draw within normal range
  | 'buc-not-saturated' // BUC output not in compression
  | 'lnb-reference-locked' // LNB locked to 10MHz reference
  | 'lnb-lo-set' // LNB local oscillator frequency set to specific value
  | 'lnb-gain-set' // LNB gain set to specific value
  | 'lnb-thermally-stable' // LNB thermal stabilization complete
  | 'lnb-noise-performance' // LNB noise temperature within spec
  | 'equipment-powered' // Specific equipment is powered on
  | 'equipment-not-powered' // Specific equipment is powered off
  | 'hpa-disabled' // HPA output disabled (but may still be powered)
  | 'signal-detected' // Signal detected on spectrum analyzer (optional signalId and minPower params)
  | 'signal-level-correct' // Specific signal at or above minimum power level
  | 'frequency-set' // Equipment tuned to specific frequency
  | 'speca-span-set' // Spectrum analyzer span set to specific value
  | 'speca-rbw-set' // Spectrum analyzer RBW set to specific value
  | 'speca-reference-level-set' // Spectrum analyzer reference level set
  | 'speca-center-frequency' // Spectrum analyzer center frequency set to specific value
  | 'speca-noise-floor-visible' // Spectrum analyzer shows clean baseline
  | 'speca-min-amplitude' // Spectrum analyzer min amplitude set
  | 'speca-max-amplitude' // Spectrum analyzer max amplitude set
  | 'filter-bandwidth-set' // IF filter bandwidth configured
  | 'notch-filter-configured' // Notch filter set to specific center freq, width, depth
  | 'antenna-beacon-frequency-set' // Antenna beacon frequency configured
  | 'antenna-tracking-mode-set' // Antenna tracking mode set (step-track, etc.)
  | 'antenna-beacon-locked' // Antenna beacon signal locked
  | 'antenna-position' // Antenna at specific azimuth/elevation position
  | 'feed-heater-enabled' // Antenna feed heater is enabled
  | 'buc-unmuted' // BUC RF output enabled (inverse of muted)
  | 'buc-gain-set' // BUC gain set to specific value
  | 'hpa-enabled' // HPA output enabled (dual-action switch)
  | 'hpa-back-off-set' // HPA back-off level configured
  | 'hpa-control-set' // HPA is under params.control: 'local' (the rack) or 'remote' (the console)
  | 'hpa-not-overdriven' // HPA not in overdrive (IMD check)
  | 'hpa-output-power-set' // HPA output power above threshold
  | 'receiver-signal-locked' // Receiver modem has demodulation lock
  | 'satellite-pass-phase' // The satellite has passed culmination / set at the objective's station (latched, Phase 35 D9)
  | 'receiver-relocked' // Receiver modem lost lock during the watch and has locked again (Phase 29 D10)
  | 'receiver-snr-threshold' // Receiver modem C/N ratio meets threshold
  | 'rx-modem-frequency-set' // Receiver modem center frequency set
  | 'rx-modem-bandwidth-set' // Receiver modem bandwidth set
  | 'rx-modem-modulation-set' // Receiver modem modulation type set
  | 'rx-modem-fec-set' // Receiver modem FEC rate set
  | 'tx-modem-frequency-set' // Transmitter modem center frequency set
  | 'tx-modem-power-set' // Transmitter modem power set
  | 'tx-modem-bandwidth-set' // Transmitter modem bandwidth set
  | 'tx-modem-modulation-set' // Transmitter modem modulation type set
  | 'tx-modem-fec-set' // Transmitter modem FEC rate set
  | 'tx-modem-transmitting' // Transmitter modem actively transmitting
  | 'tx-modem-not-transmitting' // Transmitter modem NOT transmitting (transmission stopped)
  | 'tx-active-modem' // Transmitter active modem selection
  | 'tx-modem-loopback-enabled' // TX modem loopback enabled
  | 'tx-modem-loopback-disabled' // TX modem loopback disabled
  | 'status-check' // Interactive quiz to verify player found the correct information
  | 'custom' // Custom condition with evaluator function
  // Handover and traffic control conditions
  | 'handover-complete' // Traffic handover to target station completed
  | 'traffic-owner' // Ground station owns traffic to satellite
  | 'traffic-transferred' // Traffic transferred from source to target station
  | 'service-continuity' // PLACEHOLDER (always passes) - do not author until Phase 23.2 models packet loss
  | 'ground-station-selected' // Ground station selected in UI
  | 'satellite-selected' // Satellite selected in UI asset tree
  // UI interaction conditions
  | 'mission-brief-opened' // Mission brief document has been opened
  | 'ops-log-entry' // Operator typed an Ops Log entry (optionally containing keywords)
  | 'tab-active' // Specific tab is currently active in TabbedCanvas
  // FEC/Payload conditions
  | 'rx-frame-sync-locked' // RX frame synchronization locked/unlocked
  | 'rx-ber-threshold' // RX BER below/above threshold
  | 'rx-rs-uncorrectable' // RS decoder has uncorrectable blocks
  | 'rx-channel-status' // RX channel status matches value
  // Crypto conditions
  | 'rx-crypto-status' // RX decryption mode matches value
  | 'rx-key-status' // RX decryption key status matches value
  | 'tx-crypto-status' // TX encryption mode matches value
  | 'tx-key-status' // TX encryption key status matches value
  // Fault injection conditions
  | 'fault-active' // Check if specific fault is currently injected
  | 'fault-cleared' // Check if specific fault has been cleared
  // Station room conditions (Phase 58, read the room log)
  | 'unit-read' // The player stood at the unit params.part for params.dwellSeconds while the step was active
  // Physical plant conditions (Phase 38.1, read the plant action log)
  | 'part-inspected' // The player inspected, wiggled or felt params.partId
  | 'part-measured' // The player measured params.partId (optionally with params.tool)
  | 'part-swapped' // The player fitted a spare to params.partId
  | 'plant-fault-cleared' // The plant fault params.faultId existed and is gone
  | 'ineffective-action' // At least params.minCount (default 1) fix actions changed nothing
  | 'hardware-fault-tripped' // A scheduled hardwareFaultEvents entry has tripped (gate an objective on the event, not the clock)
  // Geolocation conditions (Campaign 5)
  | 'geolocation-measurements-collected' // >= N TDOA/FDOA captures collected
  | 'geolocation-fix-accuracy' // Computed fix within N km of the emitter truth
  | 'geolocation-ellipse-within' // Computed fix converged with a 95% error ellipse no wider than N km (semi-major)
  | 'interference-event-ended' // A scripted interference event's envelope has closed (it ran and stopped)
  | 'weather-event-ended' // A scheduled weather event (rain cell, storm, sun transit) has run its course
  | 'weather-event-peaked' // A scheduled weather event's degradation has passed its maximum (Phase 29 D10)
  | 'scenario-time-reached' // The station clock (scenario UTC) has reached params.scenarioTime, e.g. a pass window opening at 10:00
  // Electronic-attack / SATCOM denial conditions (Campaign 4)
  | 'jamming-uplink-active' // Jam waveform radiating in the target uplink band
  | 'jamming-effective' // J/S at the target transponder meets the denial threshold
  // ── nats-eu (Campaign 2 European Operations) mechanics ──────────────────────
  // M1 Link-budget / EIRP planning console
  | 'link-budget-computed' // Operator's computed C/N worksheet matches truth within tolerance
  | 'link-margin-met' // Applied link achieves margin at/above the required threshold
  // M2 LEO uplink ops (uplink Doppler + TT&C commanding)
  | 'uplink-doppler-comp-enabled' // Uplink Doppler compensation engaged on the command link
  | 'command-acknowledged' // A TT&C command was sent inside a valid window and ACKed
  // M5 Command-link auth / key ops (over the existing crypto model)
  | 'key-rotation-completed' // A scheduled command-link key rotation has completed
  | 'zeroize-executed' // The command-link key has been zeroized (emergency destruction)
  // M3 Multi-station pass scheduling
  | 'contact-assigned' // A pass/contact has been allocated to a ground station
  | 'contact-plan-valid' // The contact plan has no conflicts and covers all required passes
  // M4 Space-domain events (maneuvers / stale TLEs)
  | 'ephemeris-updated' // Fresh ephemeris (TLE) has been loaded after a maneuver
  // M6 SOC-lite security console (audit log + access control)
  | 'audit-log-reviewed' // The station audit log has been opened and reviewed
  | 'security-event-acknowledged' // A specific audit-log event has been acknowledged/flagged
  | 'access-control-set' // A station account was moved to the target access state
  // M7 TRANSEC anti-jam waveform
  | 'transec-mode-set' // The modem TRANSEC waveform mode matches the target (fixed/hopping)
  | 'transec-sync-locked' // The TRANSEC hop set is keyed and hop-sync is locked
  // M8 GNSS spoofing / timing attack
  | 'gpsdo-reference-mode-set' // The GPSDO reference/discipline mode matches the target
  | 'gpsdo-time-offset-exceeds' // The GNSS-vs-reference timing offset has walked past a threshold
  | 'gpsdo-time-offset-stable' // The timing offset has not moved for a hold period
  // Campaign record (phase 18 D)
  | 'campaign-document-reviewed' // The campaign record panel (earlier scenarios' Working Documents) has been opened
  // Spacecraft telemetry and ranging (phase 18 E)
  | 'telemetry-frames-received' // At least minFrames telemetry frames have arrived from the bird
  | 'telemetry-channel-in-band' // A telemetry channel reads in the given limit band (green/yellow/red)
  | 'telemetry-soh-nominal' // Every telemetry channel is green and the stream is fresh
  | 'ranging-measurements' // At least minCount ranging measurements have been taken through the command path
  // Campaign 3 SDR receive chain
  | 'receiver-afc-enabled' // RX modem AFC state matches the target (on by default)
  | 'antenna-polarization-set' // Antenna circular handedness matches the target
  // ── D-tier assessment (phase 18) ─────────────────────────────────────────────
  | 'decision'; // A judgement graded against live evidence facts, with consequences

/**
 * Evidence facts a `decision` option can be graded against. Each is a pure,
 * held read over live simulation state - see evidence-facts.ts. The list is
 * closed on purpose: authors compose rules from these, they never write
 * evaluators.
 */
export const EVIDENCE_FACT_IDS = [
  'interference-active', // a scripted interference event is in progress (inside its envelope, on or off phase)
  'equipment-fault-active', // the fault injector has a live fault on this station
  'crypto-intact', // rx key valid and auth tags verifying (true when crypto is not modelled)
  'gnss-constellation-healthy', // GNSS present with >= 4 satellites on the GPSDO
  'timing-drifting', // GNSS spoof active and the station is still trusting GNSS (the tell)
  'reference-in-holdover', // the GPSDO is in holdover
  'weather-attenuation-dominant', // an active weather event is the largest degradation present
  'audit-anomaly-present', // an anomalous audit-log entry is visible and unacknowledged
  'config-drifted', // an unacknowledged config-change anomaly is in the audit log
  'command-window-open', // a TT&C command window is open right now
  'uplink-jammed', // the command carrier is denied by interference on the target's uplink, with no TRANSEC sync
  'evidence-chain-intact', // no audit entry carried forward from an earlier scenario was lost to a destroyEvidence there
  'soh-red-limit', // a telemetry channel reads in its red band with the stream fresh
  'soh-yellow-limit', // a telemetry channel reads yellow or worse with the stream fresh
  'telemetry-stale', // the telemetry stream has no fresh frame (link down)
  'transponder-interference-active', // an interference event relayed through a satellite transponder is in progress
  'terrestrial-interference-active', // an interference event arriving at the dish directly from a ground emitter is in progress
  'field-supply-absent', // Campaign 6: a field service has no power at its source (false without a plant)
  'field-provider-restricted', // Campaign 6: a service provider is restricted or in outage (false without a plant)
  'field-local-path-down', // Campaign 6: a service's local path is down while its power is up (false without a plant)
] as const;

export type EvidenceFactId = (typeof EVIDENCE_FACT_IDS)[number];

/**
 * A boolean rule over evidence facts. `{ fact, is }` is a leaf; `all` / `any`
 * combine. Evaluated at the moment the player answers, not when the decision
 * is authored - the same option set can have a different right answer in a
 * scenario with a different interference schedule.
 */
export type DecisionFactRule = { fact: EvidenceFactId; is: boolean } | { all: DecisionFactRule[] } | { any: DecisionFactRule[] };

/**
 * What choosing an option does to the simulation. Every key dispatches to a
 * subsystem that already exists; the consequence is the teaching, so wrong
 * options usually carry one too. See consequence-dispatcher.ts.
 */
export interface DecisionConsequence {
  /** Inject a fault from FAULT_TEMPLATES on this objective's ground station */
  inject?: { template: string; id?: string };
  /** Clear a previously injected fault by id */
  clearFault?: string;
  /** Force a scripted interference event on, regardless of its schedule */
  startInterference?: string;
  /** Force a scripted interference event off, regardless of its schedule */
  stopInterference?: string;
  /** Add an entry to the security console audit log */
  auditEvent?: {
    id: string;
    actor: string;
    action: string;
    category: 'auth' | 'config' | 'command' | 'access';
    severity: 'info' | 'warning' | 'critical';
    isAnomaly?: boolean;
    /** Wall-clock label shown in the log (e.g. "08:07 UTC"); defaults to the moment of injection */
    timestampLabel?: string;
  };
  /** Remove evidence the player should have preserved (the 13.6 lesson) */
  destroyEvidence?: { auditEventId?: string; faultId?: string };
  /** Activate an objective now, bypassing its prerequisites */
  activateObjective?: string;
  /** Deactivate an active objective (and reset its conditions) */
  deactivateObjective?: string;
  /** Adjust the decision penalty tally by this many points (negative = award) */
  pointDelta?: number;
  /** Line written to the ops log when this option is chosen */
  log?: string;
}

export interface DecisionOption {
  /** Option text. Keep all options in one shape and length band. */
  label: string;
  /** When this option is the correct call. Omit for an option that is never correct. */
  correctWhen?: DecisionFactRule;
  /** Fired when this option is chosen, right or wrong */
  consequence?: DecisionConsequence;
  /** Shown after choosing this option; falls back to the decision's explanation */
  feedback?: string;
}

/**
 * Equipment references for condition checking
 */
export type EquipmentRef = 'antenna' | 'gpsdo' | 'buc' | 'lnb' | 'hpa' | 'filter' | 'coupler' | 'omt' | 'spectrum-analyzer' | 'transmitter' | 'receiver';

/**
 * Parameters for different condition types
 */
export interface ConditionParams {
  /**
   * For antenna-locked: which satellite (NORAD ID). For antenna-beacon-locked:
   * the beacon must be this satellite's (the antenna's selected target)
   */
  noradId?: number;
  /** For antenna-locked: legacy alias for noradId (kept for backwards compatibility) */
  satelliteId?: number;
  /** For equipment-powered: which equipment */
  equipment?: EquipmentRef;
  /** For frequency-set: target frequency in Hz */
  frequency?: number;
  /** For frequency-set: tolerance in Hz */
  frequencyTolerance?: number;
  /**
   * For ops-log-entry: words the operator's entry must contain (case-insensitive,
   * all required; each item may list alternatives separated by "|", e.g. "manual|bypass").
   * One entry may carry them all, or the entries typed since the objective activated
   * may share them between them.
   */
  logKeywords?: string[];
  /** For ops-log-entry: minimum entry length in characters (default 10) */
  logMinLength?: number;
  /** For speca-span-set: span tolerance in Hz (default: frequencyTolerance, then 1 MHz) */
  spanTolerance?: number;
  /** For speca-min-amplitude / speca-max-amplitude: shared tolerance in dB when the per-field ones are omitted (default 5) */
  amplitudeTolerance?: number;
  /** For lnb-lo-set: target local oscillator frequency in Hz */
  loFrequency?: MHz;
  /** For lnb-lo-set: local oscillator frequency tolerance in Hz */
  loFrequencyTolerance?: number;
  /** For lnb-gain-set: target gain in dB */
  gain?: number;
  /** For lnb-gain-set: gain tolerance in dB */
  gainTolerance?: number;
  /** For gpsdo-stability: maximum frequency accuracy (×10⁻¹¹) */
  maxFrequencyAccuracy?: number;
  /** For lnb-noise-performance: maximum noise temperature in K */
  maxNoiseTemperature?: number;
  /** For buc-current-normal: maximum current draw in Amperes */
  maxCurrentDraw?: number;
  /** For buc-temperature-normal: maximum temperature in °C (default: 70) */
  maxTemperature?: number;
  /** For speca-span-set: target span in Hz */
  span?: number;
  /** For speca-rbw-set: target RBW in Hz */
  rbw?: number;
  /** For speca-reference-level-set: target reference level in dBm */
  referenceLevel?: number;
  /** For speca-reference-level-set: reference level tolerance in dB */
  referenceLevelTolerance?: number;
  /** For speca-center-frequency: target center frequency in Hz */
  centerFrequency?: number;
  /** For speca-center-frequency: center frequency tolerance in Hz (default: 1e6) */
  centerFrequencyTolerance?: number;
  /** For speca-noise-floor-visible: maximum signal strength to consider "clean baseline" in dBm */
  maxSignalStrength?: number;
  /** For speca-min-amplitude: target min amplitude in dBm */
  minAmplitude?: number;
  /** For speca-min-amplitude: min amplitude tolerance in dB (default: 5) */
  minAmplitudeTolerance?: number;
  /** For speca-max-amplitude: target max amplitude in dBm */
  maxAmplitude?: number;
  /** For speca-max-amplitude: max amplitude tolerance in dB (default: 5) */
  maxAmplitudeTolerance?: number;
  /** For custom conditions: custom evaluator function */
  evaluator?: () => boolean;
  /** For custom conditions: id of a report form (report-form-registry) the checklist row offers to open */
  reportForm?: string;

  // ── decision ─────────────────────────────────────────────────────────────
  /** For decision: the question put to the operator ("What is this?" / "What do you do?") */
  prompt?: string;
  /** For decision: the options, graded against evidence facts when answered */
  decisionOptions?: DecisionOption[];
  /**
   * For decision: ids of requiresObservation conditions in the same objective
   * that must have latched before an answer counts as evidenced. Answering
   * before they latch is allowed but scores partialCreditUnevidenced.
   */
  evidence?: string[];
  /** For decision: fraction of full credit for a correct but unevidenced answer (default 0.5) */
  partialCreditUnevidenced?: number;
  /** For decision: skip option shuffling (default false) */
  preserveDecisionOrder?: boolean;
  /** Target specific equipment by index (0-based). If omitted, any equipment satisfies. */
  equipmentIndex?: number;
  /** For filter-bandwidth-set: target bandwidth index (0-12) */
  bandwidthIndex?: number;
  /** For notch-filter-configured: target notch center frequency in MHz */
  notchCenterFrequency?: number;
  /** For notch-filter-configured: notch center frequency tolerance in MHz (default: 1) */
  notchCenterFrequencyTolerance?: number;
  /** For notch-filter-configured: target notch bandwidth in MHz */
  notchBandwidth?: number;
  /** For notch-filter-configured: notch bandwidth tolerance in MHz (default: 0.5) */
  notchBandwidthTolerance?: number;
  /** For notch-filter-configured: target notch depth in dB */
  notchDepth?: number;
  /** For notch-filter-configured: notch depth tolerance in dB (default: 2) */
  notchDepthTolerance?: number;
  /** For notch-filter-configured: specific notch slot index (0-2), or any if omitted */
  notchIndex?: number;
  /** For antenna-beacon-frequency-set: beacon frequency in Hz */
  beaconFrequency?: number;
  /**
   * For antenna-beacon-locked: the beacon C/N (dB, in the 1 kHz tracking
   * bandwidth, as the ACU shows it) must also be at least this. Turns "lock
   * holds" into "the beacon has recovered" (phase 19.4, nats-s18-F3).
   */
  minBeaconCn?: number;
  /** For antenna-tracking-mode-set: tracking mode */
  trackingMode?: 'stow' | 'maintenance' | 'manual' | 'step-track' | 'program-track';
  /** For antenna-position: target azimuth in degrees */
  azimuth?: number;
  /** For antenna-position: target elevation in degrees. For satellite-pass-phase 'setting-below': the elevation the satellite must have dropped below */
  elevation?: number;
  /** For antenna-position: position tolerance in degrees (default: 1.0) */
  tolerance?: number;
  /** For hpa-back-off-set: target back-off in dB */
  backOff?: number;
  /** For hpa-back-off-set: tolerance in dB */
  backOffTolerance?: number;
  /** For hpa-not-overdriven: maximum IMD level in dBc (optional, defaults to checking isOverdriven) */
  maxImdLevel?: number;
  /** For hpa-not-overdriven: true accepts a disabled (but powered, not overdriven) HPA. Default false: a disabled HPA is off, not linear (Phase 35 s04-F5) */
  allowHpaDisabled?: boolean;
  /** For hpa-output-power-set: minimum output power in watts */
  minOutputPower?: number;
  /** For satellite-pass-phase: which phase of the pass to wait for */
  phase?: 'past-culmination' | 'setting-below' | 'set';
  /** For receiver-signal-locked/receiver-snr-threshold: which modem (1-4), defaults to active modem */
  modemNumber?: number;
  /** For receiver-afc-enabled: required AFC state (default true; false asserts manual tuning) */
  afcEnabled?: boolean;
  /** For antenna-polarization-set: required circular handedness on the antenna feed */
  circularHandedness?: 'LHCP' | 'RHCP';
  /** For receiver-snr-threshold: minimum C/N ratio in dB */
  minCNRatio?: number;
  /**
   * For receiver-snr-threshold: maximum C/N ratio in dB. When set, the
   * condition passes while the modem's C/N is at or BELOW this value - used to
   * assert a link has been degraded/denied (e.g. a jammed victim downlink
   * observed on a monitor receiver). May be combined with minCNRatio to require
   * a band. Optional; existing scenarios use only minCNRatio.
   */
  maxCNRatio?: number;
  /**
   * For receiver-snr-threshold: seconds the live C/N must stay inside the
   * [minCNRatio, maxCNRatio] band continuously before the condition reads
   * true; a frame outside the band resets the run. Meant for maxCNRatio: the
   * 1 s satellite position throttle puts one transient low-C/N frame in every
   * second of a LEO pass, so an unheld "below X dB" latches anywhere in the
   * pass. Counted in evaluation time like maintainDuration, and applied before
   * the observation gate so a requiresObservation latch waits for the hold.
   * Default 0 (latches on the first frame in band).
   */
  cnHoldSeconds?: number;
  /** For rx-modem-bandwidth-set: target bandwidth in Hz */
  bandwidth?: number;
  /** For rx-modem-bandwidth-set: bandwidth tolerance in Hz */
  bandwidthTolerance?: number;
  /** For rx-modem-modulation-set: target modulation type */
  modulation?: string;
  /** For rx-modem-fec-set: target FEC rate */
  fec?: string;
  /** For tx-modem-power-set: target power in dBm */
  power?: number;
  /** For tx-modem-power-set: power tolerance in dB */
  powerTolerance?: number;
  /** For status-check: the question to display */
  question?: string;
  /** For status-check: the answer options (1-4) */
  options?: string[];
  /** For status-check: index of the correct answer (0 to options.length-1) */
  correctIndex?: number;
  /** For status-check: explanation shown after correct answer */
  explanation?: string;
  /** For status-check: points deducted per wrong answer (default: 5) */
  pointPenalty?: number;
  /** For status-check: which character asks the question (default: CHARLIE_BROOKS) */
  character?: Character;
  /** For status-check: if true, options will not be randomized (use for "All of the above" questions) */
  preserveOptionOrder?: boolean;
  /** For status-check: where the question comes from (official pool item or authored applied check) */
  quizSource?: { kind: 'official' | 'applied'; questionId?: string; group?: string; poolRevision?: string; localId?: string };
  /** For status-check: figure image shown above the options */
  figureUrl?: string;
  /** For status-check: alt text for figureUrl */
  figureAlt?: string;
  /** For status-check: per-option feedback shown after a wrong choice (indexed by original option index) */
  wrongAnswerFeedback?: string[];
  /** For status-check: where to review the topic, shown after a wrong answer */
  reviewHint?: string;
  /** For status-check: line appended to the Working Document panel when this quiz is passed */
  documentLine?: string;
  /** For status-check: Working Document section the documentLine belongs to (default: "Notes") */
  documentSection?: string;
  /**
   * For signal-detected/signal-level-correct: signal identifier to match. For
   * receiver-signal-locked/receiver-snr-threshold (Phase 35 D10): the signal the
   * modem must be measuring (its targetSignalId); without it any lock counts.
   */
  signalId?: string;
  /**
   * For signal-detected: count a signal wherever it is, not only inside the
   * analyzer's displayed window (centre +/- span/2, in the domain the analyzer
   * is tapping). Default false: "detected" means it is on the screen
   * (Phase 27 B2).
   */
  anyTuning?: boolean;
  /**
   * For status-check: when the quiz becomes answerable (Phase 27 B7).
   * Default (omitted): after every non-quiz condition listed BEFORE it in the
   * objective has latched (the knowledge check follows the doing; a quiz
   * authored first is still asked first). true: after every non-quiz
   * condition of the objective. false: as soon as the objective activates.
   */
  quizAfterConditions?: boolean;
  /** For signal-detected/signal-level-correct: minimum power level in dBm */
  minPower?: number;
  /** For handover-complete/traffic-owner: target ground station ID */
  targetGroundStationId?: string;
  /** For traffic-transferred: source ground station ID */
  sourceStation?: string;
  /** For traffic-transferred: target ground station ID */
  targetStation?: string;
  /** For service-continuity: maximum allowed packet loss ratio (0.0-1.0) - placeholder */
  maxPacketLoss?: number;
  /** For ground-station-selected: ground station ID that must be selected */
  groundStationId?: string;
  /** For satellite-selected: asset tree satellite ID (e.g., 'sat-61525') */
  assetSatelliteId?: string;
  /** For mission-brief-opened: specific box ID that must be opened (defaults to any 'mission-brief*' box) */
  boxId?: string;
  /** For tab-active: tab ID prefix to match (e.g., 'acu-control' matches 'acu-control-0') */
  tab?: string;

  // FEC/Payload condition parameters
  /** For rx-frame-sync-locked: expected lock state (default: true) */
  locked?: boolean;
  /** For rx-ber-threshold: BER threshold value */
  berThreshold?: number;
  /** For rx-ber-threshold: comparison operator ('below' or 'above', default: 'below') */
  berComparison?: 'below' | 'above';
  /** For rx-channel-status: expected channel status */
  channelStatus?: 'Good' | 'Degraded' | 'Critical' | 'No Lock';

  // Crypto condition parameters
  /** For rx-crypto-status/tx-crypto-status: expected crypto mode */
  cryptoMode?: 'ACTIVE' | 'DISABLED' | 'BYPASSED';
  /** For rx-key-status/tx-key-status: expected key status */
  keyStatus?: 'Valid' | 'Expired' | 'Pending Rotation' | 'Mismatch' | 'Zeroized';

  // Fault injection condition parameters
  /** For fault-active/fault-cleared/plant-fault-cleared: fault ID to check */
  faultId?: string;

  // Station room condition parameters (Phase 58)
  /** For unit-read: part key in the station's layout, such as 'gpsdo.A' */
  part?: string;
  /** For unit-read: seconds at the unit without leaving (default UNIT_READ_DWELL_SECONDS) */
  dwellSeconds?: number;
  /** For hpa-control-set: who must have control of the HPA */
  control?: 'local' | 'remote';

  // Physical plant condition parameters (Phase 38.1; plant-fault-cleared reuses faultId, ineffective-action reuses minCount)
  /** For part-inspected/part-measured/part-swapped: plant part, connector or cable id */
  partId?: string;
  /** For part-measured: require this tool (any tool if omitted) */
  tool?: 'multimeter' | 'cable-tester';

  // Geolocation condition parameters (Campaign 5)
  /** For geolocation-measurements-collected: minimum capture count */
  minCount?: number;
  /** For geolocation-fix-accuracy: maximum fix error vs truth, km */
  maxErrorKm?: number;
  /** For geolocation-ellipse-within: maximum 95% error-ellipse semi-major axis, km */
  maxSemiMajorKm?: number;
  /** For geolocation conditions and interference-event-ended: the interference event in question */
  interferenceEventId?: string;
  /**
   * For weather-event-ended: the settings.weatherEvents id that must have run
   * its course. For weather-event-peaked: the event whose degradation must
   * have passed its maximum.
   */
  weatherEventId?: string;
  /**
   * For weather-event-peaked: seconds past the event's peak before the row
   * ticks (default 0). The peak is the sun-transit midpoint (sin^2 profile),
   * the start of a rain/storm/wind ramp-down, and the end of any other event.
   */
  pastPeakSeconds?: number;
  /**
   * For receiver-relocked: the objective whose activation starts the watch
   * for a lock loss (default: the row's own objective). Name an earlier
   * objective when the lock may drop before this one comes up, or a player
   * who reaches it after the drop would wait for a second one.
   */
  lockLostAfterObjectiveId?: string;
  /**
   * For scenario-time-reached: station clock time of day, UTC as the HUD
   * shows it, 'HH:MM' or 'HH:MM:SS'. The first such moment at or after the
   * scenario start, so a shift that crosses midnight still works.
   */
  scenarioTime?: string;

  // ── nats-eu (Campaign 2) condition parameters ──────────────────────────────
  /** For link-budget-computed / link-margin-met: minimum required margin in dB (default 0) */
  minMarginDb?: number;
  /** For command-acknowledged: specific command id to require (any acked command if omitted) */
  commandId?: string;
  /** For contact-assigned / ephemeris-updated / security-event-acknowledged / hardware-fault-tripped: target entity id */
  eventId?: string;
  /** For contact-assigned: pass/contact id that must be allocated */
  contactId?: string;
  /** For access-control-set: station account id to check */
  accountId?: string;
  /** For access-control-set: target account access state */
  accountStatus?: 'active' | 'disabled' | 'expired';
  /** For transec-mode-set: target TRANSEC waveform mode */
  transecMode?: 'fixed' | 'hopping';
  /** For gpsdo-reference-mode-set: target GPSDO reference/discipline mode */
  referenceMode?: 'gnss' | 'holdover' | 'manual';
  /** For gpsdo-time-offset-exceeds: |offset| in microseconds that counts as walked off (default 20) */
  minOffsetUs?: number;
  /** For gpsdo-time-offset-stable: seconds the offset must have held still (default 30) */
  holdSeconds?: number;
  /** For telemetry-frames-received: frames required (default 1) */
  minFrames?: number;
  /** For telemetry-channel-in-band: the channel to read */
  channelId?: string;
  /** For telemetry-channel-in-band: the band the channel must read (default 'green') */
  telemetryBand?: 'green' | 'yellow' | 'red';

  // Observation-gating parameters
  /**
   * If true, this (typically passive) condition does not count as satisfied
   * from ambient simulation state alone. It latches satisfied only after the
   * underlying value is true WHILE the operator is viewing the observation
   * context (params.observationTab). Once observed it stays satisfied even if
   * the operator navigates away. Use for checks that would otherwise show
   * pre-ticked before the player ever looked (signal-detected, receiver lock,
   * beacon lock, gpsdo lock, etc.).
   */
  requiresObservation?: boolean;
  /**
   * For requiresObservation: the tab that must be active to "observe" the
   * value (e.g. 'rx-analysis', 'tx-chain', 'acu-control', 'gps-timing',
   * 'dashboard'). Matched by exact id or prefix, like the tab-active condition.
   */
  observationTab?: string;
  /**
   * For requiresObservation: seconds the value must read true continuously
   * while the observation tab is active before it latches. Gives the operator
   * time to actually read the panel instead of the checklist ticking the
   * instant the tab opens. Leaving the tab or a false frame resets the run.
   * Counted in evaluation time like maintainDuration. Defaults to
   * DEFAULT_OBSERVATION_DWELL_SECONDS; 0 latches on the first true frame.
   */
  observationDwellSeconds?: number;

  /** Additional context-specific parameters */
  [key: string]: unknown;
}

/**
 * Configuration for time-based point deduction on objective completion
 */
export interface TimePenalty {
  /** Elapsed scenario time (in seconds) after which penalty applies */
  elapsedTimeThreshold: number;
  /** Fixed number of points to deduct */
  pointsDeducted: number;
  /** Optional message explaining the deduction */
  message?: string;
  /**
   * Measure the threshold from the moment the objective's countdown started (needs
   * `timeLimitSeconds`), not from the scenario start. Skipped once the countdown has expired,
   * because the timeout penalty already applied.
   */
  sinceActivation?: boolean;
}

/**
 * Single condition that must be satisfied
 */
/** Seconds the player must stand at a unit for it to count as read (unit-read) */
export const UNIT_READ_DWELL_SECONDS = 3;

/**
 * Default dwell for requiresObservation conditions (see
 * ConditionParams.observationDwellSeconds): long enough to read a panel,
 * short enough not to feel like the checklist is stuck.
 */
export const DEFAULT_OBSERVATION_DWELL_SECONDS = 2;

/**
 * How long a requiresObservation read may go false on the observation tab
 * before the dwell resets. The 1 s LEO position throttle puts one transient
 * low frame into every second of a pass; without a grace no C/N dwell could
 * ever be read on a LEO downlink. Leaving the tab still resets at once.
 */
export const OBSERVATION_DWELL_GRACE_SECONDS = 0.5;

export interface Condition {
  /** Type of condition to check */
  type: ConditionType;
  /**
   * Optional stable identifier, unique within the objective. A `decision`
   * condition names the requiresObservation conditions it depends on by this
   * id (params.evidence), so the player cannot decide before looking.
   */
  id?: string;
  /** Human-readable description */
  description: string;
  /** Hint or tip to help achieve the condition (optional). Each line is one stage; the hint window shows them one at a time */
  hint?: string;
  /**
   * Free "what to do next" line shown under the row while it is open and its objective is active
   * (no points penalty, unlike `hint`). One short sentence naming where to act.
   */
  next?: string;
  /**
   * Where in the world this row's work happens, shown as a muted suffix on its checklist row and listed on the
   * campaign's "where is it" page (src/objectives/where-locator.ts). Name an object or a place, for example
   * `Logbook > Worksheets`; C4 and C5 use tab and card names. Replaces the automatic "(check it on the X tab)" suffix.
   */
  where?: string;
  /** Wiring diagram tiles required together in a single recorded selection. */
  diagramSelection?: { include: string[]; exclude?: string[] };
  /**
   * A world target to pulse once, the first time this row's objective becomes active and until the player opens
   * the target (src/objectives/locate-pulse.ts). Matches a `data-locate` attribute, for example `kit:logbook`.
   */
  locate?: string;
  /**
   * If true, this condition is still enforced for objective completion but is
   * NOT rendered as a row in the checklist. Used to require the operator be on
   * the correct tab without spelling out which tab (qualified-operator scenarios
   * expect the player to know where to look).
   */
  hidden?: boolean;
  /** Parameters specific to this condition type */
  params?: ConditionParams;
  /**
   * Whether this condition must be maintained (true) or just achieved once
   * (false). With no maintainDuration, true means "must still hold when the
   * objective completes" (Phase 27 B8); before, it latched after one tick.
   */
  mustMaintain: boolean;
  /**
   * Phase 27 B1: when the condition already reads true on the frame its
   * objective activates, it counts only after the watched value changes (or
   * the condition goes false once) after activation, so a start state that
   * matches the target does not tick the row for the player.
   * Default: ON for set-type conditions (SET_TYPE_CONDITIONS in
   * condition-semantics.ts) unless an earlier objective in the chain already
   * asked for the same setting; OFF for verify/observation/status conditions.
   * Set false to opt out (the row confirms a state the player is not asked to
   * make), true to force it on a verify-type row.
   */
  requiresChange?: boolean;
  /**
   * Minimum time (in seconds) the condition must be maintained before
   * considered complete. Since Phase 27 B3 the hold accrues only while the
   * objective's tab-active siblings are on and its observation siblings have
   * been observed: a "watch it for 20 s" row counts only while watching.
   */
  maintainDuration?: number;
  /**
   * If true, condition must remain satisfied until ALL conditions in the objective are complete.
   * If the condition becomes unsatisfied before objective completion, it will need to be re-satisfied.
   * Takes precedence over maintainDuration for maintenance behavior.
   */
  maintainUntilObjectiveComplete?: boolean;
}

/**
 * Objective containing one or more conditions
 */
export interface Objective {
  /** Unique identifier for this objective */
  id: string;
  /** NICE Framework codes this objective aligns with (e.g., ['K0645', 'T0153']) */
  nice?: string[];
  /** Display name shown to user */
  title: string;
  /** Detailed description of what the student must do */
  description: string;
  /** Optional: Ground station ID this objective is associated with */
  groundStation?: string;
  /** Array of conditions that must all be satisfied */
  conditions: Condition[];
  /** Whether all conditions must be met simultaneously (AND) or any one (OR) */
  conditionLogic?: 'AND' | 'OR';
  /** Optional: Points awarded for completing this objective */
  points?: number;
  /** Optional: Whether this objective is optional */
  isOptional?: boolean;
  /** Prerequisites - objective IDs that must be completed before this becomes active */
  prerequisiteObjectiveIds?: string[];
  /** Optional time limit in seconds for this objective */
  timeLimitSeconds?: number;
  /**
   * When the timer starts: 'on-activate' (default), 'on-scenario-load', or
   * 'on-pass-phase' (Phase 35 D9: when the objective's satellite-pass-phase
   * row latches, e.g. a 2:00 secure-after-LOS countdown)
   */
  timerStartTrigger?: 'on-activate' | 'on-scenario-load' | 'on-pass-phase';
  /**
   * Whether running out of time fails the scenario. Default false: expiry
   * stops the timer and deducts `timeoutPenaltyPoints`, and the objective can
   * still be completed. Set true only where time pressure is the lesson.
   */
  timeoutFails?: boolean;
  /**
   * Unrecoverable-state check. While the objective is active and incomplete, a true result fails it at once with
   * `failMessage` (a function so the text can quote live numbers). Must only be true when no player action can still
   * satisfy the objective; a false positive ends a run that could have been won.
   */
  failWhen?: Condition;
  failMessage?: string | (() => string);
  /** Points deducted when the timer runs out (non-fatal). Default: half the objective's points, rounded up */
  timeoutPenaltyPoints?: number;
  /** Optional time penalty: deducts points if completed after elapsed time threshold */
  timePenalty?: TimePenalty;
  /** If true, scenario timer will not start until this objective is completed */
  freezesScenarioTimer?: boolean;
  /**
   * Authoring intent for the objective-intent lint
   * (test/campaigns/nats-objective-intent.test.ts). 'confirm' marks an
   * objective whose rows are meant to be true already (confirm a pre-staged
   * state), so the lint does not flag them as completing before the player
   * acts. Default: the objective asks the player to do something.
   */
  intent?: 'confirm';
  /**
   * Phase 27 Q4: a real-world wait the scenario compresses (a crew maintenance
   * window, a pass window, a rain cell). Offers a one-shot skip control in the
   * command bar while this objective is active; the skip advances scenario
   * AND run time (weather, thermal settling, sim timers and holds all
   * progress) and is logged in the Ops Log.
   *
   * Phase 28 D1: the skip runs to the end of the hold and stops there. The
   * end is read from the objective's own rows: a `scenario-time-reached`
   * clock time, a `weather-event-ended` event end, or the time left on its
   * `maintainDuration` holds (the latest of these). The button says where it
   * lands ("Skip to 10:00", "Skip 7 min"). While the wait is on (setup done,
   * hold running) the mission countdown and the objective's own countdown are
   * held, so waiting it out and skipping score the same.
   */
  timeSkip?: ObjectiveTimeSkip;
}

/** Objective.timeSkip */
export interface ObjectiveTimeSkip {
  /**
   * Fallback only: simulated minutes to advance when the objective has no
   * row that says when the wait ends (no scenario-time-reached,
   * weather-event-ended or maintainDuration row). Ignored otherwise.
   */
  minutes?: number;
  /** What the wait is, for the button tooltip and the Ops Log ("crew maintenance window") */
  label?: string;
  /**
   * Offer the skip only once every other condition of the objective is met
   * (everything except quizzes and clock-gated rows such as
   * weather-event-ended): set up first, then skip the wait. Default false:
   * offered as soon as the objective is active.
   */
  availableAfterConditions?: boolean;
}

/** An objective wait the command bar can skip right now (ObjectivesManager.getAvailableTimeSkip) */
export interface TimeSkipOffer {
  objectiveId: string;
  /** Scenario time the skip covers: the rest of the hold, ms */
  deltaMs: number;
  /** Station-clock ms the skip stops at when the hold ends on the clock, else null */
  landsAtMs: number | null;
  /** What the wait is ("rain cell"), for the tooltip and the Ops Log */
  label: string;
}

/**
 * Runtime state for tracking objective progress
 */
export interface ObjectiveState {
  /** Reference to the objective definition */
  objective: Objective;
  /** Whether this objective is currently active (prerequisites met) */
  isActive: boolean;
  /** Timestamp when objective became active */
  activatedAt?: number;
  /** Whether this objective has been completed */
  isCompleted: boolean;
  /** Timestamp when objective was first achieved */
  completedAt?: number;
  /** Current state of each condition */
  conditionStates: ConditionState[];
  /** Whether this objective has failed (e.g., timer expired) */
  isFailed: boolean;
  /** Timestamp when objective failed */
  failedAt?: number;
  /** Remaining time in seconds (countdown timer) */
  timeRemainingSeconds?: number;
  /** Whether timer is currently running */
  isTimerRunning: boolean;
  /** The timer ran out on a non-fatal objective; it is still open, now in overtime */
  timedOut?: boolean;
  /** Whether a time penalty was applied on completion */
  timePenaltyApplied?: boolean;
  /** Points deducted due to time penalty */
  timePenaltyPoints?: number;
  /** Points deducted from requesting hints (50% of objective points if any hint requested) */
  hintPenaltyPoints?: number;
  /** The objective's one-shot timeSkip has been used (Phase 27 Q4) */
  timeSkipUsed?: boolean;
}

/**
 * Runtime state for tracking individual condition progress
 */
export interface ConditionState {
  /** Reference to the condition definition */
  condition: Condition;
  /** Whether this condition is currently satisfied */
  isSatisfied: boolean;
  /** Timestamp when condition was first satisfied */
  satisfiedAt?: number;
  /** How long (in seconds) the condition has been continuously satisfied */
  maintainedDuration: number;
  /** Whether this condition's maintenance requirement has been met */
  isMaintenanceComplete: boolean;
  /** History of when condition was lost (for debugging/analysis) */
  lostTimestamps?: number[];
  /** Whether a hint was requested for this condition */
  hintRequested?: boolean;
  /**
   * For requiresObservation conditions: latches true once the value has been
   * observed on the correct tab. After that the condition counts as satisfied
   * regardless of tab or live value.
   */
  observed?: boolean;
  /**
   * For requiresObservation conditions: seconds the value has read true on
   * the observation tab. Reset to 0 off-tab, or once a false gap outlasts
   * OBSERVATION_DWELL_GRACE_SECONDS; the condition latches at the dwell.
   */
  observedSeconds?: number;
  /**
   * For requiresObservation conditions: seconds the value has read false on
   * the observation tab since it last read true. A gap shorter than the
   * grace keeps the dwell (one throttled low frame a second on a LEO pass).
   */
  observedGapSeconds?: number;
  /**
   * For conditions with a cnHoldSeconds hold: seconds the live reading has
   * been continuously inside the band. Reset to 0 by a frame outside it.
   */
  heldSeconds?: number;
  /**
   * Phase 27 B1 (requiresChange). undefined: not evaluated since activation.
   * false: it read true on the activation frame and has not changed since, so
   * it does not count yet. true: free to count.
   */
  changeArmed?: boolean;
  /** Phase 27 B1: the watched value on the activation frame (valueSnapshot) */
  changeBaseline?: string;
  /** Initial setting, absent in legacy checkpoints. Switches use their boolean state. */
  missionStartValue?: string;
  /** Last value written by a scenario event, ineligible for early credit. */
  scriptedValue?: string;
  /**
   * Phase 27 B5: seconds a hidden tab-active row has been the only thing
   * (besides quizzes) holding its objective up; the checklist names the tab
   * once this passes TAB_HINT_DELAY_SECONDS.
   */
  tabHintSeconds?: number;
  /**
   * Phase 29 D10, receiver-relocked: the modem has been seen without lock
   * since the watch started. Latches; the row then ticks on the next lock.
   */
  lockLostSeen?: boolean;
  /** unit-read: seconds at the unit on this visit. Stops counting once the unit has been read. */
  unitReadSeconds?: number;
  /**
   * Phase 35 D3: seconds an observation-gated row has read true live while its
   * tab (or station) is not the active one. At OFF_TAB_NUDGE_SECONDS the row
   * says so and OBJECTIVE_OBSERVATION_PENDING fires once.
   */
  liveOffTabSeconds?: number;
  /** Phase 35 D3: the off-tab nudge has fired for this row (reset when the row is observed) */
  offTabNudged?: boolean;
  /** Phase 35 D9, satellite-pass-phase: elevation at the previous evaluation */
  passPrevElevation?: number;
  /** Phase 35 D9: the satellite has been seen above the receivable elevation */
  passSeenAbove?: boolean;
  /** Phase 35 D9: the satellite has been seen past culmination above the mask */
  passPastCulmination?: boolean;
  /** Phase 35 D9: the requested phase has been reached (latched) */
  passPhaseLatched?: boolean;
}

/** Phase 35 D3: live-true seconds off the row's tab before the checklist says where to read it */
export const OFF_TAB_NUDGE_SECONDS = 5;

/**
 * Phase 27 B5: how long a hidden tab-active row may be the only blocker before
 * the checklist says which tab to open. Long enough that a qualified operator
 * who knows where to look never sees it; short enough that a stuck one is not
 * left guessing.
 */
export const TAB_HINT_DELAY_SECONDS = 15;
