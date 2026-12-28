import { createRfFrontEnd } from '@app/campaigns/rf-front-end-factory';
import type { AntennaState } from '@app/equipment/antenna';
import { Character, Emotion } from '@app/modal/character-enum';
import type { Objective } from '@app/objectives/objective-types';
import type { ScenarioData } from '@app/ScenarioData';
import type { dB, dBm, Hertz, IfFrequency, MHz } from '@app/types';
import { getAssetUrl } from '@app/utils/asset-url';
import type { Degrees } from 'ootk';
import { vermontGroundStation } from './ground-stations';
import { aurora7Satellite, spindrift10Satellite, tidemark1Satellite } from './satellites';

/**
 * NATS Level 6: "Old Faithful"
 *
 * Phase: Intermediate (first intermediate scenario)
 * Time Pressure: Moderate (30-minute scenario timer)
 * Calculation Required: YES - TX IF frequency calculation (uplink, for variety)
 * New UI Elements: Step-track mode, encryption/payload cards awareness
 *
 * NICE Framework Alignment:
 * Tasks, each shown by a scored step:
 *   - T0153: Monitor network capacity and performance
 *   - T1567: Configure system hardware, software, and peripheral equipment
 *
 * Primary Codes:
 *   - K1032: Knowledge of satellite-based communication systems
 *   - S0421: Skill in operating network equipment
 *
 * Supporting Codes:
 *   - K0773: Knowledge of telecommunications principles and practices
 *   - S0077: Skill in securing network communications
 *   - K0740: Knowledge of system performance indicators
 *
 * Premise: This is a training exercise to practice step-track mode on AURORA-7,
 * a legacy satellite with an inclined orbit. Charlie Brooks has pre-configured
 * the encryption and payload settings - the student just needs to understand
 * what they do.
 *
 * Key Learning Objectives:
 * 1. Understand why inclined orbits require step-track
 * 2. Enable step-track mode and achieve beacon lock (beacon pre-configured)
 * 3. Configure RX modem for downlink reception
 * 4. Understand encryption and payload card functions
 * 5. Calculate TX IF frequency (uplink calculation - adds curriculum variety)
 * 6. Configure TX modem and enable transmit path
 *
 * Technical Reference (AURORA-7):
 *   - Uplink RF: 6053 MHz
 *   - Downlink RF: 3828 MHz
 *   - Beacon RF: 4165 MHz
 *   - LNB LO: 5250 MHz
 *   - Beacon IF: 1085 MHz (5250 - 4165) - PRE-CONFIGURED by Charlie
 *   - Downlink IF: 1422 MHz (5250 - 3828)
 *   - BUC LO: 7500 MHz
 *   - TX IF: 1447 MHz (7500 - 6053, BUC LO above RF, LSB) - STUDENT CALCULATES THIS
 *   - Bandwidth: 24 MHz
 *
 * Key Differences from Scenario 4:
 *   - Uses step-track mode (not program-track)
 *   - No tab-active conditions - student navigates independently
 *   - Quiz-heavy for conceptual understanding
 *   - Training narrative - lower stakes, focus on learning
 */

