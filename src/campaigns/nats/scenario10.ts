import { createRfFrontEnd } from '@app/campaigns/rf-front-end-factory';
import type { AntennaState } from '@app/equipment/antenna';
import { Character, Emotion } from '@app/modal/character-enum';
import type { Objective } from '@app/objectives/objective-types';
import type { ScenarioData } from '@app/ScenarioData';
import { SignalOrigin } from '@app/signal-origin';
import type { dB, dBm, FECType, Hertz, IfFrequency, MHz, ModulationType } from '@app/types';
import { getAssetUrl } from '@app/utils/asset-url';
import type { Degrees } from 'ootk';
import { vermontGroundStation } from './ground-stations';
import { aurora7Satellite, tidemark1Satellite } from './satellites';

/**
 * NATS Level 10: "Customer Pass"
 *
 * Phase: Qualified Operations (Phase 2, Scenario 2 of 8)
 * Time Pressure: Light (per-objective timers only; the "pass window" is narrative)
 * Calculation Required: NO - frequencies pre-configured by previous shift
 * New UI Elements: None - reuses S6 step-track and S2/S4 HPA backoff mechanics
 *
 * NICE Framework Alignment:
 * Tasks, each shown by a scored step:
 *   - T0153: Monitor network capacity and performance
 *   - T0431: Check system hardware availability, functionality, integrity, and efficiency
 *   - T1567: Configure system hardware, software, and peripheral equipment
 *
 * Primary Codes:
 *   - S0478: Skill in providing customer support
 *
 * Supporting Codes:
 *   - K1032: Knowledge of satellite-based communication systems
 *   - K0740: Knowledge of system performance indicators
 *   - S0675: Skill in optimizing system performance
 *
 * Premise: SeaLink (Marcus Chen, Halifax) has booked a 30-minute high-priority
 * data window on AURORA-7. The link is already up from the previous shift on
 * program-track with conservative HPA backoff. For the pass window the operator
 * needs to: switch to step-track for stable beacon hold on the inclined orbit,
 * verify the customer downlink is clean, optimize HPA backoff for more EIRP
 * without overdriving, monitor sustained margin while Marcus watches the link
 * live, then restore conservative settings when the pass closes.
 *
 * Tone: Qualified-operator. Dana introduces by text. Marcus Chen speaks at
 * pre-pass, mid-pass (mid-window throughput acknowledgment), and post-pass.
 * Dana signs off. All quizzes use Character.SYSTEM.
 *
 * Story Continuity:
 *   - First scenario with an active customer voice during operations (S4 was
 *     bracketing only).
 *   - AURORA-7 still aging; same inclined-orbit behavior as S6/S8.
 *   - BUC LO 7500 MHz + TX IF 1447 MHz matches the S6 convention so the
 *     player isn't asked to re-derive frequencies mid-customer-pass.
 *
 * Technical Reference (AURORA-7):
 *   - LNB LO: 5250 MHz → Beacon IF 1085 MHz, Downlink IF 1422 MHz
 *   - BUC LO: 7500 MHz → TX IF 1447 MHz (matches S6 convention)
 *   - Bandwidth: 24 MHz
 */

