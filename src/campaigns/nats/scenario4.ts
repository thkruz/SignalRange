import { createRfFrontEnd } from '@app/campaigns/rf-front-end-factory';
import { Character, Emotion } from '@app/modal/character-enum';
import type { Objective } from '@app/objectives/objective-types';
import type { ScenarioData } from '@app/ScenarioData';
import type { dBm, Hertz, MHz } from '@app/types';
import { getAssetUrl } from '@app/utils/asset-url';
import type { Degrees } from 'ootk';
import { maineGroundStation, vermontGroundStation } from './ground-stations';
import { spindrift10Satellite, tidemark1Satellite, tidemark2Satellite } from './satellites';

/**
 * NATS Level 4: "New Bird on the Block"
 *
 * Phase: Intermediate operations
 * Time Pressure: Per-objective timers
 * Calculation Required: YES - IF frequency adjustments
 * New UI Elements: Multi-character dialog, satellite switchover workflow
 *
 * NICE Framework Alignment:
 * Tasks, each shown by a scored step:
 *   - T0153: Monitor network capacity and performance
 *   - T0431: Check system hardware availability, functionality, integrity, and efficiency
 *   - T1567: Configure system hardware, software, and peripheral equipment
 *
 * Primary Codes:
 *   - S0421: Skill in operating network equipment
 *   - K1032: Knowledge of satellite-based communication systems
 *   - K0773: Knowledge of telecommunications principles and practices
 *
 * Supporting Codes:
 *   - K0645: Knowledge of standard operating procedures (SOPs)
 *   - K0740: Knowledge of system performance indicators
 *   - K0741: Knowledge of system availability measures
 *   - K0770: Knowledge of system administration principles
 *
 * Premise: ME-02 is maintaining primary operations on TIDEMARK-1. TIDEMARK-2 has
 * just completed station-keeping at 45°W and the Halifax spacecraft team has handed
 * over the communications payload. VT-01 needs to switch from monitoring TIDEMARK-1
 * to establishing full uplink/downlink with TIDEMARK-2.
 *
 * Key Learning Objectives:
 * 1. Verify current system state before making changes
 * 2. Command antenna to new satellite position using program track
 * 3. Calculate and configure IF frequencies for new satellite
 * 4. Acquire beacon signal and verify receive chain
 * 5. Configure receiver modem with correct parameters
 * 6. Configure transmitter and enable uplink in proper sequence
 * 7. Verify full duplex operation
 */

