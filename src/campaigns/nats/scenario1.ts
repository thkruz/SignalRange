import { Character, Emotion } from '@app/modal/character-enum';
import type { Objective } from '@app/objectives/objective-types';
import type { ScenarioData } from '@app/ScenarioData';
import type { dBm } from '@app/types';
import { getAssetUrl } from '@app/utils/asset-url';
import { vermontGroundStation } from './ground-stations';
import { tidemark1Satellite } from './satellites';

/**
 * NATS Level 1: "First Day" - TIDEMARK-1 Health Check
 *
 * Phase: Introduction (Phase 1, Scenario 1 of 24)
 * Time Pressure: None (tutorial pacing)
 * Calculation Required: NO - observation and familiarization only
 * New UI Elements: All panels introduced - asset tree, tabs, equipment displays
 *
 * NICE Framework Alignment:
 * Tasks, each shown by a scored step:
 *   - T0153: Monitor network capacity and performance
 *   - T0431: Check system hardware availability, functionality, integrity, and efficiency
 *
 * Primary Codes:
 *   - K0740: Knowledge of system performance indicators
 *   - K0741: Knowledge of system availability measures
 *
 * Supporting Codes:
 *   - K0645: Knowledge of standard operating procedures (SOPs)
 *   - K0773: Knowledge of telecommunications principles and practices
 *   - K1032: Knowledge of satellite-based communication systems and software
 *   - S0421: Skill in operating network equipment
 *
 * Premise: First day at North Atlantic Teleport Services. Charlie Brooks, senior
 * operator transferring to Europe next month, walks you through a routine health
 * check on TIDEMARK-1. This is observation and familiarization - learn what each
 * panel shows, what the indicators mean, and what "normal" looks like.
 *
 * Key Learning Objectives:
 * 1. Navigate the ground station UI (asset tree, tabs)
 * 2. Identify key equipment panels (GPSDO, LNB, HPA, Spectrum Analyzer, Modems)
 * 3. Understand what "normal" readings look like for each system
 * 4. Learn the systematic health check workflow (timing → RX → TX → antenna → alarms)
 * 5. Build foundation for independent operations in later scenarios
 *
 * Character Notes:
 *   - Charlie Brooks: Senior operator, 6 years experience, transferring soon.
 *     Direct, efficient, no-nonsense. Won't repeat himself but the system will.
 *     Wants to get you up to speed quickly before he leaves.
 */