export const scenario10Data: ScenarioData = {
  id: 'nats-scenario10',
  prerequisiteScenarioIds: ['nats-scenario9'],
  url: 'nats/scenarios/nats-scenario10',
  imageUrl: 'nats/10/card.webp',
  number: 10,
  title: 'Customer Pass',
  subtitle: 'High-Throughput Window on AURORA-7',
  duration: '25-30 min',
  difficulty: 'intermediate',
  missionType: 'Customer Operations',
  description: `SeaLink has booked a 30-minute high-priority data window on AURORA-7, a routine maritime synchronization burst. Marcus Chen in Halifax is watching live from the spacecraft side. The link is up from the overnight shift on program-track with a conservative 10 dB HPA backoff.<br><br>That isn't the right setup for a sustained high-throughput window on an inclined-orbit bird. You need step-track to hold the beacon through the figure-8 drift, and a tighter HPA backoff to give the customer the EIRP margin they're paying for, without overdriving the amp.<br><br>Marcus will be watching payload telemetry on his end throughout the pass. It's standard work. Just don't break the link with a customer watching.`,
  equipment: ['9-meter C-band Antenna', 'RF Front End', 'Spectrum Analyzer', 'RX/TX Modems'],
  timeLimitSeconds: 30 * 60,
  settings: {
    isSync: true,
    scenarioStartDate: '2026-02-17',
    scenarioStartWallTime: '09:45:00',
    groundStations: [
      {
        ...vermontGroundStation,
        antennasState: [
          {
            // Antenna on AURORA-7 in program-track. Beacon lock marginal due to
            // inclined-orbit drift - step-track is required for sustained pass.
            isPowered: true,
            azimuth: 190 as Degrees,
            elevation: 32 as Degrees,
            // polarization: derived from geometry (Phase 29 D8)
            trackingMode: 'program-track',
            isBeaconLocked: true,
            targetSatelliteId: 28899, // AURORA-7
            targetAzimuth: 190 as Degrees,
            targetElevation: 32 as Degrees,
            slewing: false,
            beaconCN: 6.5 as dB, // Marginal under program-track drift
            beaconFrequencyHz: 4165e6 as Hertz, // AURORA-7 beacon (RF)
            isLocked: true,
          } as Partial<AntennaState>,
        ],
        rfFrontEnds: [
          createRfFrontEnd(vermontGroundStation.rfFrontEnds[0], {
            lnb: {
              isPowered: true,
              loFrequency: 5250 as MHz,
              gain: 65 as dB,
              isExtRefLocked: true,
            },
            buc: {
              isPowered: true,
              isMuted: false, // Uplink live - SeaLink return path
              isLoopback: false,
              loFrequency: 7500 as MHz, // Matches S6 AURORA-7 convention
              isExtRefLocked: true,
              gain: 23 as dB,
            },
            hpa: {
              isPowered: true,
              isHpaEnabled: true,
              isHpaSwitchEnabled: true,
              backOff: 10, // Conservative - player optimizes to ~6 dB for pass
              outputPower: 50 as dBm,
              isOverdriven: false,
            },
            gpsdo: {
              isPowered: true,
              isLocked: true,
              gnssSignalPresent: true,
              isGnssSwitchUp: true,
            },
          }),
        ],
        spectrumAnalyzers: [
          {
            ...vermontGroundStation.spectrumAnalyzers[0],
            // Pre-tuned on AURORA-7 beacon at 1085 MHz IF
            centerFrequency: 1085e6 as Hertz,
            span: 100e3 as Hertz,
            rbw: null, // Auto (300 Hz at 100 kHz)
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
                frequency: 1422 as MHz, // AURORA-7 downlink IF (5250 - 3828)
                bandwidth: 24 as MHz,
                modulation: 'QPSK',
                fec: '3/4',
              },
            ],
          },
        ],
        transmitters: [
          {
            ...vermontGroundStation.transmitters[0],
            activeModem: 1,
            modems: [
              {
                ...vermontGroundStation.transmitters[0].modems[0],
                modem_number: 1,
                isTransmitting: true,
                isTransmittingSwitchUp: true,
                ifSignal: {
                  ...vermontGroundStation.transmitters[0].modems[0].ifSignal,
                  signalId: 'AURORA-7-Uplink',
                  noradId: 28899,
                  frequency: 1447e6 as IfFrequency, // 7500 - 6053
                  bandwidth: 24e6 as Hertz,
                  modulation: 'QPSK' as ModulationType,
                  fec: '3/4' as FECType,
                  origin: SignalOrigin.TRANSMITTER,
                  power: -7 as dBm,
                },
              },
            ],
          },
        ],
      },
    ],
    satellites: [aurora7Satellite, tidemark1Satellite],
    missionBriefUrl: 'https://docs.signalrange.space/campaign-1/scenario-10?content-only=true&dark=true',
    isExtraSatellitesVisible: true,
  },
  objectives: [
    // ============================================================
    // MISSION PREPARATION
    // ============================================================
    {
      id: 'review-mission-brief',
      nice: ['K0645'],
      title: 'Review Customer Pass Brief',
      description: 'Open the pass brief and acknowledge the SeaLink window.',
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
          description: 'Acknowledge Pass Window',
          params: {
            character: Character.SYSTEM,
            question: 'Ready to take the SeaLink high-throughput pass on AURORA-7?',
            options: ['Yes - link is up on program-track. Switching to pass configuration.'],
            reviewHint: "Review the booked interval and SeaLink's service requirements.",
            correctIndex: 0,
            explanation: 'The window opens at 10:00 and the customer is already on the line, so get the station into pass configuration first.',
            pointPenalty: 0,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },

    // ============================================================
    // PHASE 1: PRE-PASS TRACKING SETUP
    // ============================================================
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
    {
      id: 'dashboard-sweep',
      nice: ['T0153', 'K0741'],
      title: 'Pre-Pass Alarm Sweep',
      description: 'Check the Dashboard for active alarms before the customer window opens.',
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
          description: 'Confirm Alarm State',
          params: {
            character: Character.SYSTEM,
            question: 'What is the alarm state on VT-01 going into the pass?',
            options: [
              'No warning or critical alarms - link up on AURORA-7',
              'LNB reference unlocked - RX alarm, link degraded on AURORA-7',
              'HPA output fault - TX alarm, uplink down on AURORA-7',
              'GPSDO holdover - timing alarm, link at risk on AURORA-7',
            ],
            reviewHint: 'Check the active alarms before making any changes to the station.',
            correctIndex: 0,
            explanation:
              "The board shows nothing above informational, so the link is healthy and it's safe to push it harder for the customer window. Any of the other three would appear as a warning or critical alarm, and none is showing.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'why-step-track',
      nice: ['K1032', 'K0773'],
      title: 'Confirm Tracking Mode for the Pass',
      description: 'Choose the right tracking strategy for a 30-minute sustained pass on AURORA-7.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['dashboard-sweep'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Pick the Tracking Mode',
          params: {
            character: Character.SYSTEM,
            question: 'AURORA-7 is on program-track right now. Why is that wrong for a 30-minute high-throughput window?',
            options: [
              'Inclined orbit drift will degrade C/N across the pass - step-track holds beacon optimum continuously',
              'Program-track burns more motor cycles over a long pass - step-track moves the dish in fewer, smaller steps',
              'Program-track is only certified for the TIDEMARK birds - step-track is the approved mode for AURORA-7',
              'The SeaLink contract requires step-track for every window - orbit type does not enter into the decision',
            ],
            reviewHint: "Compare the satellite's motion during the booking with the antenna beamwidth.",
            correctIndex: 0,
            explanation:
              'Program-track steers the dish along the ephemeris, which is the predicted orbit. On a long pass the figure-8 drift of an inclined bird bleeds away C/N. Step-track keeps nudging the dish to hold the beacon at its peak, which is what a sustained pass needs. The other options give reasons that have nothing to do with how the orbit moves.',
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
      nice: ['S0421', 'K1032'],
      title: 'Switch to Step-Track',
      description: 'On ACU Control, turn on the Step-Track Optimization switch in the Program Track card.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['why-step-track'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          hidden: true,
          description: 'ACU Control Open',
          params: { tab: 'acu-control' },
          mustMaintain: true,
        },
        {
          type: 'antenna-tracking-mode-set',
          description: 'Step-Track Active',
          params: { trackingMode: 'step-track' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'acquire-stable-beacon',
      nice: ['T0153', 'K1032'],
      title: 'Acquire Stable Beacon Lock',
      description: 'Keep the beacon locked under step-track for 15 seconds to confirm it is holding the peak.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['enable-step-track'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'antenna-beacon-locked',
          description: 'Beacon Lock Sustained',
          mustMaintain: true,
          maintainDuration: 15,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 2: CUSTOMER LINK VERIFICATION
    // ============================================================
    {
      id: 'verify-rx-lock',
      nice: ['T0153', 'K0740'],
      title: 'Verify Customer Downlink',
      description: 'Open RX Analysis and confirm receive modem 1 is locked on the AURORA-7 downlink with C/N above 8 dB.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['acquire-stable-beacon'],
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
          description: 'RX Modem Locked',
          params: { modemNumber: 1, requiresObservation: true, observationTab: 'rx-analysis' },
          mustMaintain: true,
        },
        {
          type: 'receiver-snr-threshold',
          description: 'C/N Above 8 dB',
          params: { modemNumber: 1, minCNRatio: 8, requiresObservation: true, observationTab: 'rx-analysis' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'payload-integrity-check',
      nice: ['K0740', 'T0153'],
      title: 'Payload Data Integrity',
      description: 'Confirm the indicators that prove the customer payload path is clean.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-rx-lock'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Payload Health Indicators',
          params: {
            character: Character.SYSTEM,
            question: 'Marcus wants confirmation that his payload telemetry is clean. Which set of indicators proves the data path is healthy from end to end?',
            options: [
              'Frame sync locked + CRC valid + FEC engaged with no uncorrectables',
              'RX power above -70 dBm + AGC in range + C/N above the 8 dB threshold',
              'Antenna beacon lock + step-track holding + C/N at peak on the analyzer',
              'Modem temperature inside spec + fans nominal + no hardware alarms shown',
            ],
            reviewHint: 'Check the payload counters as well as carrier and frame lock.',
            correctIndex: 0,
            explanation:
              "Beacon lock and C/N only prove the RF path. Frame sync, CRC and FEC with no uncorrectable errors show that the data itself is arriving intact, and that's the layer the customer cares about.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'verify-uplink-active',
      nice: ['T0431', 'K0740'],
      title: 'Verify Uplink Return Path',
      description: 'On the TX Chain tab, confirm the BUC is unmuted and the HPA is enabled and not overdriven, so the uplink is carrying the SeaLink return traffic.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['payload-integrity-check'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          hidden: true,
          description: 'TX Chain Open',
          params: { tab: 'tx-chain' },
          mustMaintain: true,
        },
        {
          type: 'buc-unmuted',
          description: 'BUC Unmuted',
          params: { requiresObservation: true, observationTab: 'tx-chain' },
          mustMaintain: true,
          // Q2: a read of the running uplink, never a toggle
          requiresChange: false,
        },
        {
          type: 'hpa-enabled',
          description: 'HPA Enabled',
          params: { requiresObservation: true, observationTab: 'tx-chain' },
          mustMaintain: true,
          requiresChange: false,
        },
        {
          type: 'hpa-not-overdriven',
          description: 'HPA Not Overdriven',
          params: { requiresObservation: true, observationTab: 'tx-chain' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 3: HPA BACKOFF OPTIMIZATION FOR THE PASS
    // ============================================================
    {
      id: 'assess-current-backoff',
      nice: ['S0675', 'K0740'],
      title: 'Assess Current HPA Backoff',
      description: 'Decide whether the 10 dB HPA backoff the link inherited from the overnight shift suits a customer window.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-uplink-active'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Backoff Assessment',
          params: {
            character: Character.SYSTEM,
            question: 'The HPA is at 10 dB backoff. For a 30-minute customer window that needs sustained margin, what is the situation?',
            options: [
              'Safe but conservative - tighter backoff gives the customer more EIRP without breaking the amp',
              'Already optimal - never take backoff below 10 dB for a customer pass whatever the margin ask',
              'Too aggressive - raise backoff to 15 dB before the pass so the amp has room for the long window',
              'Irrelevant - only the HPA output power number matters and backoff is a bench setting for the crew',
            ],
            reviewHint: 'Compare the measured customer margin with the minimum required for the full window.',
            correctIndex: 0,
            explanation:
              '10 dB is a quiet-shift default, which gives 50 dBm (100 W). Tightening to 6 dB gives 54 dBm (251 W), which is 4 dB more EIRP for a customer expecting sustained margin, as long as the amp stays linear.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'optimize-hpa-backoff',
      nice: ['S0675', 'S0421', 'T1567'],
      title: 'Tighten HPA Backoff for the Pass',
      description: 'On the TX Chain tab, set the HPA backoff to 6 dB to give the customer more EIRP during the pass window.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['assess-current-backoff'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          hidden: true,
          description: 'TX Chain Open',
          params: { tab: 'tx-chain' },
          mustMaintain: true,
        },
        {
          type: 'hpa-back-off-set',
          description: 'Backoff: 6 dB',
          params: { backOff: 6, backOffTolerance: 1 },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-no-overdrive',
      nice: ['S0675', 'T0431'],
      title: 'Confirm HPA Stays Linear',
      description: 'Watch the HPA for 10 seconds and confirm it is not overdriven at 6 dB backoff.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['optimize-hpa-backoff'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'hpa-not-overdriven',
          description: 'HPA Not Overdriven',
          mustMaintain: true,
          maintainDuration: 10,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'imd-tradeoff-check',
      nice: ['K0740', 'S0675'],
      title: 'Acknowledge the IMD Cost',
      description: 'Confirm what extra EIRP costs in amplifier linearity.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-no-overdrive'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'EIRP vs Linearity',
          params: {
            character: Character.SYSTEM,
            question: 'Lowering backoff from 10 dB to 6 dB increases EIRP. What is the cost to watch during a sustained pass?',
            options: [
              'IMD products rise as the amp moves closer to saturation - monitor for overdrive across the window',
              'Backoff has no effect on IMD at this power level - monitor the reflected power across the window',
              'Lower backoff cools the amp because the gain is lower - monitor the HPA temperature across the window',
              'EIRP and IMD are independent at 6 dB backoff - monitor the C/N on the return path across the window',
            ],
            reviewHint: "Check the amplifier's operating point and trend under sustained load.",
            correctIndex: 0,
            explanation:
              "Closer to saturation means more IMD, the distortion products the amp creates when it's pushed hard. Third-order products get about 2 dB worse for every dB of backoff given up, so going from 10 dB to 6 dB takes the IM3 (2-tone) readout from about -43 to -35 dBc. That spends a small amount of linearity for a meaningful EIRP gain, and the thing to watch is overdrive, which starts below 3 dB of backoff.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },

    // ============================================================
    // PHASE 4: THE PASS WINDOW (10:00-10:30)
    // ============================================================
    {
      // Q4 (r2-s10-F1): the setup finishes around 09:50; the window opens at
      // 10:00. A real wait, offered as a skip once the station is ready.
      // Phase 28 D1 (nats-r3-s10-F2): the wait ends on the station clock, not
      // after a fixed 10 min, so the skip lands at 10:00 ("Skip to 10:00")
      id: 'stand-by-for-window',
      nice: ['T0153', 'K1032'],
      title: 'Stand By for the 10:00 Window',
      description:
        'The station is in pass configuration and the SeaLink window opens at 10:00 on the station clock. Keep the beacon locked on step-track until then: wait it out, or use the skip control in the command bar (Skip to 10:00). The mission timer holds while you wait.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['imd-tradeoff-check'],
      timeSkip: { label: 'standby', availableAfterConditions: true },
      conditions: [
        {
          type: 'antenna-beacon-locked',
          description: 'Beacon Held on Standby',
          mustMaintain: true,
        },
        {
          type: 'scenario-time-reached',
          description: 'Station Clock Reaches 10:00',
          params: { scenarioTime: '10:00' },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'sustain-rx-margin',
      nice: ['T0153'],
      title: 'Window Open: Customer Downlink Margin',
      description: 'It is 10:00 and the window is open. Hold the receive C/N above the 9 dB customer threshold while Marcus confirms the payload on his side.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['stand-by-for-window'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'receiver-snr-threshold',
          description: 'C/N Held Above 9 dB for 30 s',
          params: { modemNumber: 1, minCNRatio: 9 },
          mustMaintain: true,
          maintainDuration: 30,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'sustain-beacon-track',
      nice: ['K1032', 'T0153'],
      title: 'Hold Through the Window',
      description:
        'Hold the link to the 10:30 close on the station clock: beacon locked on step-track as AURORA-7 drifts, C/N above 9 dB. Watch it through, or use the skip control in the command bar (Skip to 10:30) to run the window; Marcus calls the close.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['sustain-rx-margin'],
      // Phase 28 D1 (nats-r3-s10-F1): the hold ends at 10:30 on the station
      // clock, so the skip stops at the close instead of overrunning it
      timeSkip: { label: 'SeaLink pass window', availableAfterConditions: true },
      conditions: [
        {
          type: 'antenna-beacon-locked',
          description: 'Beacon Stays Locked',
          mustMaintain: true,
        },
        {
          type: 'receiver-snr-threshold',
          description: 'C/N Held Above 9 dB',
          params: { modemNumber: 1, minCNRatio: 9 },
          mustMaintain: true,
        },
        {
          type: 'antenna-tracking-mode-set',
          description: 'Step-Track Held',
          params: { trackingMode: 'step-track' },
          mustMaintain: true,
        },
        {
          type: 'scenario-time-reached',
          description: 'Window Closes at 10:30',
          params: { scenarioTime: '10:30' },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 5: PASS CLOSE
    // ============================================================
    {
      id: 'restore-conservative-backoff',
      nice: ['S0421', 'S0675', 'T1567'],
      title: 'Restore Conservative Backoff',
      description: 'The pass window has closed. Set the HPA backoff back to its 10 dB resting value, which reduces stress on the amp between passes.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['sustain-beacon-track'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'hpa-back-off-set',
          description: 'Backoff: 10 dB',
          params: { backOff: 10, backOffTolerance: 1 },
          mustMaintain: true,
        },
        {
          type: 'hpa-not-overdriven',
          description: 'HPA Healthy',
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'final-pass-snapshot',
      nice: ['S0478'],
      title: 'Final Pass Disposition',
      description: 'Pick the summary line that tells Marcus what the customer received during the window.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['restore-conservative-backoff'],
      timeLimitSeconds: 1 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Pass Summary',
          params: {
            character: Character.SYSTEM,
            question: 'Which line is the right disposition to give Marcus for the pass?',
            options: [
              'AURORA-7 pass complete - step-track held throughout, C/N margin sustained, no overdrive events, HPA returned to 10 dB',
              'AURORA-7 pass aborted - step-track failed to acquire, C/N margin lost, no overdrive events, HPA returned to 10 dB',
              'AURORA-7 pass complete - program-track held throughout, C/N margin sustained, no overdrive events, HPA left at 6 dB',
              'AURORA-7 pass complete - step-track held throughout, C/N margin sustained, one brief overdrive event, HPA returned to 10 dB',
            ],
            reviewHint: 'Compare the service limits with the measurements taken throughout the pass.',
            correctIndex: 0,
            explanation:
              "That's a clean delivery: step-track held, margin sustained, no overdrive, and the amp back at its resting 10 dB. The other lines either contradict what happened during the pass or leave the HPA at 6 dB.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'log-customer-pass',
      nice: ['K0645', 'S0478'],
      title: 'Log the Customer Pass',
      description:
        'Type the pass into the Operations Log (log icon in the station sidebar): the window and what you did with the HPA backoff. Then pick the matching shift-log line.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['final-pass-snapshot'],
      timeLimitSeconds: 1 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'ops-log-entry',
          description: 'Pass Typed in Ops Log',
          params: { logKeywords: ['pass|window|sealink', 'backoff'], logMinLength: 20 },
          mustMaintain: false,
        },
        {
          type: 'status-check',
          description: 'Shift Log Entry',
          params: {
            character: Character.SYSTEM,
            question: 'Which entry correctly records this pass in the operations log?',
            options: [
              'SeaLink pass on AURORA-7 - step-track, HPA 6 dB backoff for the window then restored to 10 dB. Margin held, no link events.',
              'AURORA-7 routine monitoring - program-track, HPA 10 dB backoff held throughout the shift. Margin held, no customer impact.',
              'SeaLink pass on AURORA-7 deferred - step-track engaged, HPA 6 dB backoff staged for the window. Link not ready, customer notified.',
              'SeaLink pass on AURORA-7 - step-track, HPA 6 dB backoff for the window and left there. Overdrive event, customer notified.',
            ],
            reviewHint: 'Check the window times, changes made, customer outcome and final amplifier setting.',
            correctIndex: 0,
            explanation:
              'A good entry records what changed (the backoff), what was sustained (the margin) and what was restored (the resting state), so the next operator picks up with full context.',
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
        <em>[Text message from Dana at 09:45]</em>
      </p>
      <p>
        "SeaLink booked a 30-minute high-priority window on AURORA-7 starting at 10:00. Marcus from Halifax is on the line - he'll be watching payload telemetry live. Link's up on program-track from the overnight shift, but you'll want step-track for the pass and a tighter HPA backoff. Standard work. Don't break it with a customer watching."
      </p>
      `,
      character: Character.DANA_TORRES,
      emotion: Emotion.NEUTRAL,
      audioUrl: getAssetUrl('/assets/campaigns/nats/10/intro.mp3'),
    },
    objectives: {
      'why-step-track': {
        text: `
        <p>
          Marcus here from Halifax. We're spun up on our end - payload's nominal, watching the spacecraft side telemetry now. Customer's expecting clean throughput from 10:00 to 10:30 sharp.
        </p>
        <p>
          Get the ground side into pass configuration and I'll be watching the inbound from here.
        </p>
        `,
        character: Character.MARCUS_CHEN,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/10/obj-why-step-track.mp3'),
      },
      'sustain-rx-margin': {
        text: `
        <p>
          Beauty. Payload telemetry's locked on our end - frame sync solid, no FEC uncorrectables, link's coming through clean. The C/N's holding right where we want it.
        </p>
        <p>
          Keep it right there. I'll call the close when the customer's window is done.
        </p>
        `,
        character: Character.MARCUS_CHEN,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/10/obj-sustain-rx-margin.mp3'),
      },
      'sustain-beacon-track': {
        text: `
        <p>
          That's the end of the window. The pass is closed on our side, and the customer has confirmed the data. Telemetry shows a clean delivery with no dropouts. Nicely done.
        </p>
        <p>
          Put the amp back to its 10 dB backoff and I'll pass your summary on to SeaLink ops. Thanks.
        </p>
        <p>
          How's Charlie getting on over in Europe, by the way? I haven't heard from him since he moved.
        </p>
        `,
        character: Character.MARCUS_CHEN,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/10/obj-sustain-beacon-track.mp3'),
      },
      // nats-r3-s02-F1 (D18): past tense; it plays after the entry is logged
      'log-customer-pass': {
        text: `
        <p>
          Marcus says clean. That's a paid pass in the book with margin to spare. Take a breath.
        </p>
        `,
        character: Character.DANA_TORRES,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/10/obj-log-customer-pass.mp3'),
      },
    },
  },
};
