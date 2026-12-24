import { createRfFrontEnd } from '@app/campaigns/rf-front-end-factory';
import { Character, Emotion } from '@app/modal/character-enum';
import type { Objective } from '@app/objectives/objective-types';
import type { ScenarioData } from '@app/ScenarioData';
import type { dB, dBm, Hertz, MHz } from '@app/types';
import { getAssetUrl } from '@app/utils/asset-url';
import type { Degrees } from 'ootk';
import { maineGroundStation, vermontGroundStation } from './ground-stations';
import { ses10Satellite, tidemark1Satellite } from './satellites';

/**
 * NATS Level 2: "Scheduled Maintenance" - Power Down and Recovery Procedures
 *
 * Phase: Introduction (Phase 1, Scenario 2 of 24)
 * Time Pressure: Moderate (maintenance window constraint)
 * Calculation Required: NO - all values provided by Charlie
 * New UI Elements: Equipment power controls, modem transmit controls, antenna positioning
 *
 * NICE Framework Alignment:
 * Primary Codes:
 *   - T1567: Configure system hardware, software, and peripheral equipment
 *   - K0770: Knowledge of system administration principles and practices
 *   - S0421: Skill in operating network equipment
 *
 * Supporting Codes:
 *   - K0645: Knowledge of standard operating procedures (SOPs)
 *   - K0773: Knowledge of telecommunications principles and practices
 *   - K1032: Knowledge of satellite-based communication systems and software
 *   - K0740: Knowledge of system performance indicators
 *   - K0741: Knowledge of system availability measures
 *   - T0153: Monitor network capacity and performance
 *   - T0431: Check system hardware availability, functionality, integrity, and efficiency
 *   - S0077: Skill in securing network communications (RF safety)
 *
 * Premise: The maintenance crew needs to perform work on the TIDEMARK-1 antenna
 * feed assembly. You'll execute proper power-down sequencing to ensure RF safety,
 * move the antenna to maintenance position, then restore full service afterward.
 *
 * Key Learning Objectives:
 * 1. Understand RF safety protocols and why sequence matters
 * 2. Execute proper HPA → BUC → LNB power-down sequence
 * 3. Command antenna to maintenance position
 * 4. Execute proper LNB → BUC → HPA power-up sequence (reverse order)
 * 5. Verify link restoration via beacon signal
 *
 * Character Notes:
 *   - Charlie Brooks: More hands-off this time. Yesterday you only watched;
 *     today you touch the controls and prove you can run a procedure. He'll
 *     provide values but expects you to know which controls to use.
 */

