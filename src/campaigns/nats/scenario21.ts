import { createRfFrontEnd } from '@app/campaigns/rf-front-end-factory';
import type { AntennaState } from '@app/equipment/antenna';
import { ANTENNA_CONFIG_KEYS } from '@app/equipment/antenna/antenna-config-keys';
import { Character, Emotion } from '@app/modal/character-enum';
import type { Objective } from '@app/objectives/objective-types';
import type { ScenarioData } from '@app/ScenarioData';
import type { dB, dBm, Hertz, IfFrequency, MHz } from '@app/types';
import { getAssetUrl } from '@app/utils/asset-url';
import type { Degrees } from 'ootk';
import { vermontGroundStation } from './ground-stations';
import { spindrift10Satellite, tidemark1Satellite, tidemark2Satellite } from './satellites';

/**
 * NATS Level 21: "Hostile RF"
 *
 * Phase: Crisis Operations (Phase 3, Scenario 5 of 8)
 * Time Pressure: Moderate - the interferer is active and intermittent
 * Calculation Required: NO (guard-band reasoning, no RF math)
 * New Mechanic: time-windowed interference (engine: InterferenceManager
 *   injects a duty-cycled jammer at the satellite transponder, so it is
 *   relayed to the receiving station - the uplink-interference case that
 *   makes discrimination meaningful).
 *
 * NICE Framework Alignment:
 * Tasks, each shown by a scored step:
 *   - T0081: Diagnose network connectivity problems
 *   - T0153: Monitor network capacity and performance
 *   - T1567: Configure system hardware, software, and peripheral equipment
 *
 * Primary Codes:
 *   - K0926: Knowledge of signal jamming tools and techniques
 *   - S0615: Skill in protecting a network against malware
 *   - S0648: Skill in detecting anomalies
 *
 * Supporting Codes:
 *   - S0593: Skill in handling incidents
 *   - K0751: Knowledge of system threats
 *
 * Premise: An intermittent, broadband-ish interferer rides the TIDEMARK-2
 * downlink - on/off in a regular pattern that fits neither cross-pol leakage
 * nor known terrestrial sources. The operator characterizes the signature,
 * discriminates deliberate jamming from accidental interference (duty cycle,
 * transponder-vs-local, data-layer integrity), applies receive-side
 * mitigation, builds the regulator package, and - critically - verifies this
 * is RF-layer denial and NOT a data-layer intrusion (crypto/key integrity).
 *
 * The campaign's first adversarial-aware scenario, deepened: a rigorous
 * jamming-vs-interference workflow that maps onto real ITU interference-
 * reporting practice and the denial-vs-intrusion distinction.
 *
 * Tone: Crisis-phase, investigative. Dana (incident handling), Marcus
 * (spacecraft-side consultation), regulator rendered as SYSTEM notifications.
 * All quizzes SYSTEM. 5-6 clips.
 *
 * Sim notes:
 *   - interferenceEvents: duty-cycled jammer on TM-2 (NORAD 61526) at uplink
 *     6005 MHz H-pol (inside TP-1 passband 5999-6035) -> relayed to downlink
 *     3780 MHz -> 1470 MHz IF at ME-02 (LNB LO 5250). Carrier sits at 1458
 *     MHz IF; the jammer is ~12 MHz off, characterizable on a wide span.
 *   - 90 s on / 60 s off, repeating - the regular duty cycle IS the
 *     deliberation signature.
 *   - Crypto defaults ACTIVE/Valid: the data-layer checks pass, proving the
 *     attack is RF denial, not intrusion. (If they ever changed mid-incident,
 *     the scenario's whole posture would change - that is the teaching point.)
 */

