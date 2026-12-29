import { Character, Emotion } from '@app/modal/character-enum';
import type { Objective } from '@app/objectives/objective-types';
import type { ScenarioData } from '@app/ScenarioData';
import type { dBm } from '@app/types';
import { getAssetUrl } from '@app/utils/asset-url';
import { vermontGroundStation } from './ground-stations';
import { spindrift10Satellite, tidemark1Satellite, tidemark2Satellite } from './satellites';

/**
 * NATS Level 17: "Solar Event"
 *
 * Phase: Crisis Operations (Phase 3, Scenario 1 of 8)
 * Time Pressure: The transit window is fixed - the clock is astronomy's, not ours
 * Calculation Required: NO
 * New Mechanic: sun-transit weather event (engine: skyNoiseDegradation on the
 *   RX path, rise-peak-fall profile, RX-only)
 *
 * NICE Framework Alignment:
 * Tasks, each shown by a scored step:
 *   - T0153: Monitor network capacity and performance
 *   - T0431: Check system hardware availability, functionality, integrity, and efficiency
 *   - T1606: Prepare impact reports
 *
 * Primary Codes:
 *   - K0751: Knowledge of system threats
 *   - K0689: Knowledge of network infrastructure principles and practices
 *
 * Supporting Codes:
 *   - K1032: Knowledge of satellite-based communication systems
 *   - S0593: Skill in handling incidents
 *
 * Premise: The semiannual sun transit window on TIDEMARK-1 from VT-01. The Sun
 * crosses the antenna boresight for ~5 minutes, raising the system noise
 * temperature until the demodulator briefly loses the carrier. The event is
 * predicted, contractually excused (with advance notice), and unfixable.
 *
 * The first Phase 3 lesson inverts every prior scenario: the right answer is to
 * accept degradation. Notify before, hold configuration during, verify and
 * document after. The only failure modes are panic actions and a late
 * notification.
 *
 * Tone: Crisis-phase operational. Dana briefing + sign-off, Marcus one
 * spacecraft-side confirmation. All quizzes SYSTEM. 4 clips.
 *
 * Sim notes:
 *   - Transit timing (nats-r3-s17-F1, decision D5): the engine has no solar
 *     ephemeris for legacy GEO birds (DEV-PROP-04), so the geometry was
 *     computed offline: the Sun crosses TIDEMARK-1 (53 W, Az 153.1 El 35.1
 *     from VT-01) on 1-4 March 2026 at about 10:32-10:38 EST; on 2 March
 *     (day 2 of 4) it is within ~0.7 deg of boresight 10:32:30-10:37:15, peak
 *     ~10:35:00. The prediction sheet carries those times, and
 *     'stand-by-for-window', a skippable hold, ends at its 10:32:30.
 *   - weatherEvents 'sun-transit': 10:31:20 to 10:38:20, the time the Sun needs
 *     to cross the main beam. Closest approach 0.35 deg at 10:34:50. It starts
 *     then for every player who sends the notice before it, and as soon as
 *     the notice is out for a later one.
 *   - The rise comes from the solar flux measured on this date and the dish's
 *     own beam (src/weather/solar-noise.ts): first noise 10:31:35, 2 dB 10:31:47,
 *     peak 20.1 dB, under 1 dB by 10:38:00. The link has 8.9 dB over the demod
 *     threshold, so the carrier is lost from 10:32:27 to 10:37:13 - the sheet's
 *     window. It self-recovers. Uplink is unaffected by design.
 *   - Custom-evaluator conditions (onset >2 dB, cleared <1 dB) read
 *     skyNoiseDegradation_dB via the window.signalRange handle (no imports -
 *     avoids manager import cycles). The peak row is 'weather-event-peaked'
 *     (the closest approach) and the relock row 'receiver-relocked' watching
 *     from onset (Phase 29 D10).
 */