export const scenario2Data: ScenarioData = {
  id: 'nats-scenario2',
  url: 'nats/scenarios/nats-scenario2',
  prerequisiteScenarioIds: ['nats-scenario1'],
  imageUrl: 'nats/2/card.png',
  number: 2,
  title: 'Scheduled Maintenance',
  subtitle: 'Power Down and Recovery Procedures',
  duration: '25-35 min',
  difficulty: 'beginner',
  missionType: 'Routine Operations',
  description: `The maintenance crew needs to perform work on the TIDEMARK-1 antenna feed assembly. You'll power down the transmit chain in the proper sequence to ensure safety (don't radiate the maintenance crew), move the antenna to maintenance position for access, then restore service after the maintenance window.<br><br>This is your first time actually controlling the equipment. Charlie will provide all frequency values and configuration settings - you just need to execute the procedures in the correct order.<br><br>Key lesson: Sequence matters. RF safety protocols exist for a reason.`,
  equipment: ['9-meter C-band Antenna', 'RF Front End', 'Spectrum Analyzer', 'RX/TX Modems', 'ME-02: Unavailable'],
  timeLimitSeconds: 40 * 60, // 40 minutes: 35, and 5 for the HPA warm-up
  settings: {
    isSync: true,
    groundStations: [
      {
        ...vermontGroundStation,
        rfFrontEnds: [
          createRfFrontEnd(vermontGroundStation.rfFrontEnds[0], {
            hpa: { isHpaEnabled: true, isHpaSwitchEnabled: true },
            // Operating gain 60 dB; the LNB powers up at its 65 dB factory
            // default, so the restore has to set it again (Q6, r2-s02-F1)
            lnb: { gain: 60 as dB, powerOnGain: 65 as dB },
          }),
        ],
        spectrumAnalyzers: [
          {
            ...vermontGroundStation.spectrumAnalyzers[0],
            // Parked on the TP-1 carrier, not the beacon, so the beacon check
            // after the LNB restore needs a real retune (nats-s02-F11)
            centerFrequency: 1532e6 as Hertz,
            span: 50e6 as Hertz,
            rbw: null,
          },
        ],
      },
      { ...maineGroundStation, isOperational: false },
    ],
    missionBriefUrl: 'https://docs.signalrange.space/campaign-1/scenario-2?content-only=true&dark=true',
    isExtraSatellitesVisible: true,
    satellites: [tidemark1Satellite, ses10Satellite],
    // Brief: Tuesday, 0930 Local
    scenarioStartDate: '2026-02-03',
    scenarioStartWallTime: '09:30:00',
  },
  objectives: [
    // ============================================================
    // MISSION PREPARATION
    // ============================================================
    {
      id: 'review-mission-brief',
      // K0645: Knowledge of standard operating procedures (SOPs) - reviewing the mission brief
      // establishes the procedural framework and RF safety requirements for maintenance
      nice: ['K0645'],
      title: 'Review Mission Brief',
      description: "Open the mission brief and read the RF safety procedures, then confirm you're ready to proceed.",
      groundStation: 'VT-01',
      freezesScenarioTimer: true,
      prerequisiteObjectiveIds: [],
      conditions: [
        {
          type: 'mission-brief-opened',
          description: 'Mission Brief Document Opened',
          params: { boxId: 'mission-brief' },
          mustMaintain: false,
        },
        {
          type: 'status-check',
          description: 'Ready to Proceed',
          params: {
            question: 'Have you reviewed the mission brief and RF safety procedures?',
            options: ["Yes, I've read the mission brief and I'm ready to proceed."],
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
      id: 'safety-briefing',
      // K0645: Knowledge of standard operating procedures (SOPs) - acknowledging
      // RF safety procedures is a mandatory pre-task requirement
      // S0077: Skill in securing network communications - understanding RF safety
      // protocols protects personnel from radiation hazards
      nice: ['K0645', 'S0077'],
      title: 'Acknowledge RF Safety Briefing',
      description: 'Confirm you understand the RF safety procedures for maintenance operations.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['review-mission-brief'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'RF Safety Briefing Acknowledged',
          params: {
            question:
              "I need you to confirm you understand the RF safety briefing for today's maintenance work. Company policy requires verbal acknowledgment before we proceed. Lawyers and such...",
            options: ["I have received and understood the RF safety briefing for today's maintenance work."],
            correctIndex: 0,
            explanation:
              'Acknowledging the briefing makes sure everyone understands the hazards and the procedure before the work begins. Our HPA is a 1 kW amplifier, and at the standard 10 dB back-off it puts out about 100 W, which is enough to cause serious RF burns.',
            pointPenalty: 0,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },

    // ============================================================
    // STATION ACCESS - TRANSMIT CHAIN
    // ============================================================
    {
      id: 'select-vermont-station',
      // S0421: Skill in operating network equipment - accessing the ground station
      // control interface is the fundamental skill for all subsequent operations
      nice: ['S0421'],
      title: 'Access Vermont Ground Station',
      description: 'Select the Vermont Ground Station in the asset tree to access its equipment panels.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['safety-briefing'],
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
      id: 'navigate-tx-chain-shutdown',
      // S0421: Skill in operating network equipment - navigating to the transmit
      // chain panel to begin the power-down sequence
      nice: ['S0421'],
      title: 'Open TX Chain Tab',
      description: 'Click the TX Chain tab to access the transmit equipment controls.',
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
          description: 'TX Chain Tab Open',
          params: { tab: 'tx-chain' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },

    // ============================================================
    // POWER-DOWN SEQUENCE: HPA
    // ============================================================
    {
      id: 'verify-hpa-initial-state',
      // T0431: Check system hardware availability, functionality, integrity, and efficiency -
      // verifying current HPA state before making changes
      // K0740: Knowledge of system performance indicators - understanding HPA
      // operating state indicators (enabled, backoff level, output power)
      nice: ['T0431', 'K0740'],
      title: 'Verify Current HPA State',
      description: 'Confirm the HPA is currently transmitting before beginning shutdown.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-tx-chain-shutdown'],
      timeLimitSeconds: 3 * 60,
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
          description: 'Verify Current HPA State',
          params: {
            question: 'Before we shut down, confirm the current HPA state. What does the HPA panel show?',
            options: [
              'HPA is enabled and transmitting with 10 dB backoff',
              'HPA is powered on but output is disabled for standby',
              'HPA is powered off completely and cooling down',
              'HPA shows a fault condition with a red alarm active',
            ],
            correctIndex: 0,
            explanation:
              "The panel shows the HPA enabled and transmitting at 10 dB back-off, so there's live RF output. Standby, powered off and fault would each look different on the panel, and none of them matches. This output has to be shut down before the crew goes near the antenna.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'disable-hpa-output',
      // T1567: Configure system hardware, software, and peripheral equipment -
      // disabling HPA output is the first step in safe shutdown sequence
      // S0421: Skill in operating network equipment - executing the HPA disable control
      // K0770: Knowledge of system administration principles and practices -
      // understanding proper shutdown sequencing (high-power first)
      nice: ['T1567', 'S0421', 'K0770'],
      title: 'Disable HPA Output',
      description: 'Disable the High Power Amplifier output by toggling the HPA enable switch to OFF.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-hpa-initial-state'],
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
          type: 'hpa-disabled',
          description: 'HPA Output Disabled',
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-hpa-disabled-quiz',
      // K0741: Knowledge of system availability measures - understanding HPA
      // disabled state as a safety prerequisite for maintenance
      // S0077: Skill in securing network communications - confirming RF output
      // is stopped before proceeding with shutdown
      nice: ['K0741', 'S0077'],
      title: 'Confirm HPA Output Disabled',
      description: 'Check the HPA panel and confirm the output indicator shows disabled.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['disable-hpa-output'],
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
          description: 'Confirm HPA Disabled',
          params: {
            question: 'The HPA output is now disabled. What should you observe on the HPA panel?',
            options: [
              'HPA Enable indicator shows OFF - no RF output, but amplifier still energized',
              'HPA Power indicator shows OFF - amplifier de-energized, all indicators dark',
              'HPA Enable indicator shows ON - reduced RF output, amplifier still energized',
              'HPA Alarm indicator shows WARNING - output tripped, amplifier still energized',
            ],
            correctIndex: 0,
            explanation:
              "The Enable indicator shows OFF, so no RF is being transmitted, but the amplifier is still energized and its components are hot. That's why powering it off completely is the next step before anyone works near it. Power OFF would mean every indicator dark, and Enable ON would mean RF still going out.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'power-off-hpa',
      // T1567: Configure system hardware, software, and peripheral equipment -
      // completely powering off the HPA for maintenance safety
      // S0421: Skill in operating network equipment - executing the HPA power control
      nice: ['T1567', 'S0421'],
      title: 'Power Off HPA',
      description: 'Power off the High Power Amplifier completely. The amplifier needs to cool before anyone works near it.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-hpa-disabled-quiz'],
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
          type: 'equipment-not-powered',
          description: 'HPA Powered Off',
          params: { equipment: 'hpa' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // POWER-DOWN SEQUENCE: BUC
    // ============================================================
    {
      id: 'power-off-buc',
      // T1567: Configure system hardware, software, and peripheral equipment -
      // powering off BUC as part of safe shutdown sequence
      // S0421: Skill in operating network equipment - executing the BUC power control
      // K0770: Knowledge of system administration principles and practices -
      // understanding complete power-down for maintenance safety
      nice: ['T1567', 'S0421', 'K0770'],
      title: 'Power Off BUC',
      description: 'Power off the Block Upconverter completely. Even without the HPA, the BUC still puts out tens of milliwatts, so we want it fully off.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['power-off-hpa'],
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
          type: 'equipment-not-powered',
          description: 'BUC Powered Off',
          params: { equipment: 'buc' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-buc-powered-off-quiz',
      // K0741: Knowledge of system availability measures - understanding BUC power
      // state as confirmation of complete transmit chain shutdown
      nice: ['K0741'],
      title: 'Confirm BUC Powered Off',
      description: "Check the BUC panel and confirm it's completely powered down.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['power-off-buc'],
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
          description: 'Confirm BUC Powered Off',
          params: {
            question: 'The BUC is now powered off. What does the BUC status show?',
            options: [
              'BUC power indicator is OFF - completely de-energized',
              'BUC mute indicator is ON - silenced but still powered',
              'BUC power indicator is ON - outputting at low power',
              'BUC reference indicator is UNLOCKED - lost 10 MHz lock',
            ],
            correctIndex: 0,
            explanation:
              "The power indicator reads OFF, so the upconverter is completely de-energized and can't generate any RF. Muted, low-power and unlocked would all mean the BUC is still powered, and none of those is what we want.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'stop-modem-transmitting',
      // T1567: Configure system hardware, software, and peripheral equipment -
      // stopping modem transmission as part of shutdown sequence
      // S0421: Skill in operating network equipment - executing modem transmit control
      nice: ['T1567', 'S0421'],
      title: 'Stop Modem Transmission',
      description: 'Stop the transmitter modem from transmitting, but leave the modem powered on.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-buc-powered-off-quiz'],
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
          type: 'tx-modem-not-transmitting',
          description: 'Modem Transmission Stopped',
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // POWER-DOWN SEQUENCE: LNB
    // ============================================================
    {
      id: 'navigate-rx-analysis-shutdown',
      // S0421: Skill in operating network equipment - navigating to the receive
      // chain panel to power down the LNB
      nice: ['S0421'],
      title: 'Open RX Analysis Tab',
      description: 'Click the RX Analysis tab to access the LNB power controls.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['stop-modem-transmitting'],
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
      id: 'power-down-lnb',
      // T1567: Configure system hardware, software, and peripheral equipment -
      // powering down the LNB to complete RF chain shutdown
      // S0421: Skill in operating network equipment - executing the LNB power control
      nice: ['T1567', 'S0421'],
      title: 'Power Down LNB',
      description: "Power off the Low Noise Block to complete the RF chain shutdown. There's no point leaving it energized while the antenna isn't pointed at anything useful.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-rx-analysis-shutdown'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          description: 'RX Analysis Tab Open',
          params: { tab: 'rx-analysis' },
          mustMaintain: true,
        },
        {
          type: 'equipment-not-powered',
          description: 'LNB Powered Off',
          params: { equipment: 'lnb' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-rf-chain-shutdown-quiz',
      // K0741: Knowledge of system availability measures - understanding complete
      // RF chain shutdown status before antenna movement
      // K0770: Knowledge of system administration principles and practices -
      // confirming all RF equipment is de-energized
      nice: ['K0741', 'K0770'],
      title: 'Confirm RF Chain Shutdown',
      description:
        'Verify the complete RF chain is now powered down and safe for maintenance. Then see that HPA A is dark at the amplifiers in Rack 2, and put the amplifier in Local on the redundancy controller in Rack 1 so nobody can start it from a console.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['power-down-lnb'],
      timeLimitSeconds: 4 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Confirm RF Chain Status',
          params: {
            question: 'The RF chain should now be completely cold. Which equipment is still powered?',
            options: [
              'GPSDO and control systems only - all RF equipment is off',
              'GPSDO and LNB only - the receive side still passively powered',
              'GPSDO and BUC only - the upconverter still energized but muted',
              'GPSDO and HPA only - the amplifier still warming up on standby',
            ],
            correctIndex: 0,
            explanation:
              'The GPSDO and control systems stay powered for timing and monitoring, but all the RF equipment (LNB, BUC and HPA) is de-energized, so the antenna is safe for the crew to approach. Each of the other options leaves one RF unit energized, and none of them should be.',
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
        {
          type: 'unit-read',
          description: 'HPA A Seen Dark',
          next: 'Go to Rack 2 and look at HPA A.',
          params: { part: 'hpa.A' },
        },
        {
          type: 'hpa-control-set',
          description: 'HPA in Local at the Rack',
          hint: 'Amplifier control is on the redundancy controller in Rack 1.',
          params: { control: 'local' },
          mustMaintain: true,
        },
        {
          type: 'status-check',
          description: 'Why Local',
          params: {
            question: 'The HPA is already off. What does Local add?',
            options: [
              'Nobody can switch it on from a console while the crew is at the feed',
              'It removes the last charge from the amplifier so the feed is cold',
              'It moves the traffic to amplifier B until the crew is done',
              'It tells the antenna to stay at its maintenance position',
            ],
            correctIndex: 0,
            explanation: 'Off can be undone from any console. In Local the amplifier takes commands at the rack only, so nobody can start it while people are at the feed.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // ANTENNA POSITIONING
    // ============================================================
    {
      id: 'navigate-acu-control-maintenance',
      // S0421: Skill in operating network equipment - navigating to the antenna
      // control unit panel for maintenance positioning
      nice: ['S0421'],
      title: 'Open ACU Control Tab',
      description: 'Click the ACU Control tab to command the antenna to maintenance position.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-rf-chain-shutdown-quiz'],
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
      id: 'antenna-to-maintenance',
      // T1567: Configure system hardware, software, and peripheral equipment -
      // commanding antenna to maintenance position
      // S0421: Skill in operating network equipment - executing antenna position commands
      // K1032: Knowledge of satellite-based communication systems and software -
      // understanding antenna positioning for maintenance access
      nice: ['T1567', 'S0421', 'K1032'],
      title: 'Move Antenna to Maintenance Position',
      description: 'Click MAINT to stage the maintenance position (elevation 5°), then press APPLY on the Antenna Positioning card to start the move.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-acu-control-maintenance'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      timePenalty: {
        elapsedTimeThreshold: 12 * 60, // 12 minutes
        pointsDeducted: 30,
        message: "You kept the maintenance crew waiting. Don't let that happen again.",
      },
      conditions: [
        {
          type: 'tab-active',
          description: 'ACU Control Tab Open',
          params: { tab: 'acu-control' },
          mustMaintain: true,
        },
        {
          type: 'antenna-tracking-mode-set',
          description: 'Tracking Mode Set to Maintenance',
          params: { trackingMode: 'maintenance' },
          mustMaintain: true,
        },
        {
          type: 'antenna-position',
          description: 'Antenna at Maintenance Position',
          params: {
            elevation: 5 as Degrees,
            tolerance: 0.5,
          },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'verify-maintenance-position-quiz',
      // K1032: Knowledge of satellite-based communication systems and software -
      // understanding why maintenance position uses specific elevation
      // K0770: Knowledge of system administration principles and practices -
      // confirming safe antenna position before releasing to maintenance crew
      nice: ['K1032', 'K0770'],
      title: 'Confirm Maintenance Position',
      description: 'Verify the antenna has reached the correct maintenance position.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['antenna-to-maintenance'],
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
          description: 'Verify Maintenance Position',
          params: {
            question: 'The antenna is now at maintenance position. Why do we use 5° elevation instead of 0°?',
            options: [
              'Low enough for crew access, high enough to clear obstructions',
              'Low enough for crew access, but the mount cannot reach 0° elevation',
              'High enough to keep satellite lock, low enough for feed access',
              'Low enough for crew access, and the FCC requires 5° for maintenance',
            ],
            correctIndex: 0,
            explanation:
              "At 5° elevation the crew can reach the feed assembly while the dish still clears anything near the ground, which is why it's this facility's standard maintenance position. Satellite lock doesn't matter with the RF chain switched off, and the FCC's 5° figure is a minimum for transmitting, which nobody is doing during maintenance.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // MAINTENANCE WINDOW (SIMULATED)
    // ============================================================
    {
      id: 'maintenance-complete',
      // K0645: Knowledge of standard operating procedures (SOPs) - understanding
      // documentation requirements during maintenance windows
      nice: ['K0645'],
      title: 'Hold for the Maintenance Window',
      description:
        'The crew is on the feed until 09:50 on the station clock. Keep the antenna parked at the maintenance position until Mike calls the work complete: wait it out, or use the skip control in the command bar (Skip to 09:50).',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-maintenance-position-quiz'],
      // No countdown: the wait is the crew's, not the operator's (Q4, r2-s02-F3)
      // Phase 29 D15 (nats-r4-s02-F1/F2): the crew window ends on the station
      // clock at 09:50, so the skip reads "Skip to 09:50" (the r4 run parked at
      // about 09:35). The 5 min hold is only a floor for a player who parks
      // late: the crew always gets a few minutes on the feed.
      timeSkip: { label: 'crew maintenance window', availableAfterConditions: true },
      conditions: [
        {
          type: 'antenna-position',
          description: 'Antenna Held at Maintenance Position',
          params: {
            elevation: 5 as Degrees,
            tolerance: 0.5,
          },
          mustMaintain: true,
          maintainDuration: 5 * 60,
        },
        {
          type: 'scenario-time-reached',
          description: 'Crew Window Ends at 09:50',
          params: { scenarioTime: '09:50' },
          mustMaintain: false,
        },
        {
          type: 'status-check',
          description: 'Acknowledge Maintenance Complete',
          params: {
            question: 'The maintenance crew reports the work is complete and the waveguide flange gasket is replaced. What should you verify before you begin restoration?',
            options: [
              'Confirm all personnel are clear of the antenna and feed assembly',
              'Begin powering up the equipment right away to minimize the downtime',
              'Check that the new gasket part number matches the original work order',
              'Request a second maintenance crew to inspect the finished repair work',
            ],
            correctIndex: 0,
            explanation:
              'Restoring power puts RF back on the feed, so you confirm everyone is clear of the antenna and feed assembly first. Powering up right away to save time is how someone ends up in the RF zone, and the part number or a second crew can wait.',
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // SERVICE RESTORATION: ANTENNA
    // ============================================================
    {
      id: 'repoint-antenna',
      // T1567: Configure system hardware, software, and peripheral equipment -
      // commanding antenna back to operational pointing
      // S0421: Skill in operating network equipment - executing antenna position commands
      // K1032: Knowledge of satellite-based communication systems and software -
      // understanding program-track mode for GEO satellites
      nice: ['T1567', 'S0421', 'K1032'],
      title: 'Repoint Antenna at TIDEMARK-1',
      description: 'Click PROGRAM, select TIDEMARK-1 as the target satellite and press Move to Target. The antenna settles near Az 153.2°, El 35.2°.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['maintenance-complete'],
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
          type: 'antenna-tracking-mode-set',
          description: 'Tracking Mode Set to Program Track',
          params: { trackingMode: 'program-track' },
          mustMaintain: true,
        },
        {
          type: 'antenna-position',
          description: 'Antenna Pointed at TIDEMARK-1',
          params: {
            azimuth: 153.2 as Degrees,
            elevation: 35.2 as Degrees,
            tolerance: 0.1,
          },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // SERVICE RESTORATION: LNB
    // ============================================================
    {
      id: 'navigate-rx-analysis-restore',
      // S0421: Skill in operating network equipment - navigating to the receive
      // chain panel to restore LNB
      nice: ['S0421'],
      title: 'Open RX Analysis Tab',
      description: 'Click the RX Analysis tab to restore the receive chain.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['repoint-antenna'],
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
      id: 'power-up-lnb',
      // T1567: Configure system hardware, software, and peripheral equipment -
      // restoring LNB with proper configuration settings
      // S0421: Skill in operating network equipment - executing LNB power and config controls
      // K0792: Knowledge of network configurations - setting correct LO frequency and gain
      nice: ['T1567', 'S0421', 'K0792'],
      title: 'Restore LNB',
      description:
        'Power on the LNB, set the LO to 5,250 MHz and the gain to 60 dB, then press Apply Changes. The panel reads 65 dB after the power cycle, so step the gain down to 60. The LNB needs about 90 seconds to warm up and lock before it reads stable.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-rx-analysis-restore'],
      // 90 s warm-up after the power cycle, plus the configuration
      timeLimitSeconds: 4 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          description: 'RX Analysis Tab Open',
          params: { tab: 'rx-analysis' },
          mustMaintain: true,
        },
        {
          type: 'equipment-powered',
          description: 'LNB Powered On',
          params: { equipment: 'lnb' },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'lnb-lo-set',
          description: 'LNB LO Set to 5,250 MHz',
          params: {
            loFrequency: 5250 as MHz,
            loFrequencyTolerance: 0,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'lnb-gain-set',
          description: 'LNB Gain Set to 60 dB',
          params: {
            gain: 60,
            gainTolerance: 0,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'lnb-thermally-stable',
          description: 'LNB Thermally Stabilized',
          maintainUntilObjectiveComplete: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-lnb-restored-quiz',
      // K0740: Knowledge of system performance indicators - confirming LNB
      // performance metrics after restoration
      // K0773: Knowledge of telecommunications principles and practices -
      // understanding LO frequency and its role in downconversion
      nice: ['K0740', 'K0773'],
      title: 'Verify LNB Restoration',
      description: 'Confirm the LNB is operating correctly after power-up.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['power-up-lnb'],
      timeLimitSeconds: 2 * 60,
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
          description: 'Verify LNB Status',
          params: {
            question: "The LNB is now powered and configured. What key indicator confirms it's ready for operation?",
            options: [
              'Gain reads 65 dB, the factory default after power-up',
              'Noise temperature reads 0 K, so the LNB adds no noise at all',
              'LOCK shows LOCKED and noise temperature is back near 44 K',
              'The beacon appears on the analyzer, so the LNB panel can be ignored',
            ],
            correctIndex: 2,
            explanation:
              'LOCK confirms the LNB local oscillator is locked to the GPSDO 10 MHz reference, so the downconversion lands on frequency. Noise temperature back near its normal 44 K shows the LNB is amplifying cleanly. Both readouts are on the LNB card, and the gain should read 60 dB after your change, not the 65 dB factory default.',
            pointPenalty: 10,
            preserveOptionOrder: true,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // SERVICE RESTORATION: VERIFY BEACON
    // ============================================================
    {
      id: 'verify-beacon',
      // T0153: Monitor network capacity and performance - confirming beacon
      // reception as proof of successful antenna pointing and receive chain
      // K0773: Knowledge of telecommunications principles and practices -
      // understanding IF frequency after downconversion
      nice: ['T0153', 'K0773'],
      title: 'Verify Beacon Reception',
      description: 'Retune the spectrum analyzer to the beacon (Center 1,074.5 MHz, Span 0.002 MHz) and confirm the TIDEMARK-1 beacon is visible.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-lnb-restored-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          description: 'RX Analysis Tab Open',
          params: { tab: 'rx-analysis' },
          mustMaintain: true,
        },
        {
          type: 'signal-detected',
          description: 'Beacon Signal Detected',
          params: {
            signalId: 'TIDEMARK-1-Beacon',
            minPower: -100 as dBm,
            requiresObservation: true,
            observationTab: 'rx-analysis',
          },
          mustMaintain: true,
        },
        {
          type: 'speca-center-frequency',
          description: 'Spectrum Analyzer at Beacon IF Frequency',
          params: {
            centerFrequency: 1074.5e6 as Hertz,
            centerFrequencyTolerance: 0.5e6,
          },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-beacon-quiz',
      // K1032: Knowledge of satellite-based communication systems and software -
      // understanding what beacon reception confirms about the link
      // K0773: Knowledge of telecommunications principles and practices -
      // calculating IF frequency from RF and LO
      nice: ['K1032', 'K0773'],
      title: 'Confirm Beacon Analysis',
      description: "Work out which calculation links the beacon's RF frequency to the IF you see.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-beacon'],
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
          description: 'Understand Beacon Reception',
          params: {
            question: 'You see the TIDEMARK-1 beacon at 1,074.5 MHz IF. The RF beacon frequency is 4,175.5 MHz. Which calculation confirms the LNB is set correctly?',
            options: [
              'LO (5,250 MHz) - RF (4,175.5 MHz) = IF (1,074.5 MHz)',
              'RF (4,175.5 MHz) + LO (5,250 MHz) = IF (9,425.5 MHz)',
              'RF (4,175.5 MHz) - IF (1,074.5 MHz) = LO (3,101 MHz)',
              'LO (5,250 MHz) + IF (1,074.5 MHz) = RF (6,324.5 MHz)',
            ],
            correctIndex: 0,
            explanation:
              'The LNB downconverts by mixing the incoming RF signal with its local oscillator, and the result is the IF. Here LO (5,250 MHz) minus RF (4,175.5 MHz) equals 1,074.5 MHz, exactly where the beacon sits, so the LO is set correctly and the receive path is working. The other options use the wrong operation or solve for the wrong value.',
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // SERVICE RESTORATION: BUC
    // ============================================================
    {
      id: 'navigate-tx-chain-restore',
      // S0421: Skill in operating network equipment - navigating to the transmit
      // chain panel to restore transmission
      nice: ['S0421'],
      title: 'Open TX Chain Tab',
      description: 'Click the TX Chain tab to restore the transmit equipment.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-beacon-quiz'],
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
      id: 'start-modem-transmitting',
      // T1567: Configure system hardware, software, and peripheral equipment -
      // restarting modem transmission as first step in transmit restoration
      // S0421: Skill in operating network equipment - executing modem transmit control
      nice: ['T1567', 'S0421'],
      title: 'Start Modem Transmission',
      description: 'Enable transmission on the transmitter modem. We start the modem before bringing up the RF chain.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-tx-chain-restore'],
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
          type: 'tx-modem-transmitting',
          description: 'Modem Transmitting',
          maintainUntilObjectiveComplete: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'power-on-buc',
      // T1567: Configure system hardware, software, and peripheral equipment -
      // restoring BUC power as part of transmit chain restoration
      // S0421: Skill in operating network equipment - executing BUC power control
      // K0770: Knowledge of system administration principles and practices -
      // understanding proper startup sequencing (low-power before high-power)
      nice: ['T1567', 'S0421', 'K0770'],
      title: 'Power On BUC',
      description: 'Power on the Block Upconverter. We bring up low-power stages before high-power ones.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['start-modem-transmitting'],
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
          type: 'equipment-powered',
          description: 'BUC Powered On',
          params: { equipment: 'buc' },
          maintainUntilObjectiveComplete: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // SERVICE RESTORATION: HPA
    // ============================================================
    {
      id: 'power-on-hpa',
      // T1567: Configure system hardware, software, and peripheral equipment -
      // restoring HPA power before enabling output
      // S0421: Skill in operating network equipment - executing HPA power control
      nice: ['T1567', 'S0421'],
      title: 'Power On HPA',
      description: 'Give control back to the console: press Remote on the redundancy controller in Rack 1. Then power on the High Power Amplifier.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['power-on-buc'],
      timeLimitSeconds: 4 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'hpa-control-set',
          description: 'HPA Back in Remote',
          hint: 'Amplifier control is on the redundancy controller in Rack 1.',
          params: { control: 'remote' },
          mustMaintain: true,
        },
        {
          type: 'tab-active',
          description: 'TX Chain Tab Open',
          params: { tab: 'tx-chain' },
          mustMaintain: true,
        },
        {
          type: 'equipment-powered',
          description: 'HPA Powered On',
          params: { equipment: 'hpa' },
          maintainUntilObjectiveComplete: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'enable-hpa-output',
      // T1567: Configure system hardware, software, and peripheral equipment -
      // enabling HPA output to restore full transmission capability
      // S0421: Skill in operating network equipment - executing HPA enable control
      nice: ['T1567', 'S0421'],
      title: 'Enable HPA Output',
      description:
        'Enable the High Power Amplifier output to restore full service. It was off for the whole window, so it warms up first; enable it now and it goes on air by itself, or use Wait Until Ready on the TX Chain tab.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['power-on-hpa'],
      timeLimitSeconds: 7 * 60, // 2 min, and 5 for the warm-up
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          description: 'TX Chain Tab Open',
          params: { tab: 'tx-chain' },
          mustMaintain: true,
        },
        {
          type: 'hpa-enabled',
          description: 'HPA Output Enabled',
          maintainUntilObjectiveComplete: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // FINAL VERIFICATION
    // ============================================================
    {
      id: 'final-verification',
      // T0153: Monitor network capacity and performance - final verification
      // that all systems are restored and operating correctly
      // K0741: Knowledge of system availability measures - confirming full
      // service restoration
      nice: ['T0153', 'K0741'],
      title: 'Confirm Service Restored',
      description: 'Confirm the TIDEMARK-1 link is back in service, then recall the shutdown and restore order.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['enable-hpa-output'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Confirm Service Restoration',
          params: {
            question: "TIDEMARK-1 should now be back in full service. What's the correct sequence for future scheduled maintenance?",
            options: [
              'Shutdown: HPA → BUC → Modem TX → LNB → Antenna. Restore: Antenna → LNB → Modem TX → BUC → HPA',
              'Shutdown: Antenna → LNB → Modem TX → BUC → HPA. Restore: HPA → BUC → Modem TX → LNB → Antenna',
              'Shutdown: LNB → Modem TX → BUC → HPA → Antenna. Restore: Antenna → HPA → BUC → Modem TX → LNB',
              'Shutdown: HPA → BUC → Modem TX → LNB → Antenna. Restore: HPA → BUC → Modem TX → LNB → Antenna',
            ],
            correctIndex: 0,
            explanation:
              'You shut down in the order HPA, BUC, Modem TX, LNB, Antenna, and you restore in reverse: Antenna, LNB, Modem TX, BUC, HPA. The high-power equipment goes quiet first, so nobody is exposed to RF while you work down the chain. On the way back up, you verify the receive path and the beacon before any high power returns. Restoring in the shutdown order would energize the HPA before anything upstream was verified.',
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
  ] as Objective[],
  dialogClips: {
    intro: {
      text: `
      <p>
        The maintenance crew is on site and waiting to work on the antenna feed assembly. That's the part of the antenna the signal goes in and out through. Their window runs to 09:50 on the station clock, so we're taking TIDEMARK-1 offline now.
      </p>
      <p>
        We'll shut down in a fixed order: the HPA first, then the BUC, then stop the modem transmitting, then the LNB, and finally we park the antenna at the maintenance position. Don't skip a step and don't swap the order, because some of that equipment can hurt someone. Start by reading the Mission Brief.
      </p>
      `,
      character: Character.CHARLIE_BROOKS,
      emotion: Emotion.CONFIDENT,
      audioUrl: getAssetUrl('/assets/campaigns/nats/2/intro.mp3'),
    },
    objectives: {
      // ============================================================
      // MISSION PREPARATION
      // ============================================================
      'review-mission-brief': {
        text: `
        <p>
          Ok before we proceed, I need you to acknowledge the RF safety briefing. Someone skipped that step once. Maintenance tech caught about fifty watts to the face. He's fine now, but I'm not doing that paperwork again.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-review-mission-brief.mp3'),
      },
      'safety-briefing': {
        text: `
        <p>
          Good. Now we start the shutdown sequence.
        </p>
        <p>
          The HPA is pushing a hundred watts through that feed horn. We disable it first - that's the big one. Click on Vermont Ground Station in the asset tree, then go to the TX Chain tab.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-safety-briefing.mp3'),
      },

      // ============================================================
      // STATION ACCESS
      // ============================================================
      'select-vermont-station': {
        text: `
        <p>
          Good. You've got Vermont selected. Now click the TX Chain tab - that's where the HPA controls are.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-select-vermont-station.mp3'),
      },
      'navigate-tx-chain-shutdown': {
        text: `
        <p>
          This is the transmit chain. The HPA is at the top right and the BUC is at the top left. Before you touch anything, tell me what state the HPA is in right now.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-navigate-tx-chain-shutdown.mp3'),
      },

      // ============================================================
      // HPA SHUTDOWN
      // ============================================================
      'verify-hpa-initial-state': {
        text: `
        <p>
          Right. HPA is enabled and transmitting. That's a hundred watts of RF power going through the feed assembly where the maintenance crew needs to work.
        </p>
        <p>
          First step. Disable the HPA output. Find the HPA panel and toggle the enable switch to OFF. Don't power it off completely yet - just disable the output.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-verify-hpa-initial-state.mp3'),
      },
      'disable-hpa-output': {
        text: `
        <p>
          Good, you've toggled the output off. Now take a look at the panel indicators.
        </p>
        <p>
          What do you observe about the HPA's current state?
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-disable-hpa-output.mp3'),
      },
      'verify-hpa-disabled-quiz': {
        text: `
        <p>
          Right. The enable indicator is off but the power indicator is still on. Amplifier's still hot. If you touched the waveguide right now, you'd burn yourself.
        </p>
        <p>
          Power it off completely. Same panel, hit the power switch.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-verify-hpa-disabled-quiz.mp3'),
      },
      'power-off-hpa': {
        text: `
        <p>
          HPA's down. Now the BUC.
        </p>
        <p>
          Even without the HPA, the BUC still outputs tens of milliwatts. Not enough to hurt anyone, but enough to cause interference if we're moving the antenna around. Power it off completely. Same tab, find the BUC panel.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-power-off-hpa.mp3'),
      },

      // ============================================================
      // BUC SHUTDOWN
      // ============================================================
      'power-off-buc': {
        text: `
        <p>
          Good. BUC's powered down. Now verify it's actually off - what does the status show?
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-power-off-buc.mp3'),
      },
      'verify-buc-powered-off-quiz': {
        text: `
        <p>
          BUC's completely off. No power, no RF output possible.
        </p>
        <p>
          Now stop the modem from transmitting. Even though nothing's getting through the RF chain right now, we want to make sure the modem isn't trying to send data when we power back up.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-verify-buc-powered-off-quiz.mp3'),
      },
      'stop-modem-transmitting': {
        text: `
        <p>
          Modem's stopped transmitting. Good. Transmit chain is completely silent now.
        </p>
        <p>
          Power down the LNB next. We don't need it during maintenance, and there's no point leaving equipment energized when the antenna's not pointed at anything useful. Click the RX Analysis tab.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-stop-modem-transmitting.mp3'),
      },

      // ============================================================
      // LNB SHUTDOWN
      // ============================================================
      'navigate-rx-analysis-shutdown': {
        text: `
        <p>
          This is the receive chain. LNB is at the top. Power it off.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-navigate-rx-analysis-shutdown.mp3'),
      },
      'power-down-lnb': {
        text: `
        <p>
          LNB's off. RF chain is completely cold now.
        </p>
        <p>
          Before we move the antenna, confirm the RF chain status. What equipment is still powered?
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-power-down-lnb.mp3'),
      },
      'verify-rf-chain-shutdown-quiz': {
        text: `
        <p>
          Good. Control systems and GPSDO stay on - we need them for timing and to command the antenna. But all RF equipment is de-energized.
        </p>
        <p>
          Now park the antenna at maintenance. Click the ACU Control tab.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-verify-rf-chain-shutdown-quiz.mp3'),
      },

      // ============================================================
      // ANTENNA POSITIONING
      // ============================================================
      'navigate-acu-control-maintenance': {
        text: `
        <p>
          Click MAINT, then APPLY - MAINT only stages the move until you apply it. That'll command it to elevation of five degrees. Low enough for the crew to access the feed, high enough to clear any obstructions.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-navigate-acu-control-maintenance.mp3'),
      },
      'antenna-to-maintenance': {
        text: `
        <p>
          There - five degrees elevation, and it's holding. That's the maintenance position.
        </p>
        <p>
          Quick question before the crew climbs up - why 5 degrees instead of parking it at zero?
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-antenna-to-maintenance.mp3'),
      },
      'verify-maintenance-position-quiz': {
        text: `
        <p>
          Right, it's ground clearance. Other facilities pick different maintenance positions, depending on their terrain and equipment.
        </p>
        <p>
          The antenna is parked and the crew has the all-clear to start.
        </p>
        <p>
          Mike's crew is replacing a waveguide flange gasket, which is routine work. That's the seal where two sections of waveguide bolt together. He'll call it done at 09:50 on the station clock, and until then the antenna stays where it is.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-verify-maintenance-position-quiz.mp3'),
      },

      // ============================================================
      // MAINTENANCE WINDOW
      // ============================================================
      'maintenance-complete': {
        text: `
        <p>
          Maintenance is complete. Crew's clear of the antenna. Time to bring the link back up.
        </p>
        <p>
          We restore in reverse order - antenna first, then receive chain, then transmit chain. Set tracking mode back to PROGRAM, select TIDEMARK-1 as the target and press Move to Target. It'll settle near azimuth 153.2, elevation 35.2. That's where TIDEMARK-1 sits.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-maintenance-complete.mp3'),
      },

      // ============================================================
      // SERVICE RESTORATION: ANTENNA
      // ============================================================
      'repoint-antenna': {
        text: `
        <p>
          Antenna's back on target. Now we restore the receive path first, so click the RX Analysis tab. The LNB comes back at 65 dB gain after a power cycle, so you'll need to bring it down to 60.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-repoint-antenna.mp3'),
      },

      // ============================================================
      // SERVICE RESTORATION: LNB
      // ============================================================
      'navigate-rx-analysis-restore': {
        text: `
        <p>
          Find the LNB panel. Power it on and set the configuration - 5,250 MHz LO, 60 dB gain.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-navigate-rx-analysis-restore.mp3'),
      },
      'power-up-lnb': {
        text: `
        <p>
          LNB's back. The LOCK badge came up and the noise temperature settled - that's what we waited for before trusting the readings.
        </p>
        <p>
          So what told you it was ready?
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-power-up-lnb.mp3'),
      },
      'verify-lnb-restored-quiz': {
        text: `
        <p>
          LNB's stable. Now verify we're actually seeing the satellite.
        </p>
        <p>
          Check the spectrum analyzer. It's still parked where it was before the work, so retune it to the beacon with the center at 1,074.5 MHz and the span at 0.002 MHz. If you see a clean carrier there, the antenna is pointed correctly and the receive chain is working.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-verify-lnb-restored-quiz.mp3'),
      },

      // ============================================================
      // SERVICE RESTORATION: VERIFY BEACON
      // ============================================================
      'verify-beacon': {
        text: `
        <p>
          There's the beacon. Good acquisition.
        </p>
        <p>
          Quick question - you're seeing 1,074.5 MHz on the spectrum analyzer. The satellite transmits at 4,175.5 MHz. How does the math work?
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-verify-beacon.mp3'),
      },
      'verify-beacon-quiz': {
        text: `
        <p>
          Right. LO minus RF equals IF. Basic downconversion. You'll be doing that calculation a lot.
        </p>
        <p>
          Now we can restore transmit. Click the TX Chain tab. Start the modem transmitting first, then power on the BUC - we bring up low-power stages before high-power ones.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-verify-beacon-quiz.mp3'),
      },

      // ============================================================
      // SERVICE RESTORATION: MODEM AND BUC
      // ============================================================
      'navigate-tx-chain-restore': {
        text: `
        <p>
          Find the transmitter modem panel. Enable transmission first.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-navigate-tx-chain-restore.mp3'),
      },
      'start-modem-transmitting': {
        text: `
        <p>
          Modem's transmitting. Now power on the BUC. Same tab, BUC panel.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-start-modem-transmitting.mp3'),
      },
      'power-on-buc': {
        text: `
        <p>
          BUC's live. Now power on the HPA. Same tab, HPA panel.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-power-on-buc.mp3'),
      },

      // ============================================================
      // SERVICE RESTORATION: HPA
      // ============================================================
      'power-on-hpa': {
        text: `
        <p>
          HPA's powered. Last step - enable the output.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-power-on-hpa.mp3'),
      },
      'enable-hpa-output': {
        text: `
        <p>
          Link's restored. TIDEMARK-1 back in service.
        </p>
        <p>
          One more thing - tell me the correct sequence for next time. This is the kind of thing that gets asked in reviews.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-enable-hpa-output.mp3'),
      },

      // ============================================================
      // FINAL VERIFICATION
      // ============================================================
      'final-verification': {
        text: `
        <p>
          That's scheduled maintenance. You powered down in sequence, parked the antenna at the maintenance position, and restored everything in reverse order. Nobody got hurt, nothing got damaged, and we finished inside our authorized service interruption window, the time we're approved to have the link down.
        </p>
        <p>
          Tomorrow we'll look at what happens when things don't go according to plan, like bad weather or an unexpected fault.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/2/obj-final-verification.mp3'),
      },
    },
  },
};