export const scenario1Data: ScenarioData = {
  id: 'nats-scenario1',
  url: 'nats/scenarios/nats-scenario1',
  imageUrl: 'nats/1/card.webp',
  number: 1,
  title: 'First Day',
  subtitle: 'TIDEMARK-1 Health Check',
  duration: '25-35 min',
  difficulty: 'beginner',
  missionType: 'Routine Operations',
  description: `Welcome to your first day at North Atlantic Teleport Services, a commercial satellite ground station facility in rural Vermont. Your company provides ground segment services for the TIDEMARK constellation - SeaLink Global Communications' fleet of GEO satellites providing maritime broadband across the Atlantic.<br><br>TIDEMARK-1 is already online at 53°W, serving customer traffic. Today, Charlie Brooks will walk you through a routine health check. You'll learn what each equipment panel shows, what the indicators mean, and what "normal" looks like.<br><br>No pressure today - just observation and familiarization. Click through each panel and verify the status indicators as Charlie explains them.`,
  equipment: ['9-meter C-band Antenna', 'RF Front End', 'Spectrum Analyzer', 'RX/TX Modems'],
  settings: {
    isSync: true,
    groundStations: [vermontGroundStation],
    missionBriefUrl: 'https://docs.signalrange.space/campaign-1/scenario-1?content-only=true&dark=true',
    isExtraSatellitesVisible: true,
    satellites: [tidemark1Satellite],
    // Brief: Monday, 0800 Local
    scenarioStartDate: '2026-02-02',
    scenarioStartWallTime: '08:00:00',
  },
  timeLimitSeconds: 35 * 60, // 35 minutes
  objectives: [
    // ============================================================
    // MISSION PREPARATION
    // ============================================================
    {
      id: 'review-mission-brief',
      // K0645: Knowledge of standard operating procedures (SOPs) - reviewing the mission brief
      // establishes the procedural framework for the health check workflow
      nice: ['K0645'],
      title: 'Review Mission Brief',
      description: "Open the mission brief and read it, then confirm you're ready to start.",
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
            question: 'Have you reviewed the mission brief and are you ready to begin?',
            options: ["Yes, I've read the mission brief and I'm ready to proceed."],
            reviewHint: 'Check the mission brief for your first task at Vermont.',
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

    // ============================================================
    // STATION ACCESS
    // ============================================================
    {
      id: 'select-vermont-station',
      // S0421: Skill in operating network equipment - accessing the ground station
      // control interface is the fundamental skill for all subsequent operations
      nice: ['S0421'],
      title: 'Access Vermont Ground Station',
      description: 'Select the Vermont Ground Station in the asset tree to access its equipment panels.',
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

    // ============================================================
    // TIMING REFERENCE
    // ============================================================
    {
      id: 'navigate-gps-timing',
      // S0421: Skill in operating network equipment - navigating to the GPS timing
      // subsystem panel within the ground station control interface
      nice: ['S0421'],
      title: 'Open GPS Timing Tab',
      description: 'Click the GPS Timing tab to view the timing reference equipment.',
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
          description: 'GPS Timing Tab Open',
          params: { tab: 'gps-timing' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'verify-gpsdo-status',
      // K0741: Knowledge of system availability measures - understanding what "Locked" status
      // indicates about the timing reference availability to downstream equipment
      nice: ['T0431', 'K0741'],
      title: 'GPSDO Status Check',
      description:
        "Check that the GPSDO is locked, which means it's providing a stable timing reference. Then note the time in the command bar, walk to Rack 1 and see whether GPSDO A shows the time you expect.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-gps-timing'],
      timeLimitSeconds: 5 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          description: 'GPS Timing Tab Open',
          params: { tab: 'gps-timing' },
          mustMaintain: true,
        },
        {
          type: 'status-check',
          description: 'Verify GPSDO Status',
          params: {
            question: 'What does the GPSDO "Lock" indicator show?',
            options: [
              'Locked (green) - stable frequency reference',
              'Unlocked (red) - no frequency reference',
              'Holdover (yellow) - using backup oscillator',
              'Off - GPSDO is powered down',
            ],
            reviewHint: 'Read the Lock light on the GPSDO and compare it with the status label.',
            correctIndex: 0,
            explanation:
              'The green "Locked" indicator means the GPSDO is receiving GPS timing signals and providing a stable 10 MHz reference to all equipment in the rack. Holdover would mean it had lost GPS and was running on its backup oscillator, so the reference would slowly drift.',
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
        {
          type: 'unit-read',
          description: 'GPSDO A Read at Rack 1',
          next: 'Go to Rack 1 and read GPSDO A.',
          params: { part: 'gpsdo.A' },
        },
        {
          type: 'status-check',
          description: 'Clock Compared',
          params: {
            question: 'What does the clock on the front of GPSDO A show?',
            options: [
              'The same time as the command bar, running in step with it',
              'The time of the last GPS lock, standing still',
              'The time since the unit was switched on',
              'The right time, but about a minute behind',
            ],
            reviewHint: 'Compare the time on GPSDO A with the clock in the command bar.',
            correctIndex: 0,
            explanation:
              'The unit and the console agree. The console only repeats what the equipment reports, so once in a while you check the equipment itself. A difference would mean one of the two is wrong.',
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // RECEIVE CHAIN
    // ============================================================
    {
      id: 'navigate-rx-analysis',
      // S0421: Skill in operating network equipment - navigating to the receive
      // chain analysis panel within the ground station control interface
      nice: ['S0421'],
      title: 'Open RX Analysis Tab',
      description: 'Click the RX Analysis tab to view the receive chain equipment.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-gpsdo-status'],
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
      id: 'verify-lnb',
      // K0740: Knowledge of system performance indicators - interpreting noise temperature
      // as a key metric for receive sensitivity and system health
      // K0773: Knowledge of telecommunications principles and practices - understanding
      // how LNB noise temperature affects overall receive chain performance
      nice: ['T0431', 'K0740', 'K0773'],
      title: 'Verify LNB Status',
      description: 'Check that the LNB is powered and thermally stable, and that its noise temperature is within spec.',
      groundStation: 'VT-01',
      intent: 'confirm',
      prerequisiteObjectiveIds: ['navigate-rx-analysis'],
      timeLimitSeconds: 5 * 60,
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
          description: 'LNB Powered',
          params: { equipment: 'lnb', requiresObservation: true, observationTab: 'rx-analysis' },
          mustMaintain: true,
          // A read of the running LNB: the player confirms it, never cycles it
          requiresChange: false,
        },
        {
          type: 'lnb-thermally-stable',
          description: 'LNB Thermally Stabilized',
          params: { requiresObservation: true, observationTab: 'rx-analysis' },
          mustMaintain: true,
        },
        {
          type: 'status-check',
          description: 'Verify LNB Noise Temperature',
          params: {
            question: 'What is the LNB noise temperature reading, and is it within spec?',
            options: [
              '44 K - within spec (good receive sensitivity)',
              '150K - above spec (degraded receive sensitivity)',
              '290K - far above spec (major receiver problem)',
              'No reading - the LNB is offline or unpowered',
            ],
            reviewHint: 'Compare the LNB noise temperature with the limit in your brief.',
            correctIndex: 0,
            explanation:
              'The LNB noise temperature of 44 K is excellent, because a lower noise temperature means better receive sensitivity. Anything under 100K is acceptable for C-band, so 150K would already be a degraded LNB, and 290K would be a major problem.',
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'verify-tap-points',
      // K0773: Knowledge of telecommunications principles and practices - understanding
      // signal routing and tap points in the receive chain for spectrum analysis
      // S0421: Skill in operating network equipment - recognizing the tap point
      // selector and its role in the monitoring workflow
      nice: ['K0773', 'S0421'],
      title: 'Tap Points Configuration',
      description: 'Read the Tap Points card to see where the spectrum analyzer takes its input.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-lnb'],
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
          description: 'Understand Tap Points',
          params: {
            question: 'What does the Tap Points card show, and what is its purpose?',
            options: [
              'RX IF selected - monitoring the receive chain after downconversion',
              'TX IF selected - monitoring the transmit chain before upconversion',
              'Both TX and RX IF active - monitoring both chains in dual mode',
              'No tap point selected - spectrum analyzer input is disconnected',
            ],
            reviewHint: 'Follow the signal path and look at the choices on the Tap Points card.',
            correctIndex: 0,
            explanation:
              'The Tap Points card selects where in the signal chain the spectrum analyzer takes its input. RX IF is the receive path after the LNB downconverts from RF to IF, which makes it the standard monitoring point for receive operations. TX IF would show the transmit side instead, before upconversion.',
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'identify-beacon',
      // K1032: Knowledge of satellite-based communication systems and software -
      // understanding that the beacon is a satellite telemetry signal used for link verification
      // K0773: Knowledge of telecommunications principles and practices -
      // interpreting spectrum analyzer display to identify signal characteristics
      nice: ['T0153', 'K1032', 'K0773'],
      title: 'Identify Beacon Signal',
      description: 'Find the TIDEMARK-1 beacon on the spectrum analyzer, which confirms the receive chain is working.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-tap-points'],
      timeLimitSeconds: 6 * 60,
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
          type: 'status-check',
          description: 'Identify Beacon Signal',
          params: {
            question: 'What do you see at the center of the spectrum analyzer display?',
            options: [
              'A clear spike - the TIDEMARK-1 beacon signal',
              'Only noise floor - no signal detected',
              'Multiple interference spikes - contaminated spectrum',
              'Flat line at 0 dBm - equipment malfunction',
            ],
            reviewHint: 'Compare the trace at the center of the display with the noise floor on either side.',
            correctIndex: 0,
            explanation:
              "The beacon appears as a narrow spike rising above the noise floor. It's a CW (continuous wave) signal at intermediate frequency, so seeing it confirms the satellite is in view and the receive chain is working. A display showing only noise would mean no signal is reaching the analyzer.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 20,
    },
    {
      id: 'verify-speca-settings',
      // K0773: Knowledge of telecommunications principles and practices - understanding
      // IF frequency configuration and reference levels for signal observation
      // K0740: Knowledge of system performance indicators - recognizing correct
      // spectrum analyzer settings as baseline for monitoring
      nice: ['K0773', 'K0740'],
      title: 'Spectrum Analyzer Settings',
      description: "Read the spectrum analyzer's center frequency and span, which are set up for watching the beacon.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['identify-beacon'],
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
          description: 'Verify Spectrum Analyzer Configuration',
          params: {
            // Asks for the brief's beacon settings, not the live screen: an
            // AUTO-TUNE or a retune before this quiz must not change the answer
            question: 'Your brief lists the analyzer beacon settings (also what the preset shows). What center frequency and span does it specify?',
            options: ['1074.5 MHz center, 0.002 MHz span', '1532 MHz center, 2 kHz span', '0.002 MHz center, 1074.5 MHz span', '1074.5 MHz center, 2 MHz span'],
            reviewHint: 'Compare Center and Span in the beacon preset with the units in your brief.',
            correctIndex: 0,
            explanation:
              "The beacon settings are 1074.5 MHz, which is the beacon's IF frequency for TIDEMARK-1 after LNB downconversion, with a 2 kHz (0.002 MHz) span. AUTO-TUNE on the beacon settles on the same 2 kHz. A span that narrow, with RBW on Auto, shows the CW beacon as a clean spike far above the noise floor. The other options use the wrong frequency, swap the two values, or open the span out to 2 MHz.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-receiver',
      // K0740: Knowledge of system performance indicators - understanding C/N
      // thresholds and what constitutes healthy link margin for QPSK
      nice: ['T0153', 'K0740'],
      title: 'Receiver Modem Check',
      description: 'Check that the receiver modem is locked and that its C/N shows a good link.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-speca-settings'],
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
          description: 'Verify Link Quality',
          params: {
            question: 'What does the receiver modem C/N indicate for a QPSK link?',
            options: [
              '≥ 8 dB - Strong link with good operating margin',
              '5-8 dB - Warning; locked, but the fade margin is thin',
              '4-5 dB - At the lock threshold (acquires from about 4.7 dB); errors likely',
              '< 4 dB - Below demodulation threshold; no reliable lock',
            ],
            reviewHint: 'Compare the measured C/N with the level the receiver needs to hold lock.',
            correctIndex: 0,
            explanation:
              "C/N at or above 8 dB is a healthy QPSK 3/4 link with adequate margin for reliable data reception. It's Normal in the brief table, and 5-8 dB is Warning. The lock itself is a separate threshold. The modem shows Required Es/N0 5.0 dB, and since Es/N0 is about 0.8 dB above Raw C/N, it acquires lock from about 4.7 dB C/N (5.0 plus a 0.5 dB acquisition margin, less the 0.8 dB offset). It then holds lock down to about 3.7 dB. A healthy reading confirms the whole receive chain from antenna to modem is working.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-constellation',
      // K0773: Knowledge of telecommunications principles and practices - interpreting
      // I&Q constellation diagrams to assess QPSK demodulation quality
      // K0740: Knowledge of system performance indicators - recognizing tight clusters
      // as visual confirmation of healthy signal-to-noise conditions
      nice: ['K0773', 'K0740', 'T0153'],
      title: 'I&Q Constellation Check',
      description: 'Look at the I&Q constellation diagram to judge the signal quality.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-receiver'],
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
          description: 'Interpret I&Q Constellation',
          params: {
            question: 'What does the I&Q constellation diagram show about the received signal?',
            options: [
              'Tight clusters at the symbol points - clean QPSK',
              'Scattered points in a circle - high noise, poor signal',
              'Points along a line - phase-only modulation issue',
              'An empty display - the modem has no signal lock',
            ],
            reviewHint: 'Look at how tightly the dots group around the expected symbol positions.',
            correctIndex: 0,
            explanation:
              'The tight clusters at the four QPSK symbol points show clean demodulation and a good signal-to-noise ratio. Scattered points would mean noise, interference or phase problems, and an empty display would mean the modem has no lock.',
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // RX PAYLOAD DATA
    // ============================================================
    {
      id: 'verify-rx-payload',
      // K0740: Knowledge of system performance indicators - understanding frame sync,
      // BER, and CRC as indicators of data integrity in the receive chain
      // K0773: Knowledge of telecommunications principles and practices -
      // understanding forward error correction and data validation
      nice: ['K0740', 'K0773', 'T0153'],
      title: 'RX Payload Data Check',
      description: 'Read the Payload Data Integrity card to check that the receive data path is healthy.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-constellation'],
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
          description: 'Verify RX Payload Status',
          params: {
            question: 'What does the Payload Data Integrity card show about the received data?',
            options: [
              'Frame sync locked, CRC valid, Reed-Solomon active - data path healthy',
              'Frame sync unlocked, CRC failing, Reed-Solomon idle - no data received',
              'Frame sync locked, CRC errors present, Reed-Solomon active - data corrupted',
              'Frame sync locked, CRC valid, Viterbi decoder disabled - no error correction',
            ],
            reviewHint: 'Check the error counters and frame status on the Payload Data Integrity card.',
            correctIndex: 0,
            explanation:
              'The Payload Data Integrity card confirms the data path is healthy. Frame sync is locked, so valid frames are arriving, the CRC checks pass, so nothing is corrupted, and the Reed-Solomon decoder is active and correcting any bit errors. Each wrong option has something failing or missing.',
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // TRANSMIT CHAIN
    // ============================================================
    {
      id: 'navigate-tx-chain',
      // S0421: Skill in operating network equipment - navigating to the transmit
      // chain panel within the ground station control interface
      nice: ['S0421'],
      title: 'Open TX Chain Tab',
      description: 'Click the TX Chain tab to view the transmit equipment.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-rx-payload'],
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
      id: 'verify-hpa-status',
      // K0740: Knowledge of system performance indicators - understanding backoff levels
      // as indicators of amplifier operating margin and stress
      nice: ['T0431', 'K0740'],
      title: 'HPA Status Check',
      description: "Check that the High Power Amplifier is transmitting normally, and read how much backoff it's running.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-tx-chain'],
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
          description: 'Verify HPA Status',
          params: {
            question: 'What is the current state of the HPA (High Power Amplifier)?',
            options: ['Transmitting with 10 dB backoff', 'Powered on but not enabled (safe standby)', 'Transmitting at full power', 'Powered off completely'],
            reviewHint: 'Look at the output power and the output switch on the HPA panel.',
            correctIndex: 0,
            explanation:
              "The HPA is powered on and transmitting with 10 dB backoff, which is 50 dBm (100 W), 10 dB under its 60 dBm (1 kW) compression point. That's a safe condition for routine operations, because it reduces stress on the amplifier and keeps intermodulation low while the signal still goes out.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // TX PAYLOAD DATA
    // ============================================================
    {
      id: 'verify-tx-payload',
      // K0740: Knowledge of system performance indicators - understanding data rate,
      // buffer status, and encryption indicators in the transmit chain
      // K0773: Knowledge of telecommunications principles and practices -
      // understanding data encoding and encryption for secure communications
      nice: ['K0740', 'K0773'],
      title: 'TX Payload Data Check',
      description: 'Read the TX Payload Data card to check that the transmit data path is ready.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-hpa-status'],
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
          description: 'Verify TX Payload Status',
          params: {
            question: 'What does the TX Payload Data card show about the transmit data path?',
            options: [
              'Source feed active, encryption enabled, buffer healthy - ready to transmit',
              'Source feed inactive, encryption enabled, buffer empty - no data to transmit',
              'Source feed active, encryption disabled, buffer healthy - transmitting in clear',
              'Source feed active, encryption enabled, buffer overflowing - data loss occurring',
            ],
            reviewHint: 'Compare the source status with the throughput on the TX Payload Data card.',
            correctIndex: 0,
            explanation:
              "The TX Payload Data card shows the transmit path is healthy. The source feed is active, so there's data to send, encryption is enabled with a valid key, and the buffer is within its normal range with no overflows or underruns. Each wrong option has one of those items failing.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // ANTENNA CONTROL
    // ============================================================
    {
      id: 'navigate-acu-control',
      // S0421: Skill in operating network equipment - navigating to the antenna
      // control unit panel within the ground station control interface
      nice: ['S0421'],
      title: 'Open ACU Control Tab',
      description: 'Click the ACU Control tab to view the antenna control unit.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-tx-payload'],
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
      id: 'verify-tracking-mode',
      // K1032: Knowledge of satellite-based communication systems and software -
      // understanding antenna tracking modes and their application to GEO satellites
      nice: ['K1032', 'T0431'],
      title: 'Antenna Tracking Status',
      description: 'Check which tracking mode the antenna is using to follow TIDEMARK-1.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-acu-control'],
      timeLimitSeconds: 3 * 60,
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
          description: 'Verify Antenna Tracking Mode',
          params: {
            question: 'What tracking mode is the antenna currently using?',
            options: [
              'Step-track - actively tracking the received beacon signal',
              'Program-track - following predicted orbital position',
              'Manual - holding operator-commanded azimuth and elevation',
              'Stow - antenna parked in its protected survival position',
            ],
            reviewHint: 'Check the tracking mode on ACU Control while the antenna follows the satellite.',
            correctIndex: 1,
            explanation:
              "Program-track mode follows the satellite's predicted orbital position, calculated from ephemeris data. It's used when the beacon isn't available, during initial acquisition, or when the satellite is GEO stationary and we don't want the ACU making constant adjustments. Step-track would be hunting around the beacon instead, which isn't what's happening here.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-polarization',
      // K1032: Knowledge of satellite-based communication systems and software -
      // understanding polarization alignment requirements for satellite links
      // K0773: Knowledge of telecommunications principles and practices -
      // understanding how polarization mismatch affects signal strength and cross-pol interference
      nice: ['K1032', 'K0773', 'T0431'],
      title: 'Polarization Check',
      description: 'Check the antenna polarization angle against what TIDEMARK-1 requires.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-tracking-mode'],
      timeLimitSeconds: 3 * 60,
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
          description: 'Verify Polarization Setting',
          params: {
            question: 'What is the current polarization angle shown on the ACU, and why is it set to that value?',
            options: [
              'About +18.8° - matched to TIDEMARK-1 as seen from VT-01',
              '0° - the default horizontal setting for any C-band link',
              '90° - vertical, because this is the downlink path',
              '45° - the midpoint setting for circular polarization',
            ],
            reviewHint: 'Compare the ACU polarization angle with the alignment specified for this link.',
            correctIndex: 0,
            explanation:
              "The feed is rotated to about +18.8° to match TIDEMARK-1's polarization as seen from VT-01. A GEO bird's linear polarization looks tilted from any site off its longitude, and TIDEMARK-1 at 53 W sits east of VT-01, so the skew is positive. Matching it maximizes signal strength and minimizes cross-pol interference, which is why the default 0° or 90° settings would be wrong here.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // FINAL VERIFICATION
    // ============================================================
    {
      id: 'navigate-dashboard',
      // S0421: Skill in operating network equipment - navigating to the alarm
      // dashboard within the ground station control interface
      nice: ['S0421'],
      title: 'Open Dashboard Tab',
      description: 'Click the Dashboard tab to view the alarm summary.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-polarization'],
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
          description: 'Dashboard Tab Open',
          params: { tab: 'dashboard' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'verify-alarm-status',
      // K0741: Knowledge of system availability measures - understanding alarm
      // dashboard as indicator of system operational status
      nice: ['T0153', 'K0741'],
      title: 'Dashboard Alarm Check',
      description: 'Confirm the dashboard shows no warning or critical alarms.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-dashboard'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          description: 'Dashboard Tab Open',
          params: { tab: 'dashboard' },
          mustMaintain: true,
        },
        {
          type: 'status-check',
          description: 'Verify Alarm Status',
          params: {
            question: 'What is the current alarm status shown on the dashboard?',
            options: [
              'No warnings or criticals - one info row, Signal(s) Detected',
              'Warning alarm - LNB Temperature High is showing in the alarm list',
              'Error alarm - GPSDO Holdover Mode is showing in the alarm list',
              'Critical alarm - Antenna Tracking Lost is showing in the alarm list',
            ],
            reviewHint: 'Read the alarm list on the dashboard and check the severity of each entry.',
            correctIndex: 0,
            explanation:
              "The dashboard shows no warning or critical alarms. The one informational row, Signal(s) Detected, only says the receiver sees our carrier, so it isn't a fault. That confirms all equipment is operating within normal parameters, and it's the final confirmation of a healthy ground station.",
            pointPenalty: 10,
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
      You must be the new hire. Good - I was starting to think HR forgot about me. I'm Charlie Brooks, senior operator. I've been here six years, but I'm transferring to one of the European stations next month. Family stuff.
    </p>
    <p>
      Point is, I've got three of you to get up to speed before I leave, and not a lot of time to do it. Let's not waste any.
    </p>
    <p>
      TIDEMARK-1 is already online at 53 West, serving customer traffic for SeaLink. Today's a health check - you watch, I explain. You'll learn what each panel shows, what the indicators mean, and what "normal" looks like. Tomorrow we'll see if any of it stuck.
    </p>
    <p>
      If you need to review something later, the buttons on the left are your friends - Mission Brief, Checklist, Dialog History. I'm not repeating myself, but the system will.
    </p>
    `,
      character: Character.CHARLIE_BROOKS,
      emotion: Emotion.CONFIDENT,
      audioUrl: getAssetUrl('/assets/campaigns/nats/1/intro-v2.mp3'),
    },
    objectives: {
      // ============================================================
      // MISSION PREPARATION
      // ============================================================
      'review-mission-brief': {
        text: `
      <p>
        Right. The first thing you check, always, is the GPSDO, the GPS-disciplined oscillator. It's the timing heart of this whole rack, because every piece of equipment keys off its 10 MHz reference. If the GPSDO is unhappy, nothing else matters.
      </p>
      <p>
        Start by clicking Vermont Ground Station in the asset tree on the left. That'll give you access to the equipment panels.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-open-mission-brief.mp3'),
      },

      // ============================================================
      // STATION ACCESS
      // ============================================================
      'select-vermont-station': {
        text: `
      <p>
        Good. You've got Vermont selected. See the tabs across the top? Dashboard, ACU Control, RX Analysis, TX Chain, GPS Timing. Each one shows different equipment.
      </p>
      <p>
        Click GPS Timing. That's where we check the GPSDO.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-select-vermont-station.mp3'),
      },

      // ============================================================
      // TIMING REFERENCE
      // ============================================================
      'navigate-gps-timing': {
        text: `
      <p>
        This is the GPS Timing panel. The GPSDO locks to GPS satellites and generates a 10 MHz reference signal. Everything in the rack - LNB, BUC, modems - uses this reference to stay on frequency.
      </p>
      <p>
        The Constellation field reads GPS here, but modern timing units can use multiple Global Navigation Satellite Systems - GPS, GLONASS, Galileo, BeiDou - to improve accuracy and reliability.
      </p>
      <p>
        Look at the lock indicator. Tell me what it shows - locked, holdover, unlocked, or off.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-navigate-gps-timing.mp3'),
      },
      'verify-gpsdo-status': {
        text: `
      <p>
        Locked. Good start. That green light means we have a stable frequency reference - everything downstream can trust the timing. If you ever see it drop to holdover, you've got hours before drift becomes a problem, but find out why right away. Unlocked means stop what you're doing and fix it.
      </p>
      <p>
        Now let's check the receive chain. Click the RX Analysis tab.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-phase-1-gpsdo.mp3'),
      },

      // ============================================================
      // RECEIVE CHAIN
      // ============================================================
      'navigate-rx-analysis': {
        text: `
      <p>
        RX Analysis is your receive chain. The spectrum analyzer's at the top, the LNB's below it, and the receiver modem's at the bottom. Signal flows from antenna to data.
      </p>
      <p>
        The LNB, the low noise block downconverter, sits at the antenna feed and converts C-band RF down to IF so the signal can travel through coax. First, verify it's powered and thermally stable.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-navigate-rx-analysis.mp3'),
      },
      'verify-lnb': {
        text: `
      <p>
        LNB is powered and temperature is stable. That's what you want to see. Cold LNBs drift. Hot LNBs fail. Stable is the goal.
      </p>
      <p>
        44K noise temperature - that's solid. The lower that number, the less noise the LNB adds to your signal. Under 100K is acceptable for C-band. You start seeing that number climb, it's an early warning. Equipment doesn't fail all at once - it degrades. Your job is to catch it before the customer does.
      </p>
      <p>
        Now before we check the spectrum analyzer, take a look at the Tap Points card. That controls where the analyzer takes its signal from.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-phase-2-lnb.mp3'),
      },
      'verify-tap-points': {
        text: `
      <p>
        Good. The Tap Points card tells you where in the signal chain the spectrum analyzer takes its input. RX IF means you're looking at the receive path after the LNB downconverts from RF - that's what you want for monitoring the downlink. TX IF would show you the transmit side before it goes to the BUC.
      </p>
      <p>
        For a health check, RX IF is the standard choice. Now let's move to the spectrum analyzer.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-verify-tap-points.mp3'),
      },
      'verify-speca-settings': {
        text: `
      <p>
        The center is 1074.5 MHz and the span is 2 kHz, which is the setup for watching the beacon. Get either one wrong and you'll be staring at the wrong frequency, or your signal will be buried in the noise floor. I've seen new operators spend an hour troubleshooting a "missing" signal that was just off-screen. Don't be that person.
      </p>
      <p>
        Next is the receiver modem, where RF becomes data. The number you care about is C/N, the carrier-to-noise ratio.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-phase-7-speca-settings.mp3'),
      },
      'verify-receiver': {
        text: `
      <p>
        Good margin. That headroom is what keeps you online when a storm rolls through or the satellite has a bad day, C/N is your main health metric, so know it, watch it and respect it.
      </p>
      <p>
        The last thing on the receive side is the constellation diagram, which is a picture of the demodulated symbols.
      </p>
      <p>
        QPSK gives you four clusters, one per symbol. Tight clusters mean clean demodulation and scattered ones mean noise. Rotating clusters mean phase problems, and an empty display means no lock.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-phase-8-receiver.mp3'),
      },
      'verify-constellation': {
        text: `
      <p>
        Tight clusters. That's the picture of a healthy link. After a while you'll glance at that diagram and know instantly if something's off.
      </p>
      <p>
        There's one more thing on the receive side. Scroll down to the Payload Data Integrity card, which shows you the data path after demodulation, including frame sync, error correction and decryption status.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-phase-9-constellation.mp3'),
      },

      // ============================================================
      // RX PAYLOAD DATA
      // ============================================================
      'verify-rx-payload': {
        text: `
      <p>
        Good. Frame sync locked, CRC passing, Reed-Solomon doing its job. That's what a clean data path looks like. The Viterbi decoder and encryption are pre-configured for TIDEMARK-1's downlink - you just need to verify they're working.
      </p>
      <p>
        Receive chain is done. Now let's check the transmit side. Click the TX Chain tab.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-verify-rx-payload.mp3'),
      },

      // ============================================================
      // TRANSMIT CHAIN
      // ============================================================
      'navigate-tx-chain': {
        text: `
      <p>
        TX Chain is your transmit path. The BUC is at the top left, the HPA at the top right, the transmitter modem at the bottom left, and the payload data at the bottom right. Signal flows from data to antenna.
      </p>
      <p>
        The HPA, the high power amplifier, is the muscle. It takes your milliwatt signal and turns it into real power, and it's also the equipment most likely to ruin your day if you're not paying attention.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-navigate-tx-chain.mp3'),
      },
      'verify-hpa-status': {
        text: `
      <p>
        Transmitting with 10 dB backoff - that's normal ops. We run with headroom so we're not stressing the amplifier. The day you see that backoff at zero, you better have a good reason.
      </p>
      <p>
        One thing - never assume the HPA is muted. I've seen guys reach into the waveguide thinking RF was off. It wasn't. Always verify.
      </p>
      <p>
        Check the TX Payload Data card next - that's the data side of transmission. Source status, encryption, buffer health.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-phase-3-hpa.mp3'),
      },

      // ============================================================
      // TX PAYLOAD DATA
      // ============================================================
      'verify-tx-payload': {
        text: `
      <p>
        Source active, encryption enabled, buffer healthy. That's what you want. Encryption is mandatory for TIDEMARK-1 traffic - SeaLink's customers pay for secure maritime comms.
      </p>
      <p>
        Transmit chain is good. Now let's check the antenna. Click ACU Control.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-verify-tx-payload.mp3'),
      },

      // ============================================================
      // ANTENNA CONTROL
      // ============================================================
      'navigate-acu-control': {
        text: `
      <p>
        ACU Control is the antenna control unit, and its job is keeping the dish pointed at TIDEMARK-1.
      </p>
      <p>
        There are different tracking modes. Program-track follows predictions from the satellite's ephemeris, which is its orbit data. Step-track follows the beacon, manual is operator-controlled, and stow parks the antenna safe. What mode are we in?
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-navigate-acu-control.mp3'),
      },
      'verify-tracking-mode': {
        text: `
      <p>
        Program-track, the right answer for a GEO bird. TIDEMARK-1 sits in essentially the same spot, so we follow the math instead of constantly hunting. She drifts a little inside her station-keeping box, but nothing the ephemeris can't handle.
      </p>
      <p>
        Next is polarization, which is how the wave is oriented. It has to match what the satellite expects, or you lose signal. It could be horizontal at 0 degrees, vertical at 90, or something in between.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-phase-4-antenna.mp3'),
      },
      'verify-polarization': {
        text: `
      <p>
        About 18.8 degrees - matched to TIDEMARK-1 as we see it from here. That's a detail people overlook. Wrong polarization costs you dBs, and dBs are money. Or in bad weather, dBs are the difference between link and no link.
      </p>
      <p>
        One more check, then we're done. The alarm dashboard aggregates everything into one view. Click the Dashboard tab.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-phase-5-polarization.mp3'),
      },

      // ============================================================
      // FINAL VERIFICATION
      // ============================================================
      'navigate-dashboard': {
        text: `
      <p>
        The dashboard is your early warning system, and it shows the status of all equipment at a glance. Green is good, yellow needs attention, and red means stop and investigate.
      </p>
      <p>
        It could be clean, it could show warnings, or it could show critical faults. What's it showing?
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-navigate-dashboard.mp3'),
      },
      'verify-alarm-status': {
        text: `
      <p>
        No warnings, no criticals, just the one info row saying we see our signal. That's what right looks like. Remember it.
      </p>
      <p>
        Alright - GPSDO, LNB, beacon, spectrum analyzer, receiver, HPA, tracking mode, polarization, alarms. That's your health check. Do it at the start of every shift, do it after any anomaly, do it whenever something feels off.
      </p>
      <p>
        You did fine. Tomorrow we'll actually touch some controls - power sequencing, safe states, that kind of thing. I need to know you won't break anything before I leave you alone with the equipment.
      </p>
      <p>
        Go get some coffee or something. I've got logs to finish.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-phase-10-alarms.mp3'),
      },
    },
    objectivesOnStart: {
      // Phase 28 (nats-r3-s01-F1): the beacon guidance plays when the step
      // opens, not after its quiz is answered
      'identify-beacon': {
        text: `
      <p>
        You're looking for the beacon, TIDEMARK-1's CW carrier, a steady unmodulated tone. The analyzer is already set up to show it, and it should be a clean spike above the noise floor. If you don't see it, check the center frequency: the beacon IF is 1074.5 MHz after the LNB downconverts from RF.
      </p>
      <p>
        That carrier is your canary. If you can see it, the receive path is working, and if it disappears or goes ragged, something changed. It could be weather, the equipment or the satellite.
      </p>
      <p>
        Once you've confirmed it, check the analyzer settings. Center frequency and span determine what you're actually looking at.
      </p>
      `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/1/v2/obj-phase-6-spectrum.mp3'),
      },
    },
  },
};