/** Current sky-noise degradation (dB) on VT-01's antenna, 0 if unavailable. */
const vt01SkyNoise = (): number => {
  const w = window as unknown as {
    signalRange?: {
      simulationManager?: {
        groundStations?: Array<{
          state?: { id?: string };
          antennas?: Array<{ state?: { skyNoiseDegradation_dB?: number } }>;
        }>;
      };
    };
  };
  const gs = w.signalRange?.simulationManager?.groundStations?.find((g) => g.state?.id === 'VT-01');
  return gs?.antennas?.[0]?.state?.skyNoiseDegradation_dB ?? 0;
};

export const scenario17Data: ScenarioData = {
  id: 'nats-scenario17',
  prerequisiteScenarioIds: ['nats-scenario16'],
  url: 'nats/scenarios/nats-scenario17',
  imageUrl: 'nats/17/card.webp',
  number: 17,
  title: 'Solar Event',
  subtitle: 'Sun Transit Outage',
  duration: '25-30 min',
  difficulty: 'intermediate',
  missionType: 'Environmental Operations',
  description: `The semiannual sun transit window arrives this morning. For about five minutes the Sun passes directly behind TIDEMARK-1 as seen from Vermont, so the antenna stares into a 56,000-kelvin noise source at full gain. The noise floor climbs, the margin collapses, and near the peak the demodulator will lose the carrier.<br><br>Nothing is broken, and nothing can be fixed. The prediction sheet gives the timing to the minute, the SLA excuses the event if you give advance notice, and the geometry resolves itself.<br><br>Your job is discipline: notify the customer before the window, hold the configuration through it, verify the recovery, and document what actually happened. The only way to fail a sun transit is to fight one.`,
  equipment: ['9-meter C-band Antenna', 'RF Front End', 'Spectrum Analyzer', 'RX/TX Modems', 'Sun Transit Prediction Sheet'],
  timeLimitSeconds: 30 * 60,
  settings: {
    isSync: true,
    // Brief: Monday 1022 local, spring transit series day 2 of 4 (window
    // ~1032:30-1037:30, computed for VT-01 / TIDEMARK-1 at 53 W)
    scenarioStartDate: '2026-03-02',
    scenarioStartWallTime: '10:22:00',
    groundStations: [
      {
        ...vermontGroundStation,
      },
    ],
    satellites: [tidemark1Satellite, tidemark2Satellite, spindrift10Satellite],
    weatherEvents: [
      {
        id: 'tm1-sun-transit',
        groundStationId: 'VT-01',
        type: 'sun-transit',
        severity: 'severe',
        // The Sun keeps its own time, but never runs past a slow player: on a
        // plain clock the transit was over while they were still on the
        // quizzes, and 'Sky Noise Rising' could never tick
        startAfterObjectiveId: 'stand-by-for-window',
        startTime: 0,
        earliestStartTime: 560, // 10:31:20
        duration: 420, // The Sun crosses the main beam, 0.91 deg either side
        // From the solar ephemeris for this date, station and satellite
        closestApproachDeg: 0.35,
        // Told, not used: the rise is computed (WeatherManager.updateSunTransit_)
        linkMarginDegradation: 20,
      },
    ],
    missionBriefUrl: 'https://docs.signalrange.space/campaign-1/scenario-17?content-only=true&dark=true',
    isExtraSatellitesVisible: true,
  },
  objectives: [
    // ============================================================
    // MISSION PREPARATION
    // ============================================================
    {
      id: 'review-mission-brief',
      nice: ['K0645'],
      title: 'Review Transit Prediction',
      description: 'Open the shift brief and the sun transit prediction sheet.',
      groundStation: 'VT-01',
      freezesScenarioTimer: true,
      prerequisiteObjectiveIds: [],
      conditions: [
        {
          type: 'mission-brief-opened',
          description: 'Brief Opened',
          params: { boxId: 'mission-brief' },
          mustMaintain: false,
        },
        {
          type: 'status-check',
          description: 'Acknowledge the Window',
          params: {
            character: Character.SYSTEM,
            question: 'The transit window opens this morning, and the pre-event checklist has to be done before it does. Ready?',
            options: ['Acknowledged - prediction sheet reviewed, pre-event checklist starting now.'],
            reviewHint: 'Check the window start and the remaining pre-event tasks in the brief.',
            correctIndex: 0,
            explanation: "The window doesn't move for anyone. Everything before the window is preparation, and everything during the window is discipline.",
            pointPenalty: 0,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'select-vermont-station',
      nice: ['S0421'],
      title: 'Open VT-01',
      description: 'Select the Vermont Ground Station.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['review-mission-brief'],
      timeLimitSeconds: 1 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'ground-station-selected',
          description: 'VT-01 Selected',
          params: { groundStationId: 'VT-01' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },

    // ============================================================
    // PHASE 1: PRE-WINDOW BASELINE AND UNDERSTANDING
    // ============================================================
    {
      id: 'baseline-dashboard',
      nice: ['T0153', 'K0741'],
      title: 'Pre-Transit Baseline',
      description: "Check the dashboard for a clean board before the window opens. Any alarm you see now isn't the transit.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['select-vermont-station'],
      timeLimitSeconds: 1 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          hidden: true,
          description: 'Dashboard Open',
          params: { tab: 'dashboard' },
          mustMaintain: true,
        },
        {
          type: 'status-check',
          description: 'Baseline State',
          params: {
            character: Character.SYSTEM,
            question: "Why does a clean baseline matter more than usual before today's transit?",
            options: [
              'Anything odd after the window opens gets blamed on the Sun, and a clean board first helps you tell a new fault from an old one',
              'The baseline calibrates the prediction sheet, so the peak time only holds if the C/N reading matches the sheet before onset',
              'The SLA exclusion requires a baseline record, so a clean board timestamped before the window opens is the contractual proof',
              'It matters less than usual, because the transit resets the noise floor and the pre-window baseline stops applying at onset',
            ],
            reviewHint: 'Consider how you would distinguish a new equipment fault from the predicted event.',
            correctIndex: 0,
            explanation:
              "Predictable events make good cover for a hidden fault, because everyone expects alarms during them. From a clean board you can compare each new alarm with the prediction. Sky noise, degraded margin and loss of lock on this carrier belong to the Sun. Anything else, or anything that doesn't clear as the noise falls, is a fault to check and report.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'transit-geometry-quiz',
      nice: ['K1032', 'K0751'],
      title: 'Transit Geometry',
      description: 'Answer the check on what physically degrades the link during a sun transit.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['baseline-dashboard'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'The Physics',
          params: {
            character: Character.SYSTEM,
            question: 'What actually degrades the link during a sun transit?',
            options: [
              'The Sun (about 56,000 K at C-band) passes through the beam behind the satellite, so noise soars and C/N collapses; the signal is unchanged',
              'Solar radiation pressure, peaking near the equinox, pushes the satellite off station, so the antenna beam misses it and C/N collapses',
              'The Sun, sitting behind the satellite, physically blocks the radio path, so the carrier is shadowed, the noise is unchanged and C/N collapses',
              'Solar heating of the feed, about five minutes at full sun, detunes the LNB local oscillator, so the carrier walks off the demodulator',
            ],
            reviewHint: 'Trace what enters the dish when the Sun passes behind the satellite.',
            correctIndex: 0,
            explanation:
              "The carrier power never changes; the noise underneath it rises. That's why nothing on the ground or the spacecraft can fix it: the antenna is pointed at the satellite, and the Sun is standing directly behind it.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'transit-predictability-quiz',
      nice: ['K0751', 'K0689'],
      title: 'Why It Is Predictable',
      description: 'Answer the check on the seasonal pattern that makes transits plannable.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['transit-geometry-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'The Season',
          params: {
            character: Character.SYSTEM,
            question: 'When do sun transits occur for a GEO satellite, and for how long?',
            options: [
              'Twice a year near the equinoxes, a few minutes a day for several days, at times you can compute years ahead',
              'Whenever solar activity peaks, for a few minutes during a flare, at times only the space weather feed can call',
              'Once a year at the summer solstice, for several hours around local noon, at times you can compute from the station latitude',
              'Only during solar eclipses, for a few minutes while the Moon shadows the satellite, at times you can compute years ahead',
            ],
            reviewHint: 'Review the seasonal prediction sheet and distinguish a daily crossing from the entire season.',
            correctIndex: 0,
            explanation:
              "It's pure geometry: around each equinox the Sun crosses the geostationary arc as seen from your latitude. Every teleport publishes its transit calendar, which is why a late customer notification is an operator failure and never a surprise.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'baseline-rx-check',
      nice: ['T0153', 'K0773'],
      title: 'Baseline RX Snapshot',
      description:
        "On the RX Analysis tab, record the healthy link before the window: beacon present, receiver locked, and C/N at least 10 dB. Read the C/N off the panel, because you'll want it for the impact record.",
      groundStation: 'VT-01',
      intent: 'confirm',
      prerequisiteObjectiveIds: ['transit-predictability-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          hidden: true,
          description: 'RX Analysis Open',
          params: { tab: 'rx-analysis' },
          mustMaintain: true,
        },
        {
          type: 'signal-detected',
          description: 'TIDEMARK-1 Beacon Present',
          params: {
            signalId: 'TIDEMARK-1-Beacon',
            minPower: -100 as dBm,
            requiresObservation: true,
            observationTab: 'rx-analysis',
          },
          mustMaintain: true,
        },
        {
          type: 'receiver-signal-locked',
          description: 'Receiver Locked',
          params: { modemNumber: 1, requiresObservation: true, observationTab: 'rx-analysis' },
          mustMaintain: true,
        },
        {
          type: 'receiver-snr-threshold',
          description: 'Baseline C/N ≥ 10 dB',
          params: { minCNRatio: 10, requiresObservation: true, observationTab: 'rx-analysis' },
          mustMaintain: true,
        },
        {
          // The baseline-C/N read the audit asked for (s17-F3, Phase 27 Q3):
          // ledger 13.0 dB raw C/N on VT-01's own TIDEMARK-1 carrier
          // (nats-scenario17.json), about 8.3 dB over the ~4.7 dB lock point (D9)
          type: 'status-check',
          description: 'Baseline C/N Read',
          params: {
            character: Character.SYSTEM,
            question: 'What C/N does RX modem 1 show on the TIDEMARK-1 carrier before the window opens?',
            options: ['About 13 dB', 'About 8 dB', 'About 4 dB', 'About 29 dB'],
            reviewHint: 'Read the pre-event C/N on the modem assigned to the customer.',
            correctIndex: 0,
            explanation:
              'About 13 dB. QPSK 3/4 needs a Required Es/N0 of 5.0 dB on the modem. Es/N0 sits about 0.8 dB above Raw C/N and the modem wants a 0.5 dB acquisition margin, so it acquires lock from about 4.7 dB C/N and holds it down to about 3.7 dB. The predicted noise rise of about 20 dB at the peak is far more than that margin, which is why the carrier will drop for about five minutes, and why the impact record starts from this number.',
            pointPenalty: 5,
            documentLine: 'Baseline before transit: RX modem 1 locked, C/N about 13 dB',
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'why-not-handover-quiz',
      nice: ['K0721'],
      title: 'The Handover Question',
      description: 'Decide, and be ready to defend, why the traffic stays on VT-01 through the window.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['baseline-rx-check'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Hold or Move',
          params: {
            character: Character.SYSTEM,
            question: 'A handover to ME-02 would dodge the transit. Why is riding through still the right call?',
            options: [
              'The dip is brief, predicted and SLA-excluded with notice, a handover costs two transfers, and ME-02 has its own transit anyway',
              "ME-02 can't see TIDEMARK-1 at a usable elevation, so a handover would swap a five-minute dip for a link with no margin at all",
              'Handover during any weather event is prohibited by SOP, and the SLA counts the transfer itself, not the fade',
              "It isn't the right call, because a handover dodges the dip entirely and two clean transfer events cost less than one lock loss",
            ],
            reviewHint: 'Compare the planned service impact with the costs and constraints of transferring traffic.',
            correctIndex: 0,
            explanation:
              "This is the same lesson as a rain fade, sharpened: escape has a price, and here the thing you'd escape costs less than the escape. Every station on the arc takes its transits, so the answer at constellation level is notification discipline, not musical chairs.",
            pointPenalty: 5,
            preserveOptionOrder: true,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'notify-customer-quiz',
      nice: ['S0593'],
      title: 'Pre-Event Notification',
      description: 'Send the customer notice BEFORE the window opens. The notice is the SLA action, and a notice sent after the window opens voids the SLA exclusion.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['why-not-handover-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      // The one deadline the transit has: notice must precede window-open
      timeoutFails: true,
      conditions: [
        {
          type: 'status-check',
          description: 'The Notice',
          params: {
            character: Character.SYSTEM,
            question: 'Which notification goes to SeaLink ops right now?',
            options: [
              'Predicted solar transit on TIDEMARK-1, with window and peak times. Expect about 5 minutes of carrier loss around the peak, self-recovering. SLA advance notice.',
              "TIDEMARK-1 will see an outage this morning, times to follow. Carrier loss is possible, duration unknown. We'll advise you when it clears.",
              'No notification before the window, because the SLA excludes solar events automatically. The transit record goes in the monthly report.',
              'Notification after the window closes, with the measured impact attached. Actual lock-loss duration and peak degradation. This is the SLA record of the event.',
            ],
            reviewHint: 'Check the notification schedule and the impact forecast for this stage of the event.',
            correctIndex: 0,
            explanation:
              'The notice is specific, timed and actionable, and it goes out before the event: expect degraded margin, and service recovers without intervention. The SLA exclusion depends on advance notice, so a notification timestamped after the window opens is contractually worthless.',
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 2: THE WINDOW
    // ============================================================
    {
      // Waits for the sheet's window-open on the station clock, so the sim's
      // onset lands on the prediction (nats-r3-s17-F1). Skippable; the mission
      // countdown is held while it waits (Phase 28 D1)
      id: 'stand-by-for-window',
      nice: ['T0153'],
      title: 'Stand By for the Window',
      description:
        'The notice is out. Hold the configuration until the window opens at 10:32:30 on the station clock, or use the skip control in the command bar. The mission clock is held while you wait, so both score the same.',
      groundStation: 'VT-01',
      // A watch: the uplink row is meant to stay as it is
      intent: 'confirm',
      prerequisiteObjectiveIds: ['notify-customer-quiz'],
      timeLimitSeconds: 12 * 60,
      timerStartTrigger: 'on-activate',
      timeSkip: { label: 'pre-transit standby' },
      conditions: [
        {
          type: 'tx-modem-transmitting',
          description: 'Uplink Untouched - Modem Transmitting',
          requiresChange: false,
          mustMaintain: true,
        },
        {
          type: 'scenario-time-reached',
          description: 'Window Opens (10:32:30)',
          params: { scenarioTime: '10:32:30' },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'observe-onset',
      nice: ['T0153', 'S0648'],
      title: 'Confirm Predicted Onset',
      description: 'The window is opening. Check that the rise in sky noise matches the prediction sheet.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['stand-by-for-window'],
      timeLimitSeconds: 6 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'custom',
          description: 'Sky Noise Rising (transit underway)',
          params: {
            evaluator: () => vt01SkyNoise() > 2,
          },
          mustMaintain: false,
        },
        {
          type: 'status-check',
          description: 'Onset Read',
          params: {
            character: Character.SYSTEM,
            question: "The sky noise climbed as the prediction sheet's window opened. What does that agreement buy you?",
            options: [
              'Confidence that this is the predicted transit, not a coincidental fault, because the alarm tracking the sheet is the diagnosis',
              'Nothing, because every alarm still gets the full fault-isolation procedure and the sheet only tells you when to start it',
              "Permission to mute the transmit chain, because the sheet says the satellite can't hear our uplink for the next five minutes",
              "A reason to repoint the dish and check the geometry, because the sheet gives the Sun's position and the dish can simply step off it",
            ],
            reviewHint: 'Compare the measured onset with the predicted geometry and other possible causes.',
            correctIndex: 0,
            explanation:
              "The prediction is the baseline. When the onset lands within a minute of the sheet and the profile matches it, that's a healthy station experiencing astronomy. A deviation from the sheet is what would demand investigation.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'ride-through-peak',
      nice: ['S0593', 'K0689'],
      title: 'Hold Through the Peak',
      description:
        'Sky noise is approaching its peak, and the demodulator will lose the carrier. Hold the configuration: leave the uplink exactly as it is, make no receive changes, and wait it out.',
      groundStation: 'VT-01',
      // A watch: the uplink and tracking rows are meant to stay as they are
      intent: 'confirm',
      prerequisiteObjectiveIds: ['observe-onset'],
      timeLimitSeconds: 5 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          // Ticks at the closest approach (10:34:50, ~10:35 on the sheet), when the sky noise starts falling. A >6 dB threshold fired
          // ~90 s before the peak and opened Verify Self-Recovery while the
          // Sun was still closing on boresight (nats-r4-s17-F1, Phase 29 D10)
          type: 'weather-event-peaked',
          description: 'Transit Peak Passed (sky noise falling)',
          params: { weatherEventId: 'tm1-sun-transit' },
          mustMaintain: false,
        },
        {
          type: 'tx-modem-transmitting',
          description: 'Uplink Untouched - Modem Transmitting',
          // Keep it so (Q2): never move these to tick them
          requiresChange: false,
          mustMaintain: true,
        },
        {
          type: 'buc-unmuted',
          description: 'BUC Stays Unmuted',
          requiresChange: false,
          mustMaintain: true,
        },
        {
          type: 'hpa-enabled',
          description: 'HPA Stays Enabled',
          requiresChange: false,
          mustMaintain: true,
        },
        {
          type: 'antenna-tracking-mode-set',
          description: 'Program-Track Held (no chasing)',
          params: { trackingMode: 'program-track' },
          requiresChange: false,
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'peak-behavior-quiz',
      nice: ['K0689', 'K1032'],
      title: 'What the Peak Looks Like',
      description: 'Confirm your read of the link at maximum degradation.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['ride-through-peak'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Peak Read',
          params: {
            character: Character.SYSTEM,
            question: 'Near the peak the receiver loses carrier lock. What is true about the link right now?',
            options: [
              'The downlink is buried in solar noise at our antenna only, the uplink is fine, and the demodulator relocks as the Sun moves off',
              'The link is down in both directions at our station only, because the uplink is blinded too, and both relock when the Sun moves off',
              'The transponder is saturated by solar energy at the satellite, so every station on TIDEMARK-1 is down and it relocks after the peak',
              'The carrier is gone from the demodulator and the uplink is fine, but the receiver must be re-acquired by hand after the window',
            ],
            reviewHint: 'Check which indicators depend on receiver lock and which describe station health independently.',
            correctIndex: 0,
            explanation:
              'A sun transit is a receive-side event at one station. The uplink never flinched, which is exactly why the transmit chain stays untouched. Anything you "fix" now becomes a real problem you created during a fake one.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 3: RECOVERY AND DOCUMENTATION
    // ============================================================
    {
      id: 'verify-recovery',
      nice: ['T0153', 'T0431'],
      title: 'Verify Self-Recovery',
      description: 'The Sun is moving off boresight. Confirm the link recovers to baseline with no operator action: wait for the sky noise to clear and the receiver to relock.',
      groundStation: 'VT-01',
      // Waits on the Sun, confirms a recovery the player does not make
      intent: 'confirm',
      prerequisiteObjectiveIds: ['peak-behavior-quiz'],
      timeLimitSeconds: 6 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'custom',
          description: 'Sky Noise Cleared (<1 dB)',
          params: {
            evaluator: () => vt01SkyNoise() < 1,
          },
          mustMaintain: false,
        },
        {
          // Lock lost, then regained (Phase 29 D10). The watch starts at
          // onset: the r4 drop began before the peak, so a watch from this
          // step would miss it (nats-r4-s17-F1)
          type: 'receiver-relocked',
          description: 'Receiver Re-Locked (after the drop)',
          params: { modemNumber: 1, lockLostAfterObjectiveId: 'observe-onset' },
          mustMaintain: true,
        },
        {
          type: 'receiver-snr-threshold',
          description: 'C/N Back at Baseline (≥ 10 dB)',
          params: { minCNRatio: 10 },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'post-event-sweep',
      nice: ['T0153', 'K0741'],
      title: 'Post-Event Alarm Sweep',
      description: "Check that the board is clean again. Any alarm still showing isn't the Sun.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-recovery'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          hidden: true,
          description: 'Dashboard Open',
          params: { tab: 'dashboard' },
          mustMaintain: true,
        },
        {
          type: 'status-check',
          description: 'Clean Exit',
          params: {
            character: Character.SYSTEM,
            question: 'What are you specifically looking for in the post-window board check?',
            options: [
              'Any alarm that stays after the sky noise has faded, because the transit explains the noise and the lost lock and nothing else',
              'Confirmation that the sky-noise alarm is latched, because the report needs the peak value held on the board for the record',
              'Nothing new, because recovery was already verified at the receiver and the board only repeats what RX Analysis showed',
              'Elevated BUC temperature from the solar exposure, because five minutes of full sun on the feed heats the whole chain',
            ],
            reviewHint: 'Compare the current board with the baseline and the predicted end time.',
            correctIndex: 0,
            explanation:
              'The lock comes back near the end of the predicted window, and the last of the sky noise fades within about a minute after that. An alarm that is still there once the noise is gone has another cause, and now is when you catch it.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'marcus-confirm',
      nice: ['K1032'],
      title: 'Spacecraft-Side Confirmation',
      description:
        "Answer the check on what Halifax's spacecraft telemetry (the satellite's own health data) should have shown, to confirm the spacecraft view matches the ground view.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['post-event-sweep'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Two Views, One Event',
          params: {
            character: Character.SYSTEM,
            question: 'What should Halifax have seen during our transit window?',
            options: [
              'Nothing abnormal on the spacecraft: our uplink steady and vehicle telemetry nominal, because the event existed only at our antenna',
              'A matching outage on the spacecraft bus: transponder off and bus telemetry flagged for the peak minutes, because the event existed at both ends',
              'Loss of our uplink during the peak minutes: carrier gone at the satellite and vehicle telemetry nominal, because the event existed on both legs',
              'Elevated transponder temperature: the Sun behind the antenna heats the satellite, so the event existed on the spacecraft itself',
            ],
            reviewHint: "Check how transit geometry depends on the observer's location.",
            correctIndex: 0,
            explanation:
              "If Halifax had seen anything unusual, the event wouldn't have been only a transit. Their nominal telemetry is the final cross-check that closes it out as pure geometry.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'document-impact',
      nice: ['S0593', 'T1606'],
      title: 'Impact Documentation',
      description: 'Record what actually happened versus what was predicted.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['marcus-confirm'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'The Record',
          params: {
            character: Character.SYSTEM,
            question: 'Which set of facts belongs in the impact record?',
            options: [
              'Predicted vs actual window times, peak degradation, lock-loss duration, notification timestamp, and a customer impact statement',
              'Event type (sun transit), predicted window times, confirmation that it occurred as predicted, and a note that no action was taken',
              'Full spectrum analyzer trace history for the day, the dashboard alarm log, the receiver lock log and the raw sky-noise curve',
              'Lock-loss duration only, with a pointer to the prediction sheet for the times, the peak and the customer statement',
            ],
            reviewHint: 'Review onset, peak, duration and recovery against the forecast and customer observations.',
            correctIndex: 0,
            explanation:
              "Predicted vs actual is what makes the next prediction trustworthy, the notification timestamp is what makes the SLA exclusion stick, and the impact statement is what the account team quotes. That's three audiences served by one log entry.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'log-shift-summary',
      nice: ['K0645'],
      title: 'Log the Event',
      description: 'Close out the transit in the operations log.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['document-impact'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Shift Log Entry',
          params: {
            character: Character.SYSTEM,
            question: 'Which entry correctly records this event?',
            options: [
              'TM-1 transit per SOP-SX-001, customer notified pre-window. Peak ~20 dB, demod loss ~5 min, self-recovered, no residual alarms. Next window tomorrow, about the same time.',
              'TM-1 outage this morning, cause solar. Customer notified after recovery. Peak ~20 dB, demod loss ~5 min, self-recovered, no residual alarms. Resolved and series closed.',
              'TM-1 transit per SOP-SX-001, event SLA-excused. No customer notification required. Peak ~20 dB, demod loss ~5 min, self-recovered. No further entries needed this series.',
              'TM-1 solar interference, emergency response per SOP-SX-001. Customer notified pre-window. Uplink muted at peak, demod re-acquired by hand, no residual alarms.',
            ],
            reviewHint: 'Separate predicted effects from actual observations and include the post-window checks.',
            correctIndex: 0,
            explanation:
              "Including tomorrow's window in today's entry is the mark of someone who understands the series. This is day 2 of 4, and a GEO bird's transit comes back at nearly the same clock time each day, because the Sun's declination shifts the window by seconds, not minutes. No operator intervention was needed, so the next operator walks in pre-briefed.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
  ] as Objective[],
  dialogClips: {
    intro: {
      text: `
      <p>
        <em>[Text message from Dana at 10:22]</em>
      </p>
      <p>
        "Sun transit window on TIDEMARK-1 this morning, and the prediction sheet's attached. A sun transit is when the Sun passes right behind the satellite from our antenna's point of view, so it floods the receiver with noise. The window opens at about 10:32:30, peaks around 10:35 and clears by 10:37:30. You don't fight this one: notify the customer, ride it through and document it. The only way to fail a sun transit is to panic during one."
      </p>
      `,
      character: Character.DANA_TORRES,
      emotion: Emotion.NEUTRAL,
      audioUrl: getAssetUrl('/assets/campaigns/nats/17/intro.mp3'),
    },
    objectives: {
      'notify-customer-quiz': {
        text: `
        <p>
          Notice is out and timestamped, good. Keep your eyes on the board and your hands off the equipment until the window opens. I'll be watching the same alarms you are.
        </p>
        `,
        character: Character.DANA_TORRES,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/17/obj-notify-customer-quiz.mp3'),
      },
      // Keyed to the Halifax quiz's completion: on verify-recovery it answered
      // "What should Halifax have seen?" before it was asked (nats-s17-F6).
      // The VO file keeps its recorded name
      'marcus-confirm': {
        text: `
        <p>
          Marcus in Halifax. Vehicle telemetry was nominal straight through your window - your uplink never wavered on our side, not even at peak. Whatever the Sun did to your noise floor, the spacecraft never knew about it. Clean transit.
        </p>
        `,
        character: Character.MARCUS_CHEN,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/17/obj-verify-recovery.mp3'),
      },
      'log-shift-summary': {
        text: `
        <p>
          Textbook. You notified before the customer could ask, held still while the link looked terrible, and verified instead of assuming. Crisis work starts with the hardest skill there is - knowing when the right move is no move.
        </p>
        <p>
          Same window tomorrow, at about the same time. The log already has it.
        </p>
        `,
        character: Character.DANA_TORRES,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/17/obj-log-shift-summary.mp3'),
      },
    },
  },
};