export const scenario21Data: ScenarioData = {
  id: 'nats-scenario21',
  prerequisiteScenarioIds: ['nats-scenario20'],
  url: 'nats/scenarios/nats-scenario21',
  imageUrl: 'nats/21/card.webp',
  number: 21,
  title: 'Hostile RF',
  subtitle: 'Suspected Intentional Interference',
  duration: '30-35 min',
  difficulty: 'advanced',
  missionType: 'Threat Response',
  description: `Catherine's day shift flagged it before she left: intermittent broadband noise riding the TIDEMARK-2 downlink, switching on and off, and gone before she could characterize it. It's back this morning, and it doesn't look like leakage from the neighboring satellites or like weather.<br><br>Treat it as an interference incident from the first minute. Characterize the signature, work out whether it's jamming or a benign accident, mitigate what you can on the receive side, and build the regulator package as you go. Then check the half of this that matters most: an RF interferer denies your signal, but it doesn't touch your data. Prove the data layer is intact, or you're no longer working an interference event.<br><br>If it turns out to be somebody's misaligned uplink, the same evidence resolves it. If it's deliberate, the evidence is the response.`,
  equipment: ['9-meter C-band Antenna (ME-02)', 'RF Front End (notch filter)', 'Spectrum Analyzer', 'RX/TX Modems', 'Crypto module (data-layer integrity)'],
  timeLimitSeconds: 35 * 60,
  settings: {
    isSync: true,
    groundStations: [
      // VT-01: standby on TIDEMARK-1
      {
        ...vermontGroundStation,
      },
      // ME-02: carrying TIDEMARK-2, taking the interference
      {
        id: 'ME-02',
        name: 'Maine Ground Station',
        isOperational: true,
        location: {
          latitude: 45.2538,
          longitude: -69.7657,
          elevation: 180,
        },
        antennas: [ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK],
        antennasState: [
          {
            isPowered: true,
            azimuth: 146.96 as Degrees, // Maine sees TM-2 (45 W) here, not at Vermont's 143.3 / 31.8 (Phase 28 D4)
            elevation: 32.42 as Degrees,
            // polarization: derived from geometry (Phase 29 D8, geoPolarizationSkewDeg; about +22.6 deg TM-2 at ME-02)
            trackingMode: 'program-track',
            isBeaconLocked: true,
            targetSatelliteId: 61526,
            targetAzimuth: 146.96 as Degrees,
            targetElevation: 32.42 as Degrees,
            slewing: false,
            beaconCN: 10.2 as dB,
            beaconFrequencyHz: 4180e6 as Hertz, // TIDEMARK-2 beacon (RF)
            isLocked: true,
          } as Partial<AntennaState>,
        ],
        rfFrontEnds: [
          createRfFrontEnd(vermontGroundStation.rfFrontEnds[0], {
            // ME-02 carries TM-2: chain hot, LNB LO 5250 for matching IFs
          }),
        ],
        spectrumAnalyzers: [
          {
            referenceLevel: -85 as dBm,
            // Parked on the TM-2 beacon from the morning rounds: the player
            // retunes to the carrier (1458 / 40 MHz) to look at the
            // interferer (nats-s21-F2; a pre-set view latched with no input)
            centerFrequency: 1070e6 as Hertz,
            span: 2e6 as Hertz,
            rbw: null, // Auto, like every other analyzer at shift start (Phase 31 D9)
            minAmplitude: -100 as dBm,
            maxAmplitude: -40 as dBm,
            scaleDbPerDiv: 10 as dB,
            screenMode: 'both',
            inputUnit: 'MHz',
            inputValue: '',
            traces: [
              { isVisible: true, isUpdating: true, mode: 'clearwrite' },
              { isVisible: false, isUpdating: true, mode: 'maxhold' }, // hidden: it kept the pre-notch shelf (Phase 32 D13, r7-s21-F1)
              { isVisible: false, isUpdating: false, mode: 'clearwrite' },
            ],
            selectedTrace: 1,
          },
        ],
        transmitters: [
          {
            ...vermontGroundStation.transmitters[0],
            modems: [
              {
                ...vermontGroundStation.transmitters[0].modems[0],
                // ME-02 carries TM-2 (phase 27): its own TP-1 hub carrier is the
                // downlink the jammer rides on (the stand-in composite it used
                // to keep receive-only for is gone; on TP-2 it showed as a
                // decoy plateau at IF 1477-1513, nats-s21-F6)
                isTransmitting: true,
                isTransmittingSwitchUp: true,
                ifSignal: {
                  ...vermontGroundStation.transmitters[0].modems[0].ifSignal,
                  signalId: 'TIDEMARK-2-Teleport',
                  noradId: 61526,
                  frequency: 983e6 as IfFrequency, // TM-2 TP-1: 7000 - 6017
                },
              },
            ],
          },
        ],
        receivers: [
          {
            activeModem: 1,
            modems: [
              {
                modemNumber: 1,
                isPowered: true,
                frequency: 1458 as MHz, // TM-2 downlink IF (5250 - 3792)
                bandwidth: 36 as MHz,
                modulation: 'QPSK',
                fec: '3/4',
                antenna_id: 1,
              },
            ],
          },
        ],
      },
    ],
    satellites: [tidemark2Satellite, tidemark1Satellite, spindrift10Satellite],
    interferenceEvents: [
      {
        id: 'tm2-hostile',
        satelliteNoradId: 61526,
        frequency: 6005e6, // Uplink, inside TM-2 TP-1 passband (5999-6035), H-pol
        bandwidth: 6e6,
        // The hostile uplinker's EIRP, dBm (phase 19.3), against the 101.2 dBm
        // uplink of the 36 MHz composite. Phase 19.5 (then 12.7 dBm at the
        // transponder input, now 92.9 dBm EIRP): the jammer's spectral density sits
        // about the carrier's, so it stands on the analyzer as a ~3 dB
        // shelf on the carrier's upper edge (at 5 dBm it sat 7 dB under the
        // carrier and was invisible, nats-s21-F6), and C/I takes Es/N0 down to
        // ~1.5 dB of margin while each burst is on (since 19.3 the jammer also
        // takes its share of the transponder output and adds IM), so
        // the jammed margin sits at about 1.1-1.2 dB, just
        // above the 1.0 dB "Degraded margin" raise line, so the warning rarely
        // shows - the training point is mitigation, not a hard outage.
        // The notch (1470/8/30) takes most of the jammer out and costs the
        // carrier the energy in that 8 MHz slice. Headless, phase 27
        // (2026-10-07), ME-02 on its own TM-2 carrier: clean 12.9 dB C/N;
        // jammer on 6.1 dB (lock margin 1.4); jammer on + notch 9.0 dB
        // (margin 4.7); jammer off + notch 11.8 dB (margin 7.5).
        // Phase 51 (INTF-CI-01): Es/N0 now counts what the modem's RRC matched filter passes of the jammer. It sits
        // at -15..-9 MHz from the carrier centre, half in the filter's skirt, so less of it reaches Es/N0 than the
        // old whole-band count charged (jammed margin 1.40-1.52 -> 1.63-1.75 dB at 92.9). 93.3 restores 1.38-1.50.
        power: 93.3, // uplink EIRP, 7.9 dB under the TM-2 composite's uplink (phase 19.3: was 12.7 dBm at the transponder input; a dB lower because it now also takes its share of the transponder output and adds IM)
        polarization: 'H',
        startTime: 20,
        duration: 3600, // Persists across the scenario
        periodSeconds: 150, // 90s on, 60s off - a regular, deliberate cadence
        onSeconds: 90,
      },
    ],
    scenarioStartDate: '2026-03-10', // Tuesday, per the brief
    scenarioStartWallTime: '10:30:00',
    missionBriefUrl: 'https://docs.signalrange.space/campaign-1/scenario-21?content-only=true&dark=true',
    isExtraSatellitesVisible: true,
  },
  objectives: [
    // ============================================================
    // MISSION PREPARATION
    // ============================================================
    {
      id: 'review-mission-brief',
      nice: ['K0645'],
      title: 'Review the Interference Flag',
      description: "Open the mission brief and read Catherine's end-of-shift note.",
      groundStation: 'ME-02',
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
          description: 'Frame the Incident',
          params: {
            character: Character.SYSTEM,
            question: 'An intermittent interferer is on TM-2. How should you treat it from the first minute?',
            options: [
              'As an interference incident: characterize, tell jamming from accident, mitigate, document, check the data layer',
              'As a transient: watch it, time-stamp it, log it, and act only if it is still there at the end of the shift',
              'As a jamming attack: disconnect TM-2, notify Dana, isolate the network, escalate, and characterize it afterward',
              'As a receiver fault: power-cycle the LNB, re-lock the modem, and treat the intermittent noise as a flaky front end',
            ],
            reviewHint: 'Check the incident procedure for preserving observations before changing the receiver.',
            correctIndex: 0,
            explanation:
              'Gather the evidence first and draw the conclusion last. Whether this ends as a misaligned partner uplink or deliberate denial, the work is identical until the evidence decides, and that discipline is what makes the conclusion defensible. Jumping straight to a jamming response or a receiver fix skips that evidence, and the same evidence either clears an accident or builds the case for deliberate interference.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'select-maine-station',
      nice: ['S0421'],
      title: 'Open ME-02',
      description: 'Select the Maine Ground Station.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['review-mission-brief'],
      timeLimitSeconds: 1 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'ground-station-selected',
          description: 'ME-02 Selected',
          params: { groundStationId: 'ME-02' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },

    // ============================================================
    // PHASE 1: CHARACTERIZE THE SIGNATURE
    // ============================================================
    {
      id: 'open-spectrum',
      nice: ['S0648', 'T0153'],
      title: 'Observe the Interference',
      description:
        'Open RX Analysis. The analyzer is parked on the TM-2 beacon at 1070 MHz, so retune it to the carrier: center 1458 MHz, span 40 MHz. That is wide enough to show the top edge of the carrier, near 1470 MHz, while the interferer switches on.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['select-maine-station'],
      timeLimitSeconds: 3 * 60,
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
          type: 'speca-center-frequency',
          description: 'Spectrum Centered on TM-2 Carrier (1458 MHz IF)',
          params: {
            centerFrequency: 1458e6,
            centerFrequencyTolerance: 2e6,
          },
          mustMaintain: true,
        },
        {
          type: 'speca-span-set',
          description: 'Span 40 MHz (25-55 MHz accepted)',
          params: {
            span: 40e6,
            spanTolerance: 15e6,
          },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'duty-cycle-quiz',
      nice: ['K0926', 'S0648'],
      title: 'Characterize the Duty Cycle',
      description:
        'Stay on the 40 MHz view and watch one full on/off cycle of the shelf (the raised, flat patch of noise) on the top edge of the carrier. Time it (the HUD clock is enough), then interpret what you measured.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['open-spectrum'],
      // 150 s hold + time to answer (nats-r4-s21-F2: the hold must fit the countdown)
      timeLimitSeconds: 4 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          // Phase 29 D11 (nats-r4-s21-F2): the quiz opens only after one full
          // 150 s on/off cycle (tm2-hostile periodSeconds) could be watched.
          // A tab gate with a maintainDuration holds; leaving the tab restarts it.
          type: 'tab-active',
          description: 'Watch one full on/off cycle on RX Analysis (held 150 s)',
          params: { tab: 'rx-analysis' },
          mustMaintain: true,
          maintainDuration: 150,
        },
        {
          type: 'status-check',
          description: 'Duty Cycle Read',
          params: {
            character: Character.SYSTEM,
            question: 'You timed a full cycle of the interferer. What cadence did you measure, and what does it suggest?',
            options: [
              'About 90 s on, 60 s off, repeating - a regular minute-scale cadence: toward a switch, not an accident',
              'About 60 s on, 90 s off, repeating - a regular minute-scale cadence: toward a switch, not an accident',
              'About 30 s on, 120 s off, repeating - a regular minute-scale cadence: toward a switch, not an accident',
              'Continuous, no off periods - no cadence at all: toward a steady misaligned uplink, an accident',
            ],
            reviewHint: 'Compare on and off timestamps over a full cycle and consider the limits of a single sample.',
            correctIndex: 0,
            explanation:
              "The shelf is up about 90 s and gone about 60 s, every 150 s. Radar duty cycles are seconds, not minutes, and accidental interference is continuous or erratic. A deliberate, minute-scale on/off pattern implies a hand on a switch or an automated transmitter, not weather or a stuck oscillator. It's one of the strongest behavioral indicators of intent, but it's an indicator, not proof.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'transponder-vs-local-quiz',
      nice: ['K0926', 'T0081'],
      title: 'Transponder or Local?',
      description: "Work out whether the interferer is coming through the satellite or from somewhere local to your site. It's the most useful test you have.",
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['duty-cycle-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'The Locality Test',
          params: {
            character: Character.SYSTEM,
            question: 'Halifax reports the same interferer on TM-2 TP-1 at their site, on the same cadence you timed at Maine. What does seeing it at both sites establish?',
            options: [
              'It is in the UPLINK - the satellite relays it to both sites, so the source is transmitting at the bird, not local to Maine',
              'It is LOCAL terrestrial - both sites sit under the same radar and 5G footprint, so each is hearing its own ground source',
              'It is the TRANSPONDER - a failing payload puts noise on every downlink, so the satellite itself is the source, not an uplink',
              'It is EXPECTED - every station on the bird sees every signal the bird relays, so cross-station visibility tells you nothing',
            ],
            reviewHint: 'Trace the paths shared by both receivers and the equipment unique to each site.',
            correctIndex: 0,
            explanation:
              'This is the most informative test you have. Local interference appears at one station, but uplink interference is relayed by the satellite to every station that can see it. Seeing it at both Maine and Halifax moves the source from "somewhere near Maine" to "transmitting at the satellite." That rules out radar, 5G and our own equipment, and it points at a misaligned or deliberate uplink.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'signature-shape-quiz',
      nice: ['K0926', 'S0648'],
      title: 'Signature vs the Database',
      description: "Compare the interferer's bandwidth and placement with what the coordination database would explain.",
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['transponder-vs-local-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Shape Read',
          params: {
            character: Character.SYSTEM,
            // nats-r3-s21-F1: the analyzer shows a ~6 MHz noise shelf on the
            // carrier's top edge (Peak ~1468.4-1469.1 MHz), not a carrier-
            // sized jammer centered on it; the brief's signature list now
            // names partial-band noise parked on a slice of our carrier
            question: 'Compare the interferer you watched on the analyzer (bandwidth, shape, placement) with what the coordination database could explain. Which reading holds?',
            options: [
              "It matches nothing benign: a featureless ~6 MHz noise band on our carrier's top edge is neither a neighbor's carrier nor a modulated uplink",
              "It matches cross-pol leakage: a neighbor's carrier on the other polarization bleeds in, and cross-pol always lands on the edge of the victim's carrier",
              'It matches an aimed jammer by the book: centered on our carrier and sized to it, so the database comparison adds nothing to the case',
              'It matches nothing because shape means nothing: bandwidth and placement vary with the analyzer span, not with the source',
            ],
            reviewHint: 'Match the measured timing, width and frequency against the coordinated assignments.',
            correctIndex: 0,
            explanation:
              "Accidents look like known things in the wrong place: cross-pol mirrors a listed neighbor's carrier, an errant uplink is a modulated carrier at a coordinated slot. A featureless noise band about 6 MHz wide, parked on the top edge of our carrier at the same frequency every burst, is neither. It isn't a full-carrier jammer either: it's partial-band noise, with all of its power on one slice of our carrier, and that slice is enough to pull the modem to the edge of lock. Having no benign match is itself evidence.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 2: DENIAL VS INTRUSION (data-layer integrity)
    // ============================================================
    {
      id: 'denial-vs-intrusion-quiz',
      nice: ['S0615', 'K0751'],
      title: 'Denial or Intrusion?',
      description: 'Before you mitigate, decide what kind of attack this would be, because that determines the escalation path.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['signature-shape-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Attack Class',
          params: {
            character: Character.SYSTEM,
            question: 'If this is deliberate, what KIND of attack is RF jamming, and why does the distinction matter?',
            options: [
              'A DENIAL attack on the RF layer - it blocks the signal but never touches data, crypto, or keys; intrusion escalates differently',
              'An INTRUSION on the data layer - a jammer with this much control has system access; every jamming event escalates as a breach',
              'A MALWARE attack on the modem - the on/off cadence is a compromised firmware loop; crypto and keys must be assumed lost',
              'An ATTACK, and the class is academic - denial or intrusion, the response is the same; escalation does not change with the label',
            ],
            reviewHint: 'Look up which service property is affected and which response authority covers that category.',
            correctIndex: 0,
            explanation:
              "Jamming denies availability; it doesn't breach confidentiality or integrity. Mixing up denial and intrusion sends you down the wrong escalation path, which is why you must check the data layer to know which incident you actually have.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-data-layer',
      nice: ['S0615', 'T0081'],
      title: 'Verify the Data Layer',
      description:
        "On RX Analysis, scroll down to RX Decryption. Read the crypto and key state and confirm both are intact (ACTIVE and Valid). That's how you tell RF denial from a breach.",
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['denial-vs-intrusion-quiz'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'rx-crypto-status',
          description: 'RX Crypto ACTIVE',
          params: { cryptoMode: 'ACTIVE', requiresObservation: true, observationTab: 'rx-analysis', observationDwellSeconds: 5 },
          mustMaintain: true,
        },
        {
          type: 'rx-key-status',
          description: 'RX Key Valid',
          params: { keyStatus: 'Valid', requiresObservation: true, observationTab: 'rx-analysis', observationDwellSeconds: 5 },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'data-layer-meaning-quiz',
      nice: ['S0615', 'K0751'],
      title: 'What Intact Crypto Proves',
      description: "Work out what the healthy data layer establishes, and what would change if it weren't healthy.",
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['verify-data-layer'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Data-Layer Finding',
          params: {
            character: Character.SYSTEM,
            question:
              'Crypto is ACTIVE, the keys are Valid, and there are no frame anomalies outside the jamming windows. What does that confirm, and what would flip the incident?',
            options: [
              'Confirms RF denial only - degraded, not breached; a crypto change or invalid keys mid-incident flips it to a security incident',
              'Confirms nothing - crypto is a data-layer state; interference lives on the RF layer, so no crypto reading could flip the incident',
              'Confirms the interferer is identified - its frames decrypted under our keys; a key mismatch would flip it back to unknown source',
              'Confirms the jamming has stopped - frames pass clean when the noise is off; a return of the noise flips it back to an active incident',
            ],
            reviewHint: 'Compare key and authentication indications with the observed RF impairment.',
            correctIndex: 0,
            explanation:
              "Intact crypto and valid keys bound this to a denial-of-availability event, because the interferer degraded the signal without touching the data layer. The other options claim more than a crypto reading can show: it can't identify the interferer, and it can't say whether the noise has stopped. A crypto change mid-incident is the tripwire that would escalate this to an intrusion, with a different escalation: Dana, then the security officer, and nothing holding keys gets power-cycled.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 3: RECEIVE-SIDE MITIGATION
    // ============================================================
    {
      id: 'mitigation-choice-quiz',
      nice: ['S0593', 'K0737'],
      title: 'Choose Mitigation',
      description: 'Choose the right receive-side mitigation, and rule out the wrong ones.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['data-layer-meaning-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Mitigation Selection',
          params: {
            character: Character.SYSTEM,
            question: 'The interferer is a band of noise about 12 MHz off the carrier center, inside our passband. What is the best receive-side mitigation?',
            options: [
              'Notch filter on the interferer band - excise its energy for a little SNR in that slice; reversible and customer-preserving',
              'Raise uplink power to "burn through" - out-drive the noise for a few dB of HPA headroom; fast and needs no receiver change',
              'Retune the customer carrier to a clean slot - move away from the noise for a coordination request; permanent and neighbor-safe',
              'Mute the receiver until the interferer stops - drop the noise at the cost of the carrier during each burst; simple and reversible',
            ],
            reviewHint: "Compare the interferer's occupied bandwidth and location with the customer channel.",
            correctIndex: 0,
            explanation:
              "A notch is the surgical tool because it removes the interferer's energy from the receive path and leaves the rest of the carrier alone. Power escalation degrades neighbors, violates coordination and feeds the incident, and there's no transmit-side mitigation for uplink jamming available to a ground station. Retuning needs a coordination request, and muting drops the carrier during each burst.",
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
      id: 'configure-notch',
      nice: ['S0593', 'K0737', 'T1567'],
      title: 'Apply the Notch Filter',
      description:
        'On the Notch Filter card, set Notch 1 to 1470 MHz IF, about 12 MHz above the 1458 MHz carrier center, with a width of 8 MHz and a depth of 30 dB. Enable it, then press Apply Changes.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['mitigation-choice-quiz'],
      timeLimitSeconds: 4 * 60,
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
          type: 'notch-filter-configured',
          description: 'Notch 1: 1470 MHz, 8 MHz wide, 30 dB deep, applied',
          params: {
            notchCenterFrequency: 1470,
            notchCenterFrequencyTolerance: 2,
            notchBandwidth: 8,
            notchBandwidthTolerance: 3,
            notchDepth: 30,
            notchDepthTolerance: 10,
            notchIndex: 0,
          },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'verify-carrier-survives',
      nice: ['T0153', 'S0593'],
      title: 'Confirm the Customer Survives',
      description:
        'On RX Analysis, read RX modem 1 with the notch in. Check that it is still locked and note the C/N while the interferer is on, which means watching through a burst. Mitigation must not cost the customer the link.',
      groundStation: 'ME-02',
      intent: 'confirm',
      prerequisiteObjectiveIds: ['configure-notch'],
      timeLimitSeconds: 3 * 60,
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
          type: 'receiver-signal-locked',
          description: 'Receiver Still Locked',
          params: { modemNumber: 1 },
          mustMaintain: true,
        },
        {
          // Read quiz in place of the dwell (Phase 27 Q3, r2-s21-F1).
          // Headless 2026-10-07: jammer on 6.1 dB unnotched, 9.0 dB notched;
          // off periods 11.8 dB notched (12.9 clean)
          type: 'status-check',
          description: 'Post-Notch C/N Read',
          params: {
            character: Character.SYSTEM,
            question: 'With the notch applied, what does RX modem 1 show while the interferer is on?',
            options: [
              'Locked at about 9 dB C/N, up from about 6 dB unnotched; about 12 dB in the off periods',
              'Locked at about 13 dB C/N - the notch removed the interferer completely and cost the carrier nothing',
              'Unlocked below 4 dB C/N - the notch cut the middle out of the customer carrier',
              'Locked at about 6 dB C/N, the same as before the notch - the notch is not acting on the interferer',
            ],
            reviewHint: 'Read lock and C/N during the noisy part of the cycle and compare with the earlier baseline.',
            correctIndex: 0,
            explanation:
              'The notch takes most of the interferer out, so the lock margin goes from about 1.5 dB to about 5 dB during the bursts. The Degraded margin warning comes on when the signal quality (Es/N0) is less than 1.0 dB above the lock threshold and clears again at 1.5 dB above it. The notched 8 MHz slice costs the carrier about a dB, which is why the off periods read about 12 dB instead of the clean 13. The customer stays up with margin to spare.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'no-burn-through-quiz',
      nice: ['K0926', 'S0593'],
      title: 'Why Not Fight Back',
      description: 'Confirm why raising uplink power against the jammer is the wrong move.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['verify-carrier-survives'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'No Power War',
          params: {
            character: Character.SYSTEM,
            question: 'A colleague suggests cranking the uplink to overpower the interferer. Why is that wrong?',
            options: [
              'It breaks coordination and degrades every neighbor on the transponder - a power war escalates the incident and still loses',
              "It would work but the HPA cannot ramp fast enough - by the time the drive is up, the jammer's ninety-second burst is already over",
              "It breaks the customer contract, which fixes uplink power - a power change needs SeaLink's sign-off before it can be commanded",
              'It is fine in principle, since more power always improves the link - the objection is only that it costs HPA lifetime',
            ],
            reviewHint: 'Check which direction is impaired and what else shares the uplink spectrum.',
            correctIndex: 0,
            explanation:
              "Burn-through is a denial response that creates more denial. You can't out-shout an uplink jammer from the ground, and trying harms bystanders. Your tools are receive-side mitigation and the regulator, and going after the source belongs to the spectrum authority and geolocation services, not the victim's HPA.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 4: COORDINATE AND REPORT
    // ============================================================
    {
      id: 'regulator-package-quiz',
      nice: ['S0648', 'K0926'],
      title: 'Build the Regulator Package',
      description: 'Pick the fields the spectrum authority needs in order to act.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['no-burn-through-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Report Fields',
          params: {
            character: Character.SYSTEM,
            question: 'Which set of fields makes a regulator interference report actionable?',
            options: [
              'Victim and interferer parameters (freq, BW, duty cycle), spectrum captures, cross-station confirmation, impact - all timestamped',
              'Interferer identity and location (operator, site, uplink dish), our ticket number, service impact - all determined here before filing',
              'A one-line summary (transponder, time, "being jammed"), our ticket number, a request for help - all the regulator needs to start',
              'Our internal ticket (number, opened time, owner), the notch settings, the customer name - all filed, details available on request',
            ],
            reviewHint: 'Identify the details an outside observer would need to reproduce and locate the observation.',
            correctIndex: 0,
            explanation:
              'Per ITU-R practice the report is evidence, not conclusion: victim (satellite, transponder, pol, center frequency, bandwidth), interferer (center frequency, bandwidth, measured duty cycle, first and last seen), captures at documented settings, cross-station confirmation, impact, and mitigation applied - everything timestamped. Attribution (who, where) belongs to the regulator and geolocation providers, not the ground operator.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'attribution-restraint-quiz',
      nice: ['K0751', 'S0648'],
      title: 'Conclude Carefully',
      description: 'Choose the wording for your finding: confident, but without overreach.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['regulator-package-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Finding Language',
          params: {
            character: Character.SYSTEM,
            question: "How should the operator's written finding be worded?",
            options: [
              '"Signature consistent with deliberate uplink interference" - confidence-bounded; attribution is for the regulator, not us',
              '"Confirmed hostile jamming by [named actor]" - state it plainly; the evidence is strong enough to name the source ourselves',
              '"Probably just interference, no action needed" - keep it low-key; the regulator can characterize it if it ever returns',
              '"Interference event, raw data attached" - no characterization; the regulator draws every conclusion from the captures',
            ],
            reviewHint: 'Separate direct measurements from conclusions about source and intent.',
            correctIndex: 0,
            explanation:
              'The evidence supports "consistent with deliberate", but it doesn\'t support naming an actor or declaring intent as fact. Intent, like attribution, is for the regulator to determine. Playing it down, or sending raw captures with no characterization, leaves the regulator without your analysis. Disciplined wording is what makes your evidence usable, and overreach is what gets it dismissed.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'log-incident',
      nice: ['K0645', 'S0593'],
      title: 'Log the Incident',
      description: 'Choose the log entry that records the interference incident and how it was handled.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['attribution-restraint-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Incident Log Entry',
          params: {
            character: Character.SYSTEM,
            question: 'Which entry records this correctly?',
            options: [
              'TM-2 TP-1 interference: noise ~1470 MHz IF, 90s/60s duty, uplink-confirmed (Maine + Halifax); crypto intact - RF denial, notched',
              'TM-2 TP-1 interference: noise ~1470 MHz IF, 90s/60s duty, local source suspected (Maine only); LNB power-cycled - RX issue, cleared',
              'TM-2 TP-1 interference: hostile jamming confirmed, actor named, burned through (HPA raised); link saved - regulator not needed',
              'TM-2 TP-1 interference: some noise near the carrier, intermittent, source unknown (not chased); notch applied - fixed, no follow-up',
            ],
            reviewHint: 'Check the timing, independent observations, mitigation result and reporting status.',
            correctIndex: 0,
            explanation:
              'The first entry is the only one that matches what you measured. It has the 90 s on, 60 s off duty cycle, the uplink confirmation from both Maine and Halifax, the intact data layer (crypto ACTIVE, keys Valid, so denial rather than intrusion) and the notch as the mitigation. The others blame a local source or the LNB, claim a named actor, raise power, or skip the source entirely, and none of those matches what you found. The next shift inherits a complete, defensible picture.',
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
        <em>[Call from Dana at {{stationTime}}]</em>
      </p>
      <p>
        "I'm on call this week, so I'm ringing you from the car. Catherine flagged something before she left: intermittent broadband noise on the TM-2 downlink, switching on and off, and gone before she could pin it down. It's back now. It doesn't look like leakage from the neighboring satellites, and it doesn't look like weather. Treat it as an interference incident from the first minute: characterize it, work out whether it's deliberate, mitigate it, and document it. Check the data layer too. If this is deliberate, it should be denial, not a breach. Denial blocks the signal, and a breach means someone got at the data. I want that confirmed, not assumed."
      </p>
      `,
      character: Character.DANA_TORRES,
      emotion: Emotion.CONCERNED,
      audioUrl: getAssetUrl('/assets/campaigns/nats/21/intro.mp3'),
    },
    objectives: {
      // Marcus's sighting is the evidence the locality quiz asks about, so it
      // plays before that quiz (on the duty-cycle read), not after it
      'duty-cycle-quiz': {
        text: `
        <p>
          This is Marcus in Halifax. We're seeing the same interferer on TM-2 TP-1 that you are, on the same cadence. Our spacecraft telemetry is clean and the transponder is nominal, so it isn't our hardware.
        </p>
        `,
        character: Character.MARCUS_CHEN,
        emotion: Emotion.CONCERNED,
        audioUrl: getAssetUrl('/assets/campaigns/nats/21/obj-transponder-vs-local-quiz.mp3'),
      },
      'verify-data-layer': {
        text: `
        <p>
          <em>[Regulator coordination desk - SYSTEM notification, {{stationTime}}]</em>
        </p>
        <p>
          "The interference report channel for TM-2 TP-1 is now open. Submit measured parameters, spectrum captures and cross-station confirmation. Do NOT attempt source attribution, which means naming the transmitter. Geolocation tasking will be handled here; that means locating the transmitter. Mitigation guidance: receive-side measures only, with no power escalation."
        </p>
        `,
        character: Character.NOTICE,
        emotion: Emotion.NEUTRAL,
        audioUrl: '', // NOTICE clips are text-only (Phase 35 decision 6)
      },
      // Introduces the notch step; keyed to the end of the data-layer read
      // instead of the notch itself, where it arrived mid-step (nats-s21-F1)
      'data-layer-meaning-quiz': {
        text: `
        <p>
          The data layer's clean, so we're working a denial event, not a breach. That keeps it with us and the regulator, not the security officer. Next you choose a receive-side mitigation, then you prove the customer's still up, and then we send the regulator a package. Nice methodical work.
        </p>
        `,
        character: Character.DANA_TORRES,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/21/obj-configure-notch.mp3'),
      },
      'log-incident': {
        text: `
        <p>
          That's how you work a hostile-RF event - you measured everything, concluded nothing you couldn't back, kept the customer up, and handed the regulator a package they can actually act on. "Consistent with deliberate" names no one and flags no one. It's just the evidence.
        </p>
        <p>
          If it changes character - especially anything on the data side - it escalates instantly. Until then, you've got it.
        </p>
        `,
        character: Character.DANA_TORRES,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/21/obj-log-incident.mp3'),
      },
    },
  },
};