export const scenario6Data: ScenarioData = {
  id: 'nats-scenario6',
  url: 'nats/scenarios/nats-scenario6',
  prerequisiteScenarioIds: ['nats-scenario5'],
  imageUrl: 'nats/6/card.webp',
  number: 6,
  title: 'Old Faithful',
  subtitle: 'Step-Track Operations on Inclined Orbit',
  duration: '25-30 min',
  timeLimitSeconds: 30 * 60,
  difficulty: 'beginner',
  missionType: 'Training Exercise',
  description: `AURORA-7 is a legacy C-band satellite that's been in service for over 15 years. To conserve fuel, the operators stopped north-south station-keeping, so the orbit is now inclined. The satellite traces a figure-8 pattern in the sky - you can't just point and forget.<br><br>This is a training exercise to practice step-track mode. Unlike program-track which follows predicted orbital elements, step-track uses the beacon signal to continuously adjust antenna pointing. It's essential for tracking satellites with inclined orbits.<br><br>Charlie has pre-configured the beacon frequency, encryption, and payload settings. Your job is to acquire the satellite using step-track, establish receive lock, calculate the TX IF frequency, and bring up the transmit path.<br><br>Take your time - this is practice.`,
  equipment: ['9-meter C-band Antenna', 'RF Front End', 'Spectrum Analyzer', 'RX/TX Modems'],
  settings: {
    isSync: true,
    groundStations: [
      {
        ...vermontGroundStation,
        antennasState: [
          {
            // Antenna in program-track on TIDEMARK-1 (wrong satellite)
            // Student must switch to AURORA-7, then to step-track
            isPowered: true,
            // TIDEMARK-1 (53 W) from VT-01 by geoLookAngles, as ground-stations.ts
            // (was a hand-authored 180 / 45; Phase 29 gate, nats-r4 D1 open item 3)
            azimuth: 153.1 as Degrees,
            elevation: 35.1 as Degrees,
            // polarization: derived from geometry (Phase 29 D8, geoPolarizationSkewDeg)
            trackingMode: 'program-track',
            isBeaconLocked: false,
            targetSatelliteId: 61525, // TIDEMARK-1 (wrong satellite)
            targetAzimuth: 153.1 as Degrees,
            targetElevation: 35.1 as Degrees,
            slewing: false,
            beaconCN: 0 as dB,
            beaconFrequencyHz: 4165e6 as Hertz, // Pre-configured by Charlie (AURORA-7 beacon, RF)
            isLocked: true, // Program-track is locked on TIDEMARK-1
          } as Partial<AntennaState>,
        ],
        rfFrontEnds: [
          createRfFrontEnd(vermontGroundStation.rfFrontEnds[0], {
            // TX chain pre-configured by Charlie but disabled
            buc: {
              isMuted: true,
              loFrequency: 7500 as MHz, // Set for AURORA-7
              isExtRefLocked: true,
            },
            hpa: {
              isHpaEnabled: false,
              isHpaSwitchEnabled: false,
            },
            lnb: {
              isPowered: true,
              loFrequency: 5250 as MHz,
              gain: 60,
            },
          }),
        ],
        spectrumAnalyzers: [
          {
            ...vermontGroundStation.spectrumAnalyzers[0],
            centerFrequency: 1085e6 as Hertz, // Pre-set near beacon IF
            span: 100e3 as Hertz, // Narrow span for beacon
            // Set by hand for the beacon (the auto value at 100 kHz); the wide
            // downlink view needs it back on Auto (phase 27)
            rbw: 300 as Hertz,
            referenceLevel: -60 as dBm,
            // Phase 27: the AURORA-7 beacon reads -76 to -81 dBm (ledger), the
            // floor ~-90 dBm in 300 Hz
            minAmplitude: -120 as dBm,
            maxAmplitude: -60 as dBm,
          },
        ],
        receivers: [
          {
            ...vermontGroundStation.receivers[0],
            modems: [
              {
                ...vermontGroundStation.receivers[0].modems[0],
                // Parked from a test carrier: the student sets the AURORA-7
                // plan (1422 / 24 MHz / QPSK 3/4), so no row ticks pre-staged
                frequency: 1200 as MHz,
                bandwidth: 36 as MHz,
                modulation: 'BPSK',
                fec: '1/2',
              },
            ],
          },
        ],
        transmitters: [
          {
            ...vermontGroundStation.transmitters[0],
            modems: [
              {
                ...vermontGroundStation.transmitters[0].modems[0],
                ifSignal: {
                  ...vermontGroundStation.transmitters[0].modems[0].ifSignal,
                  // AURORA-7's carrier, keyed into a muted BUC: nothing radiates
                  // until the player brings the chain up (phase 27)
                  signalId: 'AURORA-7-Uplink',
                  noradId: 28899,
                  frequency: 1050e6 as IfFrequency, // Wrong - student must calculate TX IF
                  bandwidth: 24e6 as Hertz,
                  power: -7 as dBm,
                },
              },
            ],
          },
        ],
      },
    ],
    missionBriefUrl: 'https://docs.signalrange.space/campaign-1/scenario-6?content-only=true&dark=true',
    isExtraSatellitesVisible: true,
    satellites: [aurora7Satellite, tidemark1Satellite, spindrift10Satellite],
    scenarioStartDate: '2026-02-05',
    scenarioStartWallTime: '14:00:00',
  },
  objectives: [
    // ============================================================
    // PHASE 1: MISSION PREPARATION
    // ============================================================
    {
      id: 'review-mission-brief',
      // K0645: Knowledge of standard operating procedures (SOPs)
      nice: ['K0645'],
      title: 'Review Mission Brief',
      description: 'Open the mission brief to understand the step-track training requirements.',
      groundStation: 'VT-01',
      freezesScenarioTimer: true,
      prerequisiteObjectiveIds: [],
      conditions: [
        {
          type: 'mission-brief-opened',
          description: 'Mission Brief Reviewed',
          params: { boxId: 'mission-brief' },
          mustMaintain: false,
        },
        {
          type: 'status-check',
          description: 'Ready to Proceed',
          params: {
            question: 'Have you reviewed the mission brief and are you ready to begin?',
            options: ['Yes, I have read the mission brief and I am ready to proceed.'],
            reviewHint: 'Check the assigned satellite and both frequency plans in the brief.',
            correctIndex: 0,
            explanation: 'The mission timer has started. Good luck!',
            pointPenalty: 0,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'understand-inclined-orbit',
      // K1032: Knowledge of satellite-based communication systems
      nice: ['K1032'],
      title: 'Understand Inclined Orbits',
      description: "Before we start tracking, let's make sure you understand why AURORA-7 requires special handling.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['review-mission-brief'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Inclined Orbit Understanding',
          params: {
            question: 'Why does AURORA-7 require step-track mode instead of program-track?',
            options: [
              'Inclined orbit causes the satellite to drift in az/el; step-track follows the beacon',
              'The satellite has a faulty antenna; step-track compensates with manual-style nudges',
              'Step-track uses less drive power than program-track; the ACU runs cooler on long passes',
              'Program-track only works with newer satellites; AURORA-7 predates the TLE format',
            ],
            reviewHint: 'Compare the orbit description with the pointing model used by each tracking mode.',
            correctIndex: 0,
            explanation:
              'Legacy satellites with inclined orbits drift in a figure-8 pattern as seen from the ground. Step-track uses the beacon signal to keep adjusting the antenna pointing, so it follows the drift. Program-track here points from predictions that treat AURORA-7 as fixed in its slot, so they miss the drift.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'recognize-wrong-satellite',
      // K1032: Knowledge of satellite-based communication systems
      nice: ['K1032'],
      title: 'Identify Current Target',
      description: 'The antenna is in program-track mode. Check the ACU Control tab to see which satellite is currently targeted.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['understand-inclined-orbit'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Wrong Satellite Identified',
          params: {
            question: 'Which satellite is the antenna currently tracking?',
            options: [
              'TIDEMARK-1 - we need to change to AURORA-7',
              'AURORA-7 - we are already on the correct satellite',
              'No satellite selected',
              'Cannot determine from current display',
            ],
            reviewHint: 'Read the active target on ACU Control and compare it with the requested target.',
            correctIndex: 0,
            explanation:
              "The ACU shows TIDEMARK-1 as the program-track target, and the dish sits at TIDEMARK-1's look angles (about 153.1 degrees azimuth and 35.1 degrees elevation). AURORA-7 is the target for this mission, so the program-track target has to change.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'program-track-aurora7',
      // S0421: Skill in operating network equipment
      // K1032: Knowledge of satellite-based communication systems
      nice: ['S0421', 'K1032'],
      title: 'Acquire AURORA-7 via Program-Track',
      description: 'Change the program-track target to AURORA-7 and move the antenna to acquire it.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['recognize-wrong-satellite'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'antenna-locked',
          description: 'Locked on AURORA-7',
          params: { noradId: 28899 },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'quiz-program-track-limitation',
      // K1032: Knowledge of satellite-based communication systems
      nice: ['K1032'],
      title: 'Understand Program-Track Limitations',
      description: "Program-track has acquired AURORA-7, but there's a problem with inclined-orbit satellites.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['program-track-aurora7'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Program-Track Limitation',
          params: {
            question: "Why can't we stay in program-track mode for AURORA-7?",
            options: [
              "AURORA-7's inclined orbit causes drift - ephemeris predictions aren't accurate enough",
              "Program-track consumes more drive power than step-track - the ACU can't sustain it",
              "The antenna hardware doesn't support program-track at C-band - the ACU firmware blocks it",
              "Program-track only works for LEO satellites - AURORA-7's GEO slot isn't supported",
            ],
            reviewHint: 'Consider how the pointing error changes over a day for this orbit.',
            correctIndex: 0,
            explanation:
              "Program-track follows predictions that assume a fixed geostationary position, but AURORA-7's inclined orbit makes it drift in a figure-8 pattern. That's why the predictions are only accurate enough for rough pointing, and why we need step-track to follow the beacon.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 2: STEP-TRACK CONFIGURATION
    // ============================================================
    {
      id: 'verify-beacon-config',
      // K0773: Knowledge of telecommunications principles and practices
      nice: ['K0773'],
      title: 'Verify Beacon Configuration',
      description: 'Charlie pre-configured the step-track beacon at 1085 MHz IF (AURORA-7 beacon, 4165 MHz RF). Confirm how that IF was derived.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['quiz-program-track-limitation'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Beacon Configuration Verified',
          params: {
            question: 'Charlie pre-configured the beacon IF at 1085 MHz. How was this value calculated?',
            options: [
              'LNB LO (5250 MHz) minus beacon RF (4165 MHz) = 1085 MHz',
              'Beacon RF (4165 MHz) minus a standard offset (3080 MHz)',
              "It's the satellite's default beacon IF setting",
              'BUC LO (7500 MHz) minus beacon RF (4165 MHz) = 3355 MHz',
            ],
            reviewHint: 'Find the beacon RF and the receive oscillator setting, then check the mixing relationship.',
            correctIndex: 0,
            explanation:
              "The LNB's local oscillator sits above the beacon, so the IF is the LO minus the RF: 5250 - 4165 = 1085 MHz. The LNB converts the RF signal down to IF for the rest of the receive chain. The BUC LO belongs to the transmit side, so 7500 - 4165 = 3355 MHz isn't the beacon IF.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'enable-step-track',
      // S0421: Skill in operating network equipment
      nice: ['S0421'],
      title: 'Enable Step-Track Mode',
      description: 'Switch the antenna to step-track mode. The beacon is already configured - just enable tracking.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-beacon-config'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'antenna-tracking-mode-set',
          description: 'Step-Track Mode Active',
          params: {
            trackingMode: 'step-track',
          },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'acquire-beacon-lock',
      nice: ['T0153'],
      title: 'Acquire Beacon Lock',
      description: 'Wait for the step-track algorithm to acquire beacon lock. Watch the C/N ratio rise as the antenna optimizes pointing.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['enable-step-track'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'antenna-beacon-locked',
          description: 'Beacon Lock Acquired',
          params: {},
          mustMaintain: true,
          maintainDuration: 10, // Hold lock for 10 seconds
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },

    // ============================================================
    // PHASE 3: RECEIVE CHAIN CONFIGURATION
    // ============================================================
    {
      id: 'configure-speca-downlink',
      // K0773: Knowledge of telecommunications principles and practices
      // S0421: Skill in operating network equipment
      nice: ['K0773', 'S0421'],
      title: 'Configure Spectrum Analyzer for Downlink',
      description:
        "Reconfigure the spectrum analyzer for AURORA-7's carrier slot at IF 1422 MHz: Span 50 MHz, Min Amp -90 dBm, Max Amp -30 dBm, RBW Auto. Expect an empty band: VT-01 is off-air and nobody else uplinks on that slot, so the carrier appears only once you transmit.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['acquire-beacon-lock'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'speca-center-frequency',
          description: 'Center: 1422 MHz',
          params: {
            centerFrequency: 1422e6 as Hertz,
            centerFrequencyTolerance: 5e6,
          },
          mustMaintain: true,
        },
        {
          type: 'speca-span-set',
          description: 'Span: 50 MHz',
          params: {
            span: 50e6,
            frequencyTolerance: 25e6,
          },
          mustMaintain: true,
        },
        {
          type: 'speca-max-amplitude',
          // The 24 MHz composite (~-29 dBm total) reads ~-52 dBm in the 100 kHz
          // auto RBW, its floor ~-66 dBm: -90/-30 shows both (phase 27; the
          // old -50/-20 window put the carrier under Min Amp)
          description: 'Max Amplitude: -30 dBm',
          params: {
            maxAmplitude: -30 as dBm,
            amplitudeTolerance: 5 as dB,
          },
          mustMaintain: true,
        },
        {
          type: 'speca-min-amplitude',
          description: 'Min Amplitude: -90 dBm',
          params: {
            minAmplitude: -90 as dBm,
            amplitudeTolerance: 5 as dB,
          },
          mustMaintain: true,
        },
        {
          type: 'speca-rbw-set',
          description: 'RBW set to automatic',
          params: {
            rbw: null, // Automatic RBW
          },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'configure-rx-modem',
      // K0773: Knowledge of telecommunications principles and practices
      // S0421: Skill in operating network equipment
      nice: ['K0773', 'S0421', 'T1567'],
      title: 'Configure RX Modem',
      description: "Set the receiver modem to the AURORA-7 downlink: 1422 MHz IF, 24 MHz bandwidth, QPSK, FEC 3/4 (it's parked from a test carrier).",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['configure-speca-downlink'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'rx-modem-frequency-set',
          description: 'RX Frequency: 1422 MHz',
          params: {
            frequency: 1422e6 as Hertz,
            frequencyTolerance: 1e6,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'rx-modem-bandwidth-set',
          description: 'RX Bandwidth: 24 MHz',
          params: {
            bandwidth: 24e6,
            bandwidthTolerance: 1e6,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'rx-modem-modulation-set',
          description: 'Modulation: QPSK',
          params: {
            modulation: 'QPSK',
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'rx-modem-fec-set',
          description: 'FEC: 3/4',
          params: {
            fec: '3/4',
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'status-check',
          description: 'Why No Lock Yet',
          params: {
            question: 'The modem is set to the AURORA-7 plan, but it shows no lock and the analyzer shows only noise at 1422 MHz. Why?',
            options: [
              'Nobody is uplinking on that slot; the carrier it waits for is our own',
              'Step-track has not peaked the antenna yet, so the carrier is still below the noise',
              'The modem needs the beacon at 1085 MHz to lock before it can find the carrier',
              'AURORA-7 is in eclipse, so its transponder is switched off',
            ],
            reviewHint: 'Trace where the carrier originates and check whether that source is transmitting.',
            correctIndex: 0,
            explanation:
              "A bent-pipe transponder relays only what's uplinked into it. AURORA-7's beacon is the satellite's own, which is why you see it at 1085 MHz. The 24 MHz slot at 1422 MHz IF carries traffic only while a ground station transmits into it, and that station is us. Once you bring the transmit path up, our carrier comes back down through the transponder and the modem locks on it.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },

    // ============================================================
    // PHASE 4: ENCRYPTION & PAYLOAD UNDERSTANDING
    // ============================================================
    {
      id: 'quiz-encryption',
      // S0077: Skill in securing network communications
      nice: ['S0077'],
      title: 'Verify Encryption Understanding',
      description:
        "Before we enable transmission, let's verify you understand the encryption configuration. Look at the TX ENCRYPTION section of the TX Payload Data card on the TX Chain tab.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['configure-rx-modem'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Encryption Understanding',
          params: {
            question: 'Looking at the TX ENCRYPTION section of the TX Payload Data card, what security configuration is active?',
            options: [
              'AES-256-GCM with valid key - ready for secure transmission',
              'AES-128-CBC with expired key - renewal needed before transmit',
              'Encryption bypassed with no key - transmitting in the clear',
              'Triple-DES with rotating key - waiting on the key rotation',
            ],
            reviewHint: "Read the active modem's TX encryption field separately from its receive settings.",
            correctIndex: 0,
            explanation:
              'The TX ENCRYPTION section of the TX Payload Data card shows AES-256-GCM active with a valid key. AES-256 provides strong symmetric encryption, and GCM mode adds authenticated encryption to detect tampering. Always verify encryption status before transmitting.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    // ============================================================
    // PHASE 5: TRANSMIT CONFIGURATION
    // ============================================================
    {
      id: 'calculate-tx-if',
      // K0773: Knowledge of telecommunications principles and practices
      nice: ['K0773'],
      title: 'Calculate TX IF Frequency',
      description: "AURORA-7's uplink is at 6053 MHz RF. Calculate the TX IF frequency using the BUC LO at 7500 MHz.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['quiz-encryption'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'TX IF Calculated',
          params: {
            question: 'What TX IF frequency should you configure to transmit at 6053 MHz RF?',
            options: ['1447 MHz (7500 - 6053 = 1447)', '13553 MHz (6053 + 7500 = 13553)', '2303 MHz (6053 - 7500 / 2 = 2303)', '803 MHz (6053 - 5250 = 803)'],
            reviewHint: 'Use the BUC oscillator and the assigned uplink RF, keeping both in MHz.',
            correctIndex: 0,
            explanation:
              "The BUC LO (7500 MHz) sits above the uplink (6053 MHz), so the BUC outputs the lower sideband: RF = LO - IF, so IF = LO - RF = 7500 - 6053 = 1447 MHz. It's the same subtraction as the downlink, because both LOs sit above their RF frequencies. The 803 MHz option uses the LNB LO (5250 MHz), which belongs to the receive side, not the BUC.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'configure-tx-modem',
      // S0421: Skill in operating network equipment
      nice: ['S0421', 'T1567'],
      title: 'Configure TX Modem',
      description: "Set the TX modem frequency to 1447 MHz to transmit on AURORA-7's uplink.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['calculate-tx-if'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tx-modem-frequency-set',
          description: 'TX Frequency: 1447 MHz',
          params: {
            frequency: 1447e6,
            frequencyTolerance: 1e6,
          },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'enable-transmit-path',
      // K0741: Knowledge of system availability measures
      nice: ['K0741'],
      title: 'Enable Transmit Path',
      description: 'Unmute the BUC and enable the HPA to begin transmission.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['configure-tx-modem'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'buc-unmuted',
          description: 'BUC Unmuted',
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'hpa-enabled',
          description: 'HPA Enabled',
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'hpa-not-overdriven',
          description: 'HPA Not Overdriven',
          maintainUntilObjectiveComplete: true,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'verify-rx-lock',
      // K0740: Knowledge of system performance indicators
      nice: ['T0153', 'K0740'],
      title: 'Verify RX Signal Lock',
      description: 'Back on RX Analysis: confirm the receiver modem has locked to your own carrier coming back down from AURORA-7, with C/N above 8 dB.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['enable-transmit-path'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'receiver-signal-locked',
          description: 'Receiver Locked',
          params: {
            modemNumber: 1,
            requiresObservation: true,
            observationTab: 'rx-analysis',
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'receiver-snr-threshold',
          description: 'SNR Above 8 dB',
          params: {
            minCNRatio: 8,
            modemNumber: 1,
            requiresObservation: true,
            observationTab: 'rx-analysis',
          },
          maintainUntilObjectiveComplete: true,
          maintainDuration: 15,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },

    // ============================================================
    // PHASE 6: FINAL VERIFICATION
    // ============================================================
    {
      id: 'final-verification',
      // K1032: Knowledge of satellite-based communication systems
      nice: ['K1032'],
      title: 'Full Duplex Established',
      description: 'Verify your understanding of the complete step-track link.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-rx-lock'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Link Summary',
          params: {
            question: 'Which statement best describes your operational link to AURORA-7?',
            options: [
              'Step-track on beacon, RX at 1422 MHz IF, TX at 1447 MHz IF, AES-256',
              'Program-track on TLE, RX at 1085 MHz IF, TX at 1043 MHz IF, no encryption',
              'Manual pointing, RX at 1532 MHz IF, TX at 1057 MHz IF, AES-128',
              'Step-track on beacon, RX at 3828 MHz RF, TX at 6053 MHz RF, no encryption',
            ],
            reviewHint: 'Cross-check ACU mode, both modem IF fields and the active encryption setting.',
            correctIndex: 0,
            explanation:
              "Your link uses step-track to hold pointing on the inclined-orbit AURORA-7. The receiver's set to 1422 MHz IF (downlink), the transmitter to 1447 MHz IF (uplink), and AES-256-GCM encryption is active. The modems work at IF, so the RF values of 3828 MHz and 6053 MHz can't be right, and the other two get the mode, the frequencies or the encryption wrong.",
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
        Today's a training day. We're going to practice step-track on AURORA-7 - she's an old bird with an inclined orbit.
      </p>
      <p>
        Unlike the TIDEMARK satellites which sit in nice geostationary slots, AURORA-7 drifts north and south throughout the day. Program-track won't cut it because the orbital predictions aren't accurate enough. You need step-track.
      </p>
      <p>
        Step-track uses the beacon signal to continuously adjust antenna pointing. The algorithm hunts for maximum signal, making small adjustments to keep the antenna optimized.
      </p>
      <p>
        I've already configured the beacon frequency, encryption, and payload settings. Your job is to get the antenna tracking, establish receive lock, and configure the transmit path. You'll need to calculate the transmit IF frequency yourself. Take your time - this is practice.
      </p>
      `,
      character: Character.CHARLIE_BROOKS,
      emotion: Emotion.NEUTRAL,
      audioUrl: getAssetUrl('/assets/campaigns/nats/6/intro.mp3'),
    },
    objectives: {
      'review-mission-brief': {
        text: `
        <p>
          Good. The mission brief covers the basics of inclined orbit operations. Key thing to remember - AURORA-7 moves, so you need to track it actively.
        </p>
        <p>
          Let's start with a quick knowledge check on why step-track is necessary.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-review-mission-brief.mp3'),
      },
      'understand-inclined-orbit': {
        text: `
        <p>
          Exactly. The satellite's orbit is tilted relative to the equator, so it appears to move north and south from our perspective.
        </p>
        <p>
          Take a look at the ACU Control tab. The antenna is already in program-track mode, but it's pointed at the wrong satellite. Check which one is selected.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-understand-inclined-orbit.mp3'),
      },
      'recognize-wrong-satellite': {
        text: `
        <p>
          Good catch. The antenna was left tracking TIDEMARK-1 from the previous shift. I did the same thing in my first year here: left a dish on the wrong bird at handover, and the first we heard of it was the customer ringing. So now I check the target before anything else.
        </p>
        <p>
          We need AURORA-7. Program-track gives us rough pointing from ephemeris data, and it doesn't need beacon lock. Ephemeris is the predicted satellite positions. Change the target to AURORA-7 and move the antenna.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-recognize-wrong-satellite.mp3'),
      },
      'program-track-aurora7': {
        text: `
        <p>
          Good. Program-track has acquired AURORA-7's predicted position. But there's a catch with inclined-orbit satellites...
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-program-track-aurora7.mp3'),
      },
      'quiz-program-track-limitation': {
        text: `
        <p>
          Right. Program-track assumes the satellite stays put. AURORA-7's inclined orbit means it drifts throughout the day, so the predictions are only good for rough pointing.
        </p>
        <p>
          That's why we need step-track - it actively follows the beacon signal instead of relying on predictions. I've already configured the beacon frequency at 1,085 megahertz IF. Let's verify that configuration before switching modes.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-quiz-program-track-limitation.mp3'),
      },
      'verify-beacon-config': {
        text: `
        <p>
          Good - you understand how the beacon IF was calculated. Now switch the antenna to step-track mode. The beacon is ready - the algorithm will start searching as soon as you enable it.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-verify-beacon-config.mp3'),
      },
      'enable-step-track': {
        text: `
        <p>
          Step-track is active. Watch the beacon C/N ratio - it should start rising as the algorithm finds the optimal pointing. This takes a few seconds as it hunts around.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-enable-step-track.mp3'),
      },
      'acquire-beacon-lock': {
        text: `
        <p>
          Beacon lock acquired. The antenna is now actively tracking AURORA-7. You'll see small corrections happening continuously as the satellite drifts.
        </p>
        <p>
          Time to configure the receive chain. Widen the spectrum analyzer view to AURORA-7's carrier slot at 1,422 megahertz IF - 50 megahertz span is plenty. Don't expect a carrier there yet; let's see what's in the slot.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-acquire-beacon-lock.mp3'),
      },
      'configure-speca-downlink': {
        text: `
        <p>
          That's AURORA-7's carrier slot - and it's empty. Nobody's uplinking there until we do. Set up the receiver modem anyway - 1,422 megahertz, 24 megahertz bandwidth, QPSK, 3/4 FEC - so it's ready when our own carrier comes back down.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-configure-speca-downlink.mp3'),
      },
      'configure-rx-modem': {
        text: `
        <p>
          The receiver's set. There's no lock yet, and that's expected, because the carrier it's waiting for is ours. Before we transmit, check the encryption. Open the TX Chain tab and look at the TX ENCRYPTION section of the TX Payload Data card.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-configure-rx-modem.mp3'),
      },
      'verify-rx-lock': {
        text: `
        <p>
          The receiver's locked with a good C/N. That's our own carrier, up to AURORA-7 and back down, so we're sending and receiving at the same time. That's full duplex.
        </p>
        <p>
          One final check - let's make sure you understand the complete link configuration.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-verify-rx-lock.mp3'),
      },
      'quiz-encryption': {
        text: `
        <p>
          Correct. AES-256-GCM is the standard for our links. Never transmit without verifying encryption status.
        </p>
        <p>
          Now here's your main calculation for this mission. The transmit modem is set to the wrong frequency. AURORA-7's uplink is at 6053 MHz RF, and your BUC local oscillator is at 7500 MHz. Calculate the correct transmit IF frequency.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-quiz-encryption.mp3'),
      },
      'calculate-tx-if': {
        text: `
        <p>
          That's right, 1447 MHz. The BUC LO sits above the uplink, just like the LNB LO sits above the downlink, so it's the same subtraction, LO minus RF. Now set the transmit modem to 1447 MHz.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-calculate-tx-if.mp3'),
      },
      'configure-tx-modem': {
        text: `
        <p>
          The transmit modem's set. Now unmute the BUC and enable the HPA to start transmitting.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-configure-tx-modem.mp3'),
      },
      'enable-transmit-path': {
        text: `
        <p>
          Transmit path is active. Now go back to RX Analysis and watch the receiver. Our carrier should come back down through AURORA-7 and the modem should lock onto it.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/obj-enable-transmit-path.mp3'),
      },
      'final-verification': {
        text: `
        <p>
          Perfect. You've successfully established a step-track link to an inclined-orbit satellite. The antenna is actively tracking, receive is locked, transmit is enabled, and encryption is verified.
        </p>
        <p>
          Step-track is a critical skill for working with aging satellites. As more birds reach end-of-life and stop station-keeping, you'll use this technique more often.
        </p>
        <p>
          Well done. Let's call it a day on the training.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/6/complete.mp3'),
      },
    },
  },
};