export const scenario4Data: ScenarioData = {
  id: 'nats-scenario4',
  url: 'nats/scenarios/nats-scenario4',
  prerequisiteScenarioIds: ['nats-scenario3'],
  imageUrl: 'nats/4/card.webp',
  number: 4,
  title: 'New Bird on the Block',
  subtitle: 'Satellite Switchover Operations',
  duration: '25-30 min',
  timeLimitSeconds: 30 * 60,
  difficulty: 'beginner',
  missionType: 'Operations Phase',
  description: `ME-02 is maintaining primary communications with TIDEMARK-1. The spacecraft operations team in Halifax has just confirmed that TIDEMARK-2 has completed station-keeping at 45°W and the communications payload is ready for ground operations.<br><br>Your task at VT-01 is to switch from monitoring TIDEMARK-1 to establishing full uplink and downlink with TIDEMARK-2. You'll need to repoint the antenna, acquire the new beacon, reconfigure the modems for the new frequencies, and bring up the transmit path.<br><br>Marcus Chen from Halifax spacecraft ops will confirm payload status. Take your time, because ME-02 has primary coverage while you complete the switchover.`,
  equipment: ['9-meter C-band Antenna', 'RF Front End', 'Spectrum Analyzer', 'RX/TX Modems', 'ME-02: Available'],
  settings: {
    isSync: true,
    groundStations: [
      {
        ...vermontGroundStation,
        rfFrontEnds: [
          createRfFrontEnd(vermontGroundStation.rfFrontEnds[0], {
            buc: { isMuted: true, loFrequency: 7000 as MHz },
            hpa: { isHpaEnabled: false },
          }),
        ],
        spectrumAnalyzers: [
          {
            ...vermontGroundStation.spectrumAnalyzers[0],
            // VT-01 is off-air at shift start, so the AGC sees only noise and
            // beacons and lifts the TIDEMARK-1 beacon to about -44 dBm
            minAmplitude: -120 as dBm,
            maxAmplitude: -30 as dBm,
          },
        ],
        receivers: [
          {
            ...vermontGroundStation.receivers[0],
            modems: [
              {
                ...vermontGroundStation.receivers[0].modems[0],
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
                isTransmitting: false,
              },
            ],
          },
        ],
      },
      {
        ...vermontGroundStation,
        id: maineGroundStation.id,
        name: maineGroundStation.name,
        location: maineGroundStation.location,
        isOperational: true,
        // Maine's own look angles to TIDEMARK-1, not Vermont's (phase 19.4)
        antennasState: [
          {
            ...vermontGroundStation.antennasState![0],
            azimuth: 158.27 as Degrees, // 53 W from Maine (Phase 28 D4)
            elevation: 35.66 as Degrees,
            // polarization: derived from geometry (Phase 29 D8, geoPolarizationSkewDeg)
            targetAzimuth: 158.27 as Degrees,
            targetElevation: 35.66 as Degrees,
          },
        ],
      },
    ],
    missionBriefUrl: 'https://docs.signalrange.space/campaign-1/scenario-4?content-only=true&dark=true',
    isExtraSatellitesVisible: true,
    satellites: [tidemark1Satellite, spindrift10Satellite, tidemark2Satellite],
    // Brief: Wednesday, 1030 Local
    scenarioStartDate: '2026-02-04',
    scenarioStartWallTime: '10:30:00',
  },
  objectives: [
    // ============================================================
    // PHASE 1: MISSION PREPARATION
    // ============================================================
    {
      id: 'review-mission-brief',
      // K0645: Knowledge of standard operating procedures (SOPs) - reviewing the mission brief
      // establishes the procedural framework for the satellite switchover workflow
      nice: ['K0645'],
      title: 'Review Mission Brief',
      description: 'Open the mission brief to understand the switchover requirements, then acknowledge you are ready to proceed.',
      groundStation: 'VT-01',
      freezesScenarioTimer: true,
      prerequisiteObjectiveIds: [],
      conditions: [
        {
          type: 'mission-brief-opened',
          description: 'Mission Brief Reviewed',
          params: {
            boxId: 'mission-brief',
          },
          mustMaintain: false,
        },
        {
          type: 'status-check',
          description: 'Ready to Proceed',
          params: {
            question: 'Have you reviewed the mission brief and are you ready to begin?',
            options: ['Yes, I have read the mission brief and I am ready to proceed.'],
            reviewHint: 'Review the switchover plan and the target satellite in the mission brief.',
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
      id: 'select-vermont-station',
      // S0421: Skill in operating network equipment - accessing the ground station
      // control interface is fundamental to all subsequent operations
      nice: ['S0421'],
      title: 'Access Vermont Ground Station',
      description: 'Select the Vermont Ground Station (VT-01) in the asset tree to access its equipment panels.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['review-mission-brief'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'ground-station-selected',
          description: 'Vermont Ground Station Selected',
          params: { groundStationId: 'VT-01' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'navigate-acu-verify',
      // S0421: Skill in operating network equipment - navigating to the antenna
      // control panel to verify current tracking state
      nice: ['S0421'],
      title: 'Open ACU Control Tab',
      description: 'Click the ACU Control tab to verify the current antenna tracking state before making changes.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['select-vermont-station'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'ground-station-selected',
          description: 'Vermont Station Active',
          params: { groundStationId: 'VT-01' },
          mustMaintain: true,
        },
        {
          type: 'tab-active',
          description: 'ACU Control Tab Open',
          params: { tab: 'acu-control' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'verify-current-status',
      // K0740: Knowledge of system performance indicators - understanding current antenna tracking
      // state and satellite assignments before initiating switchover procedures
      // K1032: Knowledge of satellite-based communication systems - identifying which satellite
      // the ground station is currently tracking based on antenna position
      nice: ['K0740', 'K1032'],
      title: 'Verify Current TIDEMARK-1 Status',
      description: 'Confirm which satellite VT-01 is currently tracking and its current antenna position.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-acu-verify'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          description: 'ACU Control Tab Open',
          params: { tab: 'acu-control' },
          mustMaintain: true,
        },
        {
          type: 'status-check',
          description: 'Current Satellite Identified',
          params: {
            question: 'What satellite is VT-01 currently tracking?',
            options: ['TIDEMARK-1', 'TIDEMARK-2', 'SPINDRIFT-10', 'None - antenna is stowed'],
            reviewHint: 'Match the current ACU angles with the two sets of coordinates in your brief.',
            correctIndex: 0,
            explanation:
              "The antenna is pointed at Az 153.2°, El 35.2°, which is TIDEMARK-1's position, and the beacon lock is confirmed. TIDEMARK-2 is the next target, not the current one, because the antenna hasn't moved yet. We'll slew it to Az 143.4°, El 31.9°.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'verify-antenna-initial-state',
      // K0740: Knowledge of system performance indicators - understanding tracking mode
      // indicators and their implications for satellite acquisition
      nice: ['T0431', 'K0740'],
      title: 'Verify Antenna Configuration',
      description: 'Before commanding the antenna, verify its current tracking mode and understand why this matters.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-current-status'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          description: 'ACU Control Tab Open',
          params: { tab: 'acu-control' },
          mustMaintain: true,
        },
        {
          type: 'status-check',
          description: 'Verify Tracking Mode',
          params: {
            question: 'What tracking mode is the antenna currently in, and why does this matter for the switchover?',
            options: [
              'Program-track - the antenna follows ephemeris data and will need new coordinates for TIDEMARK-2',
              'Step-track - the antenna is actively hunting for peak signal and will automatically find TIDEMARK-2',
              'Manual - the antenna is locked in position and cannot be moved remotely',
              'Stow - the antenna is parked and needs to be unstowed first',
            ],
            reviewHint: 'Check the ACU mode and how it chooses the next pointing position.',
            correctIndex: 0,
            explanation:
              "The antenna is in program-track mode, which points it from ephemeris data, the satellite's predicted positions over time. Right now those predictions are TIDEMARK-1's, so to switch you command new coordinates and the ACU calculates the slew path. Step-track only hunts for peak signal around where it already is, so it wouldn't find a different satellite on its own.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 2: ANTENNA RECONFIGURATION
    // ============================================================
    {
      id: 'command-antenna',
      // S0421: Skill in operating network equipment - commanding the antenna control unit
      // to slew to a new satellite position using program track mode
      // K1032: Knowledge of satellite-based communication systems - understanding orbital
      // positions and the relationship between azimuth/elevation and satellite location
      nice: ['S0421', 'K1032'],
      title: 'Command Antenna to Track TIDEMARK-2',
      description: 'Slew the antenna to TIDEMARK-2 (Az: 143.4°, El: 31.9°): with PROGRAM selected, pick TIDEMARK-2 as the target satellite and press Move to Target.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-antenna-initial-state'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'antenna-position',
          description: 'Antenna at TIDEMARK-2 Position',
          params: {
            // Program-track angles to 45 W (Phase 28 D4: 143.3 / 31.8 plus the ephemeris offset)
            azimuth: 143.4 as Degrees,
            elevation: 31.9 as Degrees,
            tolerance: 0.5 as Degrees,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-antenna-slew-quiz',
      // K1032: Knowledge of satellite-based communication systems - understanding why
      // the antenna position changed significantly between satellites
      // K0773: Knowledge of telecommunications principles and practices - understanding
      // the relationship between orbital position and ground station look angles
      nice: ['K1032', 'K0773'],
      title: 'Understand Position Change',
      description: 'The antenna has moved to a new position. Work out why the look angles changed.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['command-antenna'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand Antenna Movement',
          params: {
            question: 'To reach TIDEMARK-2 the antenna swung east in azimuth and dropped a few degrees in elevation. Why did the pointing change?',
            options: [
              'TIDEMARK-2 sits at a different orbital slot (45°W vs 53°W), so the look angles differ',
              'The antenna was mispointed at TIDEMARK-1 before (off-peak), so the slew corrected it',
              'TIDEMARK-2 is in a lower orbit than TIDEMARK-1 (sub-GEO), so it sits lower in the sky',
              'Wind pushed the antenna off target during the slew (gusts), so it overshot the slot',
            ],
            reviewHint: 'Compare the two orbital slots and the pointing angles from Vermont.',
            correctIndex: 0,
            explanation:
              "TIDEMARK-1 sits at 53°W and TIDEMARK-2 at 45°W, 8 degrees further east along the GEO arc. Vermont is at 72.6°W, so both slots are east of us and both sit in the south-east sky. Moving 8° east along the arc swings the dish about 10° further east in azimuth (153° to 143°) and drops it about 3° in elevation (35° to 32°). That's because the farther a slot is from the station's own longitude, the further it sits from due south and the lower it rides. Different GEO satellites need different pointing angles from the same station.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 3: BEACON ACQUISITION
    // ============================================================
    {
      id: 'navigate-rx-beacon',
      // S0421: Skill in operating network equipment - navigating to the receive
      // analysis panel to configure spectrum analyzer for beacon acquisition
      nice: ['S0421'],
      title: 'Open RX Analysis Tab',
      description: 'Click the RX Analysis tab to access the spectrum analyzer and receiver equipment.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-antenna-slew-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'ground-station-selected',
          description: 'Vermont Station Active',
          params: { groundStationId: 'VT-01' },
          mustMaintain: true,
        },
        {
          type: 'tab-active',
          description: 'RX Analysis Tab Open',
          params: { tab: 'rx-analysis' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'understand-frequency-calculation',
      // K0773: Knowledge of telecommunications principles and practices - calculating the
      // correct IF frequency from RF frequency and LO before configuring equipment
      nice: ['K0773'],
      title: 'Calculate Beacon IF Frequency',
      description: 'Before configuring the spectrum analyzer, you need to calculate where the TIDEMARK-2 beacon will appear at IF.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-rx-beacon'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          description: 'RX Analysis Tab Open',
          params: { tab: 'rx-analysis' },
          mustMaintain: true,
        },
        {
          type: 'status-check',
          description: 'Calculate IF Frequency',
          params: {
            question: "TIDEMARK-2's beacon transmits at 4,180 MHz RF. With the LNB LO at 5,250 MHz, what IF frequency should you see the beacon at?",
            options: [
              '1,070 MHz (LO minus RF = 5,250 - 4,180)',
              '9,430 MHz (LO plus RF = 5,250 + 4,180)',
              '1,074.5 MHz (LO minus RF = 5,250 - 4,175.5)',
              '2,090 MHz (RF divided by two = 4,180 / 2)',
            ],
            reviewHint: 'Use the LNB mixing rule in your brief and double-check the units.',
            correctIndex: 0,
            explanation:
              "The LNB downconverts by mixing with the local oscillator, so IF = LO - RF = 5,250 - 4,180 = 1,070 MHz. The 1,074.5 MHz option is TIDEMARK-1's beacon IF, and TIDEMARK-2 has its own beacon frequency. Adding LO and RF gives 9,430 MHz, which isn't an IF.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'configure-speca-beacon',
      // K0773: Knowledge of telecommunications principles and practices - selecting appropriate
      // span and RBW for CW beacon observation
      // S0421: Skill in operating network equipment - configuring spectrum analyzer parameters
      // including center frequency, span and the amplitude window
      nice: ['K0773', 'S0421'],
      title: 'Configure Spectrum Analyzer for TIDEMARK-2 Beacon',
      description:
        'Set the spectrum analyzer for the TIDEMARK-2 beacon: Center 1070 MHz, Span 0.01 MHz (10 kHz), Min Amp -115 dBm, Max Amp -35 dBm. Leave RBW on Auto. At a 10 kHz span it settles near 30 Hz, and that narrow filter pulls the noise floor down under the CW beacon.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['understand-frequency-calculation'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'speca-center-frequency',
          description: 'Center Frequency: 1070 MHz',
          params: {
            centerFrequency: 1070e6 as Hertz,
            centerFrequencyTolerance: 1e6,
          },
          mustMaintain: true,
        },
        {
          type: 'speca-span-set',
          description: 'Span: 10 kHz (narrow for CW)',
          params: {
            span: 10e3,
            frequencyTolerance: 5e3,
          },
          mustMaintain: true,
        },
        {
          type: 'speca-min-amplitude',
          description: 'Min Amp: -115 dBm',
          params: {
            // Phase 29 (nats-r4-s04-F4): the ~-100 dBm floor sits 15 dB clear of the bottom edge;
            // tolerance 3 so the shift-start -120 dBm window does not count as set
            minAmplitude: -115 as dBm,
            minAmplitudeTolerance: 3,
          },
          mustMaintain: true,
        },
        {
          type: 'speca-max-amplitude',
          description: 'Max Amp: -35 dBm',
          params: {
            // The -43 dBm beacon sits 8 dB under the top; tolerance 3 so the
            // shift-start -30 dBm window does not count as set
            maxAmplitude: -35 as dBm,
            maxAmplitudeTolerance: 3,
          },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'acquire-beacon',
      // K1032: Knowledge of satellite-based communication systems - understanding the role
      // of beacon signals in satellite link establishment and health monitoring
      nice: ['T0153', 'K1032'],
      title: 'Confirm the TIDEMARK-2 Beacon',
      description: 'Find the beacon line at 1,070 MHz on the spectrum analyzer and read its level (the Peak readout in the Spectrum Analyzer Controls card, next to Peak Search).',
      groundStation: 'VT-01',
      intent: 'confirm',
      prerequisiteObjectiveIds: ['configure-speca-beacon'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'signal-detected',
          description: 'Beacon Signal Detected',
          params: {
            signalId: 'TIDEMARK-2-Beacon',
            minPower: -95 as dBm,
            requiresObservation: true,
            observationTab: 'rx-analysis',
          },
          mustMaintain: false,
        },
        {
          type: 'signal-level-correct',
          description: 'Beacon Level Stable',
          params: {
            signalId: 'TIDEMARK-2-Beacon',
            // On-axis the beacon reads about -43 dBm (nats-r3 S4: Peak -43.3); sidelobe pickup
            // while the dish is elsewhere is far below this
            minPower: -60 as dBm,
            requiresObservation: true,
            observationTab: 'rx-analysis',
          },
          mustMaintain: true,
        },
        {
          type: 'status-check',
          description: 'Read the Beacon Level',
          params: {
            question: 'What level does the TIDEMARK-2 beacon line read on the analyzer?',
            options: [
              'Between -60 and -40 dBm, far above the noise floor',
              'Below -90 dBm, barely clear of the noise floor',
              'Above -25 dBm, pinned against the top of the screen',
              'No line at 1,070 MHz: the beacon is not on screen',
            ],
            reviewHint: 'Read Peak beside Peak Search and compare it with the scale on the plot.',
            correctIndex: 0,
            // Analyzer Peak -43.3 dBm with VT-01 off-air (nats-r3 S4; the AGC
            // lifts the beacon a few dB when there is no carrier in its passband)
            explanation:
              "The beacon reads about -43 dBm (within a couple of dB), more than 50 dB over the noise floor in a 30 Hz RBW. VT-01 isn't transmitting yet and nobody else uplinks to a brand-new bird, so the beacon and noise are all the analyzer's AGC sees, and it lifts the beacon a few dB. The AGC is the automatic gain control. A strong, steady line at the calculated IF proves the pointing and the LNB setup.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 20,
    },
    {
      id: 'verify-beacon-acquisition',
      // K1032: Knowledge of satellite-based communication systems - understanding that
      // beacon acquisition confirms both antenna pointing and LNB frequency configuration
      // K0773: Knowledge of telecommunications principles and practices - comprehending
      // how RF-to-IF conversion must be correct to observe the beacon at expected frequency
      nice: ['K1032', 'K0773'],
      title: 'Verify Beacon Acquisition',
      description: 'Confirm understanding of what beacon acquisition indicates.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['acquire-beacon'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Beacon Significance Understood',
          params: {
            question: 'What does a stable beacon signal confirm?',
            options: [
              'Only the antenna pointing, not the LNB frequency',
              'Only the LNB LO frequency, not the antenna pointing',
              'Both the antenna pointing and the LNB frequency are correct',
              'Neither, because the beacon is independent of ground equipment',
            ],
            reviewHint: 'Trace the beacon from the satellite to the analyzer and identify which components it passes through.',
            correctIndex: 2,
            explanation:
              "A stable beacon confirms both. First, the antenna is pointed at the correct satellite. Second, the LNB LO frequency is set correctly to downconvert the beacon RF to the expected IF. If either were wrong, you wouldn't see the beacon at the expected frequency.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'verify-beacon-chain-quiz',
      // K0773: Knowledge of telecommunications principles and practices - understanding
      // the entire receive chain from antenna to spectrum analyzer
      nice: ['K0773'],
      title: 'Understand Receive Chain Validation',
      description: 'Understand what the beacon proves about the receive chain before configuring the modem.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-beacon-acquisition'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand Chain Validation',
          params: {
            question: 'We verified the beacon on the spectrum analyzer. Why is this important before configuring the receiver modem?',
            options: [
              'It proves the RF path works - feed, LNB, cables - so a modem fault would be configuration',
              'The modem needs the beacon to lock - it acquires carrier, then symbol timing from it',
              'The beacon configures the modem - center frequency, bandwidth and more are read from the analyzer',
              'It is a procedural requirement - a checklist step, sign-off - with no technical purpose',
            ],
            reviewHint: 'Compare what the beacon tests with what the modem needs for lock.',
            correctIndex: 0,
            explanation:
              "Seeing the beacon proves the receive path: pointing, LNB and cables all work. If the modem doesn't lock after this, check two things. Is there a carrier to lock to? Then, do the modem settings match it? You don't need to go back to the antenna. Center the analyzer on the modem's frequency and widen the span: no raised hump means there's no carrier to lock to, and a hump without lock points to the modem settings.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 4: RECEIVER CONFIGURATION
    // ============================================================
    {
      id: 'configure-rx-frequency',
      // K0773: Knowledge of telecommunications principles and practices - calculating
      // downlink IF frequency from transponder RF output and LNB local oscillator
      // S0421: Skill in operating network equipment - configuring receiver modem
      // frequency and bandwidth parameters to match satellite transponder output
      nice: ['K0773', 'S0421', 'T1567'],
      title: 'Configure RX Modem Frequency',
      description:
        "Set the receiver modem to the TIDEMARK-2 downlink IF frequency, 1458 MHz. It's calculated from the transponder downlink RF (3,792 MHz) and the LNB LO. Bandwidth stays 36 MHz, because TIDEMARK-2 runs the same 36 MHz carrier plan.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-beacon-chain-quiz'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'rx-modem-frequency-set',
          description: 'RX Frequency: 1458 MHz',
          params: {
            frequency: 1458e6,
            frequencyTolerance: 1e6,
          },
          maintainUntilObjectiveComplete: true,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'configure-rx-modulation',
      // K0773: Knowledge of telecommunications principles and practices - understanding
      // digital modulation schemes (QPSK) and forward error correction (FEC) rates
      // and their relationship to link performance
      nice: ['K0773', 'T1567'],
      title: 'Configure RX Modem Modulation',
      description:
        "Set the receiver modem FEC to 3/4 for TIDEMARK-2's carrier plan. Modulation stays QPSK. Don't expect lock yet, because TIDEMARK-2 is new and nobody uplinks to it. The carrier this modem waits for is VT-01's own, once the transmit side is up.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['configure-rx-frequency'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'rx-modem-fec-set',
          description: 'FEC: 3/4',
          params: {
            fec: '3/4',
          },
          maintainUntilObjectiveComplete: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 5: TRANSMITTER CONFIGURATION
    // ============================================================
    {
      id: 'navigate-tx-chain',
      // S0421: Skill in operating network equipment - navigating to the transmit
      // chain panel to configure uplink equipment
      nice: ['S0421'],
      title: 'Open TX Chain Tab',
      description: 'Click the TX Chain tab to access the transmitter modem, BUC, and HPA controls.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['configure-rx-modulation'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'ground-station-selected',
          description: 'Vermont Station Active',
          params: { groundStationId: 'VT-01' },
          mustMaintain: true,
        },
        {
          type: 'tab-active',
          description: 'TX Chain Tab Open',
          params: { tab: 'tx-chain' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'verify-tx-initial-state',
      // K0740: Knowledge of system performance indicators - understanding HPA and BUC
      // status indicators
      nice: ['T0431', 'K0740'],
      title: 'Verify TX Chain Status',
      description: 'Check the current state of the transmit chain before configuring for TIDEMARK-2.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-tx-chain'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          description: 'TX Chain Tab Open',
          params: { tab: 'tx-chain' },
          mustMaintain: true,
        },
        {
          type: 'status-check',
          description: 'Verify TX Chain State',
          params: {
            question: "What is the current state of VT-01's transmit chain?",
            options: [
              'BUC is muted and HPA is disabled - no RF output (safe state for switchover)',
              'BUC and HPA are both active - RF output still going to TIDEMARK-1 (not yet safed)',
              'BUC and HPA are powered off - no RF output (cold chain, full restart needed)',
              'BUC and HPA are faulted - no RF output (alarm latched, reset required)',
            ],
            reviewHint: 'Check the BUC mute indicator and the HPA output switch at Vermont.',
            correctIndex: 0,
            explanation:
              "The transmit chain was placed in a safe state for the switchover, with the BUC muted and the HPA disabled. That's standard procedure when changing satellites, so nothing radiates at the wrong bird while you repoint. ME-02 is handling TIDEMARK-1 traffic, so VT-01 doesn't need to transmit until TIDEMARK-2 is ready.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'configure-tx-modem',
      // K0773: Knowledge of telecommunications principles and practices - configuring
      // uplink parameters including IF frequency, bandwidth, power level, and modulation
      // S0421: Skill in operating network equipment - setting transmitter modem parameters
      // to establish uplink through the satellite transponder
      nice: ['K0773', 'S0421', 'T1567'],
      title: 'Configure TX Modem',
      description:
        'Retune the transmitter modem to 983 MHz IF for the TIDEMARK-2 uplink (TP-1, 6,017 MHz RF), then set it transmitting. The 36 MHz bandwidth, -7 dBm power and QPSK 3/4 carry over from TIDEMARK-1. The BUC is still muted, so nothing radiates yet.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-tx-initial-state'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tx-modem-frequency-set',
          description: 'TX Frequency: 983 MHz',
          params: {
            frequency: 983e6, // TM-2 TP-1: 7000 - 983 = 6017 MHz (LSB)
            frequencyTolerance: 1e6,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'tx-modem-transmitting',
          description: 'TX Modem Set to Transmitting',
          params: {
            transmitting: true,
          },
          maintainUntilObjectiveComplete: true,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'understand-buc-hpa-sequence',
      // K0770: Knowledge of system administration principles and practices - understanding
      // proper power-up sequencing for RF equipment
      // K0741: Knowledge of system availability measures - preventing equipment damage
      // through correct operational sequences
      nice: ['K0770', 'K0741'],
      title: 'Understand TX Sequence',
      description: 'Before enabling the transmit path, understand the correct sequence.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['configure-tx-modem'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand TX Sequence',
          params: {
            question: 'You need to enable the transmit path. What is the correct sequence and why?',
            options: [
              'Unmute BUC first, then enable HPA - drive the chain from input to output',
              'Enable HPA first, then unmute BUC - an HPA with no input puts out nothing at all',
              'Enable both at once, order is irrelevant - the chain settles either way',
              'Press transmit on the modem, nothing else - the modem sequences them itself',
            ],
            reviewHint: 'Trace the signal from the modem to the amplifier and review the startup procedure.',
            correctIndex: 0,
            explanation:
              "Always enable the signal chain from input to output, with the BUC first and the HPA second. An enabled HPA with no input signal can oscillate or amplify noise. Unmuting the BUC first means the HPA sees a proper signal as soon as it's enabled, which is the same principle as any amplifier chain.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'enable-transmit-path',
      // K0741: Knowledge of system availability measures - understanding the significance
      // of unmuting BUC and enabling HPA for full duplex satellite communications
      nice: ['K0741'],
      title: 'Enable Transmit Path',
      description: 'Unmute BUC and enable HPA for transmission, in the correct sequence.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['understand-buc-hpa-sequence'],
      timeLimitSeconds: 2 * 60,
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
      points: 10,
    },
    {
      id: 'verify-rx-lock',
      // K0740: Knowledge of system performance indicators - understanding C/N thresholds
      // required for reliable QPSK demodulation and what constitutes healthy link margin
      nice: ['T0153', 'K0740'],
      title: 'Verify RX Signal Lock',
      description: "Go back to the RX Analysis tab and confirm the receiver modem has locked to VT-01's own carrier coming back down from TIDEMARK-2, with C/N above 10 dB.",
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
          description: 'Raw C/N Above 10 dB',
          params: {
            minCNRatio: 10,
            modemNumber: 1,
            requiresObservation: true,
            observationTab: 'rx-analysis',
          },
          maintainUntilObjectiveComplete: true,
          maintainDuration: 30,
        },
      ],
      conditionLogic: 'AND',
      points: 20,
    },
    {
      id: 'verify-rx-margin-quiz',
      // K0740: Knowledge of system performance indicators - understanding the difference
      // between achieving lock and having adequate operating margin
      // K0773: Knowledge of telecommunications principles - understanding FEC thresholds
      nice: ['K0740', 'K0773'],
      title: 'Understand Link Margin',
      description: 'Understand why we verify C/N margin, not just lock status.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-rx-lock'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand Link Margin',
          params: {
            question: 'The modem shows "Locked" with C/N above 10 dB. Why do we check the C/N value and not just the lock indicator?',
            options: [
              'Lock holds at C/N as low as about 3.7 dB, with no fade margin left - we need margin',
              'The lock indicator is unreliable, often showing false positives - we need a second check',
              '10 dB is the hardware minimum, below it the modem will not run - we need it to function',
              'The C/N value sets the data rate, higher is faster - we need to know the throughput',
            ],
            reviewHint: 'Compare the measured C/N with the minimum needed to keep lock during a fade.',
            correctIndex: 0,
            explanation:
              "For QPSK with FEC 3/4 the modem shows a Required Es/N0 of 5.0 dB. Es/N0 is about 0.8 dB above Raw C/N, so the modem acquires lock from about 4.7 dB C/N (5.0 plus a 0.5 dB acquisition margin, less the 0.8 dB offset). It holds lock down to about 3.7 dB. At threshold it still decodes cleanly, but the next 1 dB fade drops lock. With 10+ dB of C/N there's about 6 dB of margin, so the link stays solid even if weather degrades it. Lock without margin is asking for trouble during the first rain fade.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-full-duplex-quiz',
      // K1032: Knowledge of satellite-based communication systems - understanding
      // full duplex operation through bent-pipe transponder
      nice: ['K1032', 'T0153'],
      title: 'Verify Full Duplex Operation',
      description: 'Confirm you understand what full duplex operation means for this link.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-rx-margin-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand Full Duplex',
          params: {
            question: 'VT-01 now has both receive and transmit paths active to TIDEMARK-2. What confirms full duplex operation?',
            options: [
              'Receiver locked with good C/N, HPA enabled with backoff, no warning alarms - both directions up',
              'Receiver locked with good C/N, satellite ack received, no warning alarms - uplink confirmed by the satellite',
              'TX indicator green, RX indicator green, no warning alarms - both chains showing active',
              'Modem showing "Full Duplex", HPA enabled, no warning alarms - mode confirms the link',
            ],
            reviewHint: 'Check for evidence of a working link in each direction.',
            correctIndex: 0,
            explanation:
              'Full duplex means simultaneous transmit and receive. We confirm it with three checks: the receiver is locked with margin, the HPA is enabled with proper backoff, and there are no warning or critical alarms. The satellite doesn\'t "acknowledge" uplinks, because it\'s a bent-pipe transponder that simply relays what it receives.',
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
        This is Marcus Chen from Halifax spacecraft ops. We finished TIDEMARK-2's last station-keeping maneuvers yesterday, and she's all yours now. Station-keeping is how we hold a satellite in its assigned orbital slot.
      </p>
      <p>
        She came online a week ahead of schedule, so I'm sorry for the short notice.
      </p>
      <p>
        ME-02 has primary on TIDEMARK-1, so there's no customer impact while you work. Give me a shout when you've got lock.
      </p>
      <p>
        TIDEMARK-2 has its own slot and its own frequency plan, so don't just copy the look angles or frequencies that worked for the other bird.
      </p>
    `,
      character: Character.MARCUS_CHEN,
      emotion: Emotion.HAPPY,
      audioUrl: getAssetUrl('/assets/campaigns/nats/4/intro.mp3'),
    },
    objectives: {
      'review-mission-brief': {
        text: `
        <p>
          Good, you've got the mission brief open. This is a standard satellite switchover, but it's your first time doing one end-to-end, so let's be thorough.
        </p>
        <p>
          Since you're new, I'll be handling your training directly. Once I think you're ready, you'll be assigned to a shift rotation with a supervisor like Dana Torres. She runs second shift and keeps her crew sharp. But for now, you're with me.
        </p>
        <p>
          VT-01 is currently locked on TIDEMARK-1 at azimuth 153.2, elevation 35.2. TIDEMARK-2 is about 10 degrees further east in azimuth and a few degrees lower - a short slew, but we still do it by the book.
        </p>
        <p>
          Before we move anything, let's verify exactly where we're starting from. Select Vermont Ground Station in the asset tree and we'll check the current antenna status.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-brief.mp3'),
      },
      'select-vermont-station': {
        text: `
        <p>
          Good. You've got Vermont selected. Now open the ACU Control tab - that's where we verify the current antenna tracking state before making any changes.
        </p>
        <p>
          Always know your starting point before commanding a slew. If you don't know where you are, you can't be sure you'll end up where you want to be.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-select-vermont.mp3'),
      },
      'navigate-acu-verify': {
        text: `
        <p>
          This is the antenna control unit panel. You can see the current pointing angles, tracking mode, and feed status. Before we command a slew to TIDEMARK-2, confirm which satellite we're currently tracking.
        </p>
        <p>
          Look at the position indicators and target selection. The antenna should be pointed at TIDEMARK-1's location right now.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-navigate-acu-verify.mp3'),
      },
      'verify-current-status': {
        text: `
        <p>
          That's right, it's TIDEMARK-1. It's good to confirm you know what you're working with before making changes.
        </p>
        <p>
          Next, tell me what tracking mode the antenna is in and why that matters for the switchover.
        </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-status.mp3'),
      },
      'verify-antenna-initial-state': {
        text: `
        <p>
          Right. Program-track points the dish from ephemeris data. That's the satellite's predicted position, calculated from its orbit. A GEO satellite sits in essentially the same spot, so we follow the math instead of hunting for peak signal.
        </p>
        <p>
          When you command a new target, the ACU calculates the slew path to TIDEMARK-2's position and moves the antenna smoothly from one set of coordinates to the other.
        </p>
        <p>
          Keep program-track, select TIDEMARK-2 as the target and press Move to Target. The ACU will handle the rest.
        </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-verify-antenna.mp3'),
      },
      'command-antenna': {
        text: `
        <p>
          Antenna's on TIDEMARK-2. Nice and smooth - you watched the position indicators walk it across.
        </p>
        <p>
          It moved about 10 degrees east in azimuth and 3 degrees down in elevation. That's a short hop for a dish this size, and the ACU still holds it to a safe slew rate to spare the mount.
        </p>
        <p>
          Before we go on, think about why the angles changed.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-antenna.mp3'),
      },
      'verify-antenna-slew-quiz': {
        text: `
        <p>
          Exactly. TIDEMARK-1 is at 53 West and TIDEMARK-2 is at 45 West, so they're 8 degrees apart along the Clarke belt. That's the ring of geostationary slots above the equator. From here in Vermont, that separation is the angular change you just saw.
        </p>
        <p>
          Every satellite has its own unique look angles from any given ground station. That's why we use program-track with proper ephemeris data instead of just copying numbers from another site.
        </p>
        <p>
          Now let's acquire the beacon. Go to the RX Analysis tab.
        </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-slew-quiz.mp3'),
      },
      'navigate-rx-beacon': {
        text: `
        <p>
          This is where we verify the antenna is actually pointed correctly. The spectrum analyzer will show us the beacon signal - if it's there and at the right frequency, we know the pointing is good.
        </p>
        <p>
          But first, you need to calculate the correct IF frequency for TIDEMARK-2's beacon. It's different from TIDEMARK-1.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-navigate-rx.mp3'),
      },
      'understand-frequency-calculation': {
        text: `
        <p>
          Good math. TIDEMARK-2's beacon is at 4,180 MHz RF, and with our LNB LO at 5,250 MHz, that gives us 1,070 MHz IF. Note that's slightly different from TIDEMARK-1's beacon - every satellite can have different beacon frequencies.
        </p>
        <p>
          Never assume frequencies are the same between satellites. Check the mission brief, do the calculation, configure correctly. Now set up the spectrum analyzer to see that beacon.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-freq-calc.mp3'),
      },
      'configure-speca-beacon': {
        text: `
        <p>
          Spectrum analyzer's configured correctly, with 1,070 MHz at the center. The beacon is a CW carrier, so a narrow span suits it. CW means a steady, unmodulated tone. With RBW on Auto, the 10 kHz span brings the RBW down to about 30 Hz, and that pulls the noise floor way down under the beacon. RBW is the analyzer's filter width. The amplitude window's wide open, so the line sits on screen.
        </p>
        <p>
          The antenna's on target, so the beacon is already on screen, a clean spike right at center frequency and well above the noise floor. Read its level off the Peak readout next to Peak Search.
        </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-speca.mp3'),
      },
      'acquire-beacon': {
        text: `
        <p>
          Marcus here. Charlie pinged me to say you've got the antenna on TIDEMARK-2 and you're seeing the beacon. That's great news, and exactly what we want to see from the ground side.
        </p>
        <p>
          She's been rock solid since we finished station-keeping, and the payload telemetry is nominal from Halifax. Keep going with the configuration, and next think about what a clean beacon actually proves.
        </p>
      `,
        character: Character.MARCUS_CHEN,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-beacon.mp3'),
      },
      'verify-beacon-acquisition': {
        text: `
        <p>
          Exactly right. The beacon confirms both your antenna pointing AND your LNB configuration. If either were wrong, you wouldn't see the beacon at the expected IF frequency.
        </p>
        <p>
          Think about it. Wrong pointing means no signal at all. Wrong LO frequency means the beacon appears at a different IF. Seeing it where you calculated proves both are correct.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-beacon-quiz.mp3'),
      },
      'verify-beacon-chain-quiz': {
        text: `
        <p>
          That's the right way to think about troubleshooting. The beacon on the spectrum analyzer validates everything upstream of that point - antenna, feed, LNB, cables, routing.
        </p>
        <p>
          If the modem doesn't lock after this, the RF path isn't the reason. Check whether there's a carrier to lock to, then check the modem settings.
        </p>
        <p>
          Now configure the receiver modem. The transponder output is at 3,792 MHz RF. With your LO, that's an IF of 1,458 MHz.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-chain-quiz.mp3'),
      },
      'configure-rx-frequency': {
        text: `
        <p>
          Receiver frequency is set to 1,458 MHz, and the 36 MHz bandwidth matches the transponder. The modem will start searching for a carrier at that frequency.
        </p>
        <p>
          The modulation and FEC have to match TIDEMARK-2's signal format too, which is QPSK with rate 3/4 coding. FEC is forward error correction, the extra coding that lets the modem fix bit errors. If you haven't applied them yet, do it now, because these parameters must match exactly what the satellite is transmitting.
        </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-rx-freq.mp3'),
      },
      'configure-rx-modulation': {
        text: `
        <p>
          Modem's set. Don't expect lock yet. TIDEMARK-2 is brand new and nobody's uplinking to it, so all that's on its downlink is the beacon. The carrier this modem is waiting for is ours.
        </p>
        <p>
          So we bring up the transmit side, and the modem locks on our own signal coming back down. Go to the TX Chain tab.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-rx-mod.mp3'),
      },
      'verify-rx-lock': {
        text: `
        <p>
          Catherine here from ME-02. I'm seeing your receiver come online on the network status display. You've got lock on TIDEMARK-2 - that's your own carrier coming back down through the bird.
        </p>
        <p>
          We're holding steady on TIDEMARK-1 over here - all customers are happy, no impact from your switchover work.
        </p>
        <p>
          C/N on your link looks healthy from what I can see on the dashboard. Good margin there.
        </p>
        `,
        character: Character.CATHERINE_VEGA,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-rx-lock.mp3'),
      },
      'verify-rx-margin-quiz': {
        text: `
        <p>
          Exactly. Right at threshold the modem still decodes, but below about 4 dB it won't hold lock, and there's nothing left for the next fade. With 10 dB or more, we have comfortable margin, enough headroom to handle rain fade, aging equipment, or any other factor that might degrade the link slightly.
        </p>
        <p>
          And that lock is on our own uplink, relayed by TIDEMARK-2. One more question before we call the switchover done.
        </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-margin-quiz.mp3'),
      },
      'navigate-tx-chain': {
        text: `
        <p>
          This is the transmit chain, with the BUC and HPA across the top and the Transmitter Modems below them. Signal flows from the modem up through the BUC and HPA to the antenna.
        </p>
        <p>
          Before you configure anything, check what state the chain is in right now.
        </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-navigate-tx.mp3'),
      },
      'verify-tx-initial-state': {
        text: `
        <p>
          Good. With the BUC muted and the HPA disabled, nothing is radiating, and that's the safe state for a switchover. ME-02 is handling all the traffic right now anyway.
        </p>
        <p>
          This is standard procedure when changing satellites, because you don't want to transmit at the wrong bird while you're repointing. That could cause interference for another operator.
        </p>
        <p>
          Now configure the transmitter modem for TIDEMARK-2's uplink parameters.
        </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-tx-state.mp3'),
      },
      'configure-tx-modem': {
        text: `
        <p>
          Transmitter modem's configured at 983 MHz IF, and the 36 MHz bandwidth and QPSK 3/4 carry over from TIDEMARK-1. The BUC LO sits at 7,000 MHz, so 7,000 minus 983 puts your signal at 6,017 MHz, right in the middle of TIDEMARK-2's TP-1 passband. The passband is the range of frequencies that transponder channel accepts.
        </p>
        <p>
          Before we enable the RF path, let's make sure you understand the correct sequence. There's a right order for bringing up the transmit chain.
        </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-tx-modem.mp3'),
      },
      'understand-buc-hpa-sequence': {
        text: `
        <p>
          Right. You bring the chain up from input to output, so the BUC goes first and the HPA second. That way the amplifier sees a proper signal the moment it's enabled, instead of noise or oscillation.
        </p>
        <p>
          An HPA enabled with no input is an amplifier looking for something to amplify, and it'll find noise. On a kilowatt-class amplifier, that's a lot of power spent on noise.
        </p>
        <p>
          Unmute the BUC first, then enable the HPA output.
        </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-sequence.mp3'),
      },
      'enable-transmit-path': {
        text: `
        <p>
          Marcus again from Halifax. We're seeing your uplink appear on the payload side, a clean signal right in the passband with no anomalies. Beauty, eh?
        </p>
        <p>
          Charlie, your trainee did good work today. They were methodical the whole way, with no shortcuts. I'll make the call once you've confirmed everything's up on your side.
        </p>
      `,
        character: Character.MARCUS_CHEN,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/obj-enable-tx.mp3'),
      },
      'verify-full-duplex-quiz': {
        text: `
        <p>
          That's right. Full duplex is confirmed by three things. The receiver is locked with margin, so the downlink works. The HPA is enabled with proper backoff, so the uplink is active. And there are no warnings, so everything's in spec.
        </p>
        <p>
          TIDEMARK-2 is a bent-pipe transponder, so it just relays what it receives and doesn't send acknowledgments. Marcus sees our carrier on the payload side, and our receiver is locked on that same carrier coming back down, which is the round trip. He's just called it from Halifax: full duplex established and the switchover's complete.
        </p>
        <p>
          Well done. VT-01 is now fully operational on TIDEMARK-2, and Catherine deserves credit for holding TIDEMARK-1 steady in Maine the whole time. Now take a proper break, since you've earned it.
        </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/4/complete.mp3'),
      },
    },
  },
};
