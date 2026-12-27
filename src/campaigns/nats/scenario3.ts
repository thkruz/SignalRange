import { createRfFrontEnd } from '@app/campaigns/rf-front-end-factory';
import type { AntennaState } from '@app/equipment/antenna';
import { ANTENNA_CONFIG_KEYS } from '@app/equipment/antenna/antenna-config-keys';
import { Receiver } from '@app/equipment/receiver/receiver';
import { Character, Emotion } from '@app/modal/character-enum';
import type { Objective } from '@app/objectives/objective-types';
import type { ScenarioData } from '@app/ScenarioData';
import { SignalOrigin } from '@app/signal-origin';
import type { dB, dBi, dBm, FECType, Hertz, IfFrequency, MHz, ModulationType, RfFrequency } from '@app/types';
import { getAssetUrl } from '@app/utils/asset-url';
import type { Degrees } from 'ootk';
import { vermontGroundStation } from './ground-stations';
import { spindrift10Satellite, tidemark1Satellite } from './satellites';

/**
 * NATS Level 3: "Weather Emergency Handover"
 *
 * Phase: Introduction (Phase 1, Scenario 3 of 24)
 * Time Pressure: Moderate (snow already falling, 15 minutes before link unusable)
 * Calculation Required: NO - all values provided by Charlie
 * New UI Elements: Ground station switcher, multi-site monitoring, AGC observation
 *
 * NICE Framework Alignment:
 * Tasks, each shown by a scored step:
 *   - T0153: Monitor network capacity and performance
 *   - T0431: Check system hardware availability, functionality, integrity, and efficiency
 *   - T1144: Implement network backup and recovery procedures
 *   - T1567: Configure system hardware, software, and peripheral equipment
 *
 * Primary Codes:
 *   - K0689: Knowledge of network infrastructure principles and practices
 *   - S0421: Skill in operating network equipment
 *
 * Supporting Codes:
 *   - K0645: Knowledge of standard operating procedures (SOPs)
 *   - K0740: Knowledge of system performance indicators
 *   - K0741: Knowledge of system availability measures
 *   - K0770: Knowledge of system administration concepts (handover procedures)
 *   - K0773: Knowledge of telecommunications principles and practices
 *   - K0792: Knowledge of network configurations
 *   - K1032: Knowledge of satellite-based communication systems and software
 *
 * Premise: Heavy snow is already falling on Vermont. The link margin is degrading
 * and will drop below operational threshold within 15 minutes. You need to bring
 * the Maine backup station online, configure it to match Vermont's parameters,
 * verify signal acquisition, and execute a clean traffic handover before the
 * Vermont link becomes unusable.
 *
 * Key Learning Objectives:
 * 1. Understand weather protection (feed heater) and why it matters
 * 2. Navigate between multiple ground stations in the asset tree
 * 3. Understand AGC and how it compensates for signal degradation
 * 4. Configure a backup site to match primary site parameters
 * 5. Verify beacon acquisition on spectrum analyzer before trusting modem lock
 * 6. Execute traffic handover with service continuity
 * 7. Protect equipment during severe weather (antenna stow)
 *
 * Character Notes:
 *   - Charlie Brooks: Urgent but controlled. Weather handovers are routine but
 *     time-critical. He's done dozens of these but needs you to execute correctly.
 *   - Catherine Vega: Maine station operator, arriving mid-scenario. Professional,
 *     helpful, will take over once handover is complete.
 */

export const scenario3Data: ScenarioData = {
  id: 'nats-scenario3',
  prerequisiteScenarioIds: ['nats-scenario2'],
  url: 'nats/scenarios/nats-scenario3',
  imageUrl: 'nats/3/card.webp',
  number: 3,
  title: 'Weather Emergency Handover',
  subtitle: 'Multi-Site Operations',
  duration: '30-40 min',
  difficulty: 'beginner',
  missionType: 'Emergency Operations',
  description: `Heavy snow is already falling on Vermont, and the link margin to TIDEMARK-1 is shrinking fast. You've got about 15 minutes before the signal drops below the level the modem can hold.<br><br>Your job is to bring the Maine backup station online, set it up to match Vermont's parameters exactly, confirm it's receiving the satellite, and hand the traffic over before Vermont goes dark. Catherine is on her way to the Maine station and will take over once the handover is complete.<br><br>This is your first time managing two ground stations at once. Weather handovers happen several times each winter in the Northeast, so the procedure is routine, but the clock matters. Work steadily, and don't dawdle.`,
  equipment: ['9-meter C-band Antenna', 'RF Front End', 'Spectrum Analyzer', 'RX/TX Modems', 'ME-02: Available'],
  timeLimitSeconds: 30 * 60, // 30 minutes
  settings: {
    isSync: true,
    groundStations: [
      {
        ...vermontGroundStation,
      },
      {
        id: 'ME-02',
        name: 'Maine Backup Station',
        location: {
          latitude: 45.2538,
          longitude: -69.7657,
          elevation: 180,
        },
        antennas: [ANTENNA_CONFIG_KEYS.C_BAND_9M_VORTEK],
        antennasState: [
          {
            // Stowed at zenith where it last pointed (TIDEMARK-1's azimuth
            // from Maine), needs to be configured
            isPowered: true,
            azimuth: 157.0 as Degrees,
            elevation: 90 as Degrees,
            // polarization: derived from geometry (Phase 29 D8, geoPolarizationSkewDeg)
            isTracking: false,
            // Authored stowed like S12 (phase 33 D14), so the board reads
            // STOWED rather than Manual Tracking Enabled
            trackingMode: 'stow',
            isBeaconLocked: false,
            targetSatelliteId: null,
            slewing: false,
            isLocked: false,
          } as Partial<AntennaState>,
        ],
        rfFrontEnds: [
          createRfFrontEnd(vermontGroundStation.rfFrontEnds[0], {
            gpsdo: {
              gnssSignalPresent: true,
              isGnssSwitchUp: true,
              isLocked: true,
            },
            lnb: { isPowered: false, noiseTemperature: 300, temperature: 25 },
            buc: { isMuted: true },
            hpa: { isHpaEnabled: false },
          }),
        ],
        spectrumAnalyzers: [
          {
            referenceLevel: 0,
            centerFrequency: 1e9 as Hertz,
            span: 100e6 as Hertz,
            rbw: null,
            minAmplitude: -170,
            maxAmplitude: 0,
            scaleDbPerDiv: 17 as dB,
            screenMode: 'both',
            inputUnit: 'MHz',
            inputValue: '',
            traces: [
              { isVisible: true, isUpdating: true, mode: 'clearwrite' },
              { isVisible: false, isUpdating: false, mode: 'clearwrite' },
              { isVisible: false, isUpdating: false, mode: 'clearwrite' },
            ],
            selectedTrace: 1,
          },
        ],
        // ME-02's modems sit parked from their last use (r2-s03-F3): the
        // player sets them to match Vermont, so nothing ticks pre-staged
        transmitters: [
          {
            activeModem: 1,
            modems: [
              {
                isPowered: false,
                antenna_id: 1,
                modem_number: 1,
                isFaulted: false,
                isTransmitting: false,
                isTransmittingSwitchUp: false,
                isFaultSwitchUp: false,
                id: 1,
                isLoopback: false,
                ifSignal: {
                  signalId: 'TIDEMARK-1-Teleport',
                  serverId: 1,
                  noradId: 61525,
                  polarization: 'V',
                  feed: '',
                  isDegraded: false,
                  origin: SignalOrigin.TRANSMITTER,
                  noiseFloor: null,
                  gainInPath: 0 as dBi,
                  // Parked: the player sets 1,057 MHz (TM-1 TP-1: 7000 - 1057 = 5943 MHz), -7 dBm, 36 MHz, QPSK 3/4
                  frequency: 983e6 as IfFrequency,
                  power: -20 as dBm,
                  bandwidth: 9e6 as Hertz,
                  modulation: 'BPSK' as ModulationType,
                  fec: '1/2' as FECType,
                },
              },
            ],
          },
        ],
        receivers: [
          {
            ...Receiver.getDefaultState(),
            modems: Receiver.getDefaultState().modems.map((modem) => (modem.modemNumber === 1 ? { ...modem, modulation: 'BPSK' as ModulationType } : modem)),
          },
        ],
      },
    ],
    satellites: [tidemark1Satellite, spindrift10Satellite],
    weatherEvents: [
      {
        id: 'vermont-blizzard',
        groundStationId: 'VT-01',
        type: 'snow',
        severity: 'severe',
        startTime: 5, // 5 seconds into scenario - urgency!
        duration: 7200, // 2 hours
        linkMarginDegradation: 8, // dB - exceeds acceptable threshold
        // Q5: wet snow at 2+ in/h in 25-40 mph wind outpaces the feed heater
        // (sized for about 1 in/h; the wind strips its heat). With the heater
        // on, ice still builds toward 10 - 0.5 x 12 = 4.0 dB (12.7 dB
        // clear-sky C/N; Phase 29 D9: acquires about 4.7, holds to about
        // 3.7). C/N under the 4.7 dB reacquire point about 15 min in, lock
        // lost near 3.5 dB of ice about 22 min in (phase 33 D13: after a
        // steady handover, nats-s3-heater-lock.test.ts). The heater buys
        // time; the handover is still needed.
        heaterMeltDbPerMin: 0.5,
      },
    ],
    trafficOwnership: [
      {
        satelliteNoradId: 61525, // TIDEMARK-1
        initialOwnerId: 'VT-01', // Vermont initially owns traffic
      },
    ],
    missionBriefUrl: 'https://docs.signalrange.space/campaign-1/scenario-3?content-only=true&dark=true',
    isExtraSatellitesVisible: true,
    // Brief: Tuesday, 1045 Local (same day as the scheduled maintenance)
    scenarioStartDate: '2026-02-03',
    scenarioStartWallTime: '10:45:00',
  },
  objectives: [
    // ============================================================
    // MISSION PREPARATION
    // ============================================================
    {
      id: 'review-mission-brief',
      // K0645: Knowledge of standard operating procedures (SOPs) - reviewing the mission brief
      // establishes the procedural framework for weather emergency handover
      nice: ['K0645'],
      title: 'Review Mission Brief',
      description: "Open the mission brief, read the weather handover procedure, then confirm you're ready to start.",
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
            question: 'Have you reviewed the mission brief and weather handover procedures?',
            options: ["Yes, I've read the brief. Starting the handover."],
            reviewHint: 'Check the mission brief for the weather forecast and the handover procedure.',
            correctIndex: 0,
            explanation: 'The mission timer is running now. Snow is already falling, so work quickly but carefully.',
            pointPenalty: 0,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },

    // ============================================================
    // WEATHER PROTECTION - VT-01
    // ============================================================
    {
      id: 'select-vermont-station',
      // S0421: Skill in operating network equipment - accessing the ground station
      // control interface to enable weather protection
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
    {
      id: 'navigate-acu-vt01-heater',
      // S0421: Skill in operating network equipment - navigating to the antenna
      // control panel to enable weather protection
      nice: ['S0421'],
      title: 'Open ACU Control Tab',
      description: 'Click the ACU Control tab to access the feed heater controls.',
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
      id: 'enable-vt01-heater',
      // S0421: Skill in operating network equipment - enabling feed heater
      // K0741: Knowledge of system availability measures - understanding weather
      // protection as critical to maintaining system availability
      nice: ['S0421', 'K0741'],
      title: 'Enable Feed Heater',
      description:
        "Turn on the feed heater at VT-01. At this storm's peak the snow loads the feed faster than the heater can melt it, so the heater slows the ice and protects the feed, but it doesn't save the link.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-acu-vt01-heater'],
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
          type: 'feed-heater-enabled',
          description: 'VT-01 Feed Heater Enabled',
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'understand-prioritization',
      // K0721: Knowledge of operational priorities - understanding the priority
      // framework for handling multiple operational concerns
      // S0593: Skill in prioritizing operational tasks
      nice: ['K0721', 'S0593'],
      title: 'Understand Operational Priorities',
      description: 'Pick the right priority order for handling several concerns at once.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['enable-vt01-heater'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Priority Framework',
          params: {
            question: "When several issues need attention at once, what's the correct priority order?",
            options: [
              'Safety → Customer Impact → Equipment Protection → Efficiency',
              'Customer Impact → Safety → Efficiency → Equipment Protection',
              'Efficiency → Customer Impact → Safety → Equipment Protection',
              'Equipment Protection → Safety → Customer Impact → Efficiency',
            ],
            reviewHint: 'Compare the risks to people, service and equipment in the operating priorities.',
            correctIndex: 0,
            explanation:
              "Safety comes first, because protecting people from RF hazards and other dangers outranks everything else. Customer impact is next, because keeping service up is the job. Then comes equipment protection, to prevent damage, and last is efficiency, which means doing things the optimal way. The order tells you what to handle first when concerns compete. It doesn't mean the lower priorities get ignored.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-heater-quiz',
      // K0741: Knowledge of system availability measures - understanding why
      // feed heaters are critical during precipitation events
      // K0773: Knowledge of telecommunications principles and practices -
      // understanding how ice affects RF performance
      nice: ['K0741', 'K0773'],
      title: 'Understand Feed Heater Consequences',
      description: 'Work out what would happen if you turned the feed heater off during this storm.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['understand-prioritization'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand Feed Heater Consequences',
          params: {
            question: 'What would happen if you turned the feed heater off during this snow?',
            options: [
              'Ice would build up on the feed horn and waveguide, weakening the signal',
              'The LNB would cool below its spec and its noise temperature would climb',
              'The drive motors would freeze solid and the antenna would stop tracking',
              'Snow would pile up on the dish reflector and block the whole signal path',
            ],
            reviewHint: 'Check what the feed heater protects and how snow affects that surface.',
            correctIndex: 0,
            explanation:
              "Without the heater, ice would build up on the feed horn and waveguide several times faster. Ice weakens the carrier and, because it's wet and lossy, adds noise of its own, so C/N falls fast. It can also physically damage the feed assembly. Even with the heater on, this storm loads the feed faster than the heater melts it, so the heater slows the buildup and buys time but doesn't stop it.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // AGC MONITORING - VT-01
    // ============================================================
    {
      id: 'navigate-rx-vt01-agc',
      // S0421: Skill in operating network equipment - navigating to RX analysis
      // to monitor AGC during weather degradation
      nice: ['S0421'],
      title: 'Open RX Analysis Tab',
      description: 'Click the RX Analysis tab to monitor the receive chain and AGC status.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-heater-quiz'],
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
      id: 'verify-agc-status',
      // K0740: Knowledge of system performance indicators - understanding AGC
      // as an indicator of signal level changes
      nice: ['K0740'],
      title: 'Understand AGC Function',
      description: "Work out what the AGC (Automatic Gain Control) does, and what it can't do, while the weather degrades the link.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-rx-vt01-agc'],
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
          description: 'Understand AGC Consequences',
          params: {
            question: 'What would happen if the AGC were switched off during this weather?',
            options: [
              'The input level would sag with the fade, but C/N would fall just the same',
              'The receiver would overheat while trying to process the weakened input signal',
              'The LNB would raise its own gain automatically to make up for the fade',
              'The receiver would hold lock longer, because the AGC adds noise of its own',
            ],
            reviewHint: 'Compare the changing input level with the AGC output level during the storm.',
            correctIndex: 0,
            explanation:
              "The AGC holds the level into the modem steady: it measures carrier plus noise and sets its gain to keep the output at -30 dBm. Without it, that level would sag a dB or two with the fade. What it can't do is change C/N, because it turns the noise up and down with the carrier, so the link fails at the same point either way. At VT-01 the gain moves from about -2.5 dB in clear sky to under +1 dB when the carrier loses lock, nowhere near its +10 dB maximum. Watch C/N, not the AGC.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'estimate-time-remaining',
      // K0740: Knowledge of system performance indicators - understanding why
      // weather handovers are time-critical
      nice: ['K0740'],
      title: 'Understand Time Pressure',
      description: 'Work out why a weather handover has to start before the link fails.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-agc-status'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand Urgency',
          params: {
            question: 'I mentioned you have maybe fifteen minutes before the link fails. What makes weather handovers so time-critical?',
            options: [
              'Degradation keeps progressing - C/N falls until it crosses the lock threshold',
              'Antenna motors slow in the cold - Maine takes longer to slew onto the satellite',
              'Customer data must be backed up - the transfer has to finish before the switch',
              'Maine operators are far away - they need time to physically reach the station',
            ],
            reviewHint: 'Compare the time needed to prepare Maine with the time left before Vermont loses lock.',
            correctIndex: 0,
            explanation:
              "Weather degradation is continuous and progressive. As snow and ice load the feed, C/N keeps falling and nothing at the station gives it back, because the AGC holds the output level but turns the noise up with the carrier. Once C/N falls below about 3.7 dB, the lowest C/N the modem can hold lock at, the carrier drops. There's no graceful fade-out: you either have enough margin or you don't. That's why we start the handover well before the predicted failure point.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-agc-limits-quiz',
      // K0740: Knowledge of system performance indicators - understanding AGC
      // limitations and why handover is necessary
      // K0689: Knowledge of network infrastructure principles and practices -
      // understanding multi-site redundancy for weather resilience
      nice: ['K0740', 'K0689'],
      title: 'Understand AGC Limitations',
      description: "Work out why the AGC alone can't solve the weather problem.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['estimate-time-remaining'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand AGC Limits',
          params: {
            question: 'The AGC is holding its output steady through the weather. Why do we still need to hand over to Maine?',
            options: [
              'The AGC restores level, not C/N - it amplifies the noise along with the carrier',
              'The AGC uses too much power - under heavy compensation, the receiver may overheat',
              'The AGC introduces phase errors - as gain rises, the demodulator output gets corrupted',
              'Maine has a bigger antenna - with more gain, its link has margin Vermont lacks',
            ],
            reviewHint: "Compare Vermont's C/N trend with the AGC output level.",
            correctIndex: 0,
            explanation:
              "The AGC levels the total power, carrier plus noise, so it can't improve C/N. As the feed loads with snow and ice, the carrier weakens and the wet feed adds noise of its own. C/N falls while the AGC output stays at -30 dBm and its gain barely moves (about -2.5 dB in clear sky, under +1 dB at loss of lock, against a +10 dB maximum). The modem acquires lock from about 4.7 dB C/N (Required 5.0 plus a 0.5 dB acquisition margin, less the 0.8 dB Es/N0 offset) and holds it down to about 3.7 dB, and below that we lose lock. Maine is 150 miles away with clear weather, so its link is unaffected.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    // ============================================================
    // SWITCH TO MAINE STATION
    // ============================================================
    {
      id: 'switch-to-maine',
      // S0421: Skill in operating network equipment - navigating between
      // multiple ground stations in the control interface
      // K0689: Knowledge of network infrastructure principles and practices -
      // understanding multi-site network topology
      nice: ['S0421', 'K0689'],
      title: 'Access Maine Backup Station',
      description: 'Use the asset tree on the left to select ME-02 (Maine). Vermont will continue serving traffic in the background while you configure Maine.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['verify-agc-limits-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'ground-station-selected',
          description: 'Maine Ground Station Selected',
          params: { groundStationId: 'ME-02' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'verify-multisite-quiz',
      // K0689: Knowledge of network infrastructure principles and practices -
      // understanding how multi-site operations work
      nice: ['K0689'],
      title: 'Understand Multi-Site Operations',
      description: "Confirm what switching to Maine does to Vermont's operation.",
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['switch-to-maine'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand Multi-Site Control',
          params: {
            question: 'You switched to Maine in the asset tree. What is happening to Vermont right now?',
            options: [
              'Vermont keeps operating normally - customers are still served from VT-01',
              'Vermont has dropped to standby - customers are held until we switch back to VT-01',
              'Vermont is now under Maine control - customers are being served from ME-02',
              'Vermont traffic is automatically paused - customers wait until the handover',
            ],
            reviewHint: 'Check the Vermont alarms and clock while you work at Maine.',
            correctIndex: 0,
            explanation:
              "Switching your view to Maine doesn't affect Vermont. VT-01 keeps serving customer traffic normally, because you're only changing which station's equipment panels you see and control. The two stations operate independently.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // VERIFY MAINE TIMING REFERENCE
    // ============================================================
    {
      id: 'navigate-gps-timing-maine',
      // S0421: Skill in operating network equipment - navigating to GPS timing
      // panel on the backup station
      nice: ['S0421'],
      title: 'Open GPS Timing Tab',
      description: 'Click the GPS Timing tab to verify the timing reference before configuring RF equipment.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['verify-multisite-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'ground-station-selected',
          description: 'Maine Station Active',
          params: { groundStationId: 'ME-02' },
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
      id: 'verify-maine-gpsdo',
      // K0741: Knowledge of system availability measures - understanding GPSDO
      // as prerequisite for all RF equipment operation
      nice: ['T0431', 'K0741'],
      title: 'Verify GPSDO Lock Status',
      description: 'Confirm the GPSDO is locked and providing a stable timing reference.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['navigate-gps-timing-maine'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          description: 'GPS Timing Tab Open',
          params: { tab: 'gps-timing' },
          mustMaintain: true,
        },
        {
          type: 'gpsdo-locked',
          description: 'GPSDO Locked',
          params: { requiresObservation: true, observationTab: 'gps-timing' },
          mustMaintain: true,
        },
        {
          type: 'status-check',
          description: 'Verify GPSDO Status',
          params: {
            question: 'What does the Maine GPSDO status show?',
            options: [
              'Locked - stable frequency reference available',
              'Holdover - using backup oscillator, limited time remaining',
              'Unlocked - no frequency reference, cannot proceed',
              'Warming up - need to wait for stabilization',
            ],
            reviewHint: 'Read the reference and lock indicators on the GPSDO at Maine.',
            correctIndex: 0,
            explanation:
              'The GPSDO shows locked status, meaning it has GPS satellite lock and is providing a stable 10 MHz reference. All RF equipment in the rack depends on this reference for frequency accuracy.',
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-gpsdo-weather-quiz',
      // K0773: Knowledge of telecommunications principles and practices -
      // understanding that the C-band loss is ice on the feed, not the snow in
      // the air, and the GPS patch antenna has no feed to ice
      nice: ['K0773'],
      title: 'Understand Weather Impact on GPSDO',
      description: "Work out why Vermont's GPSDO is still locked in this snow.",
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['verify-maine-gpsdo'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand GPSDO Weather Independence',
          params: {
            question: "The snow is degrading Vermont's TIDEMARK-1 link. Why is Vermont's GPSDO still locked?",
            options: [
              'The loss is ice on the dish feed, and the GPS antenna has no feed to ice up',
              'GPS is L-band, and L-band punches through the snow that blocks C-band signals',
              'The GPS antenna is indoors in the equipment rack, so the snow never reaches it',
              'The GPSDO is in holdover, so it reads locked whatever the weather is doing',
            ],
            reviewHint: 'Compare the GPS antenna with the part of the Vermont dish collecting snow.',
            correctIndex: 0,
            explanation:
              "Snow in the air costs well under 1 dB at both L-band (GPS, 1.575 GHz) and C-band (3.7-4.2 GHz), so neither band is blocked by the falling snow. Vermont's damage is snow and ice loading the dish feed: a wet, lossy layer right in front of the LNB that weakens the carrier and adds noise. The GPS antenna is a small sealed patch under a radome with no horn or waveguide to load, so the GPSDO stays GNSS-locked (not in holdover) while the satellite link fades.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // CONFIGURE MAINE ANTENNA
    // ============================================================
    {
      id: 'navigate-acu-maine',
      // S0421: Skill in operating network equipment - navigating to antenna
      // control panel on backup station
      nice: ['S0421'],
      title: 'Open ACU Control Tab',
      description: 'Click the ACU Control tab to configure the Maine antenna.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['verify-gpsdo-weather-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'ground-station-selected',
          description: 'Maine Station Active',
          params: { groundStationId: 'ME-02' },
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
      id: 'configure-maine-antenna',
      // S0421: Skill in operating network equipment - commanding antenna to
      // acquire target satellite
      // K1032: Knowledge of satellite-based communication systems and software -
      // understanding program-track mode for GEO satellites
      nice: ['S0421', 'K1032'],
      title: 'Point Antenna at TIDEMARK-1',
      description: "Click PROGRAM, select TIDEMARK-1 as the target satellite and press Move to Target. The system calculates the look angles for Maine's location.",
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['navigate-acu-maine'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      timePenalty: {
        elapsedTimeThreshold: 8 * 60, // 8 minutes
        pointsDeducted: 20,
        message: "Vermont's link margin is getting critical. Speed up.",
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
          description: 'Tracking Mode Set to Program Track',
          params: { trackingMode: 'program-track' },
          mustMaintain: true,
        },
        {
          type: 'antenna-position',
          // Maine's program-track angles to 53 W (Vermont's are 153.2 / 35.2):
          // phase 19.4 per-station GEO geometry, nats-s03-F2; Phase 28 D4
          description: 'Antenna Pointed at TIDEMARK-1',
          params: {
            azimuth: 157.1 as Degrees,
            elevation: 35.4 as Degrees,
            tolerance: 0.5,
          },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'catherine-look-angles',
      // K1032: Knowledge of satellite-based communication systems and software -
      // understanding that look angles depend on ground station location
      // K0689: Knowledge of network infrastructure principles and practices -
      // understanding geographic diversity in ground station networks
      nice: ['K1032', 'K0689'],
      title: "Catherine's Sanity Check",
      description: 'Catherine has arrived at the Maine station and is checking your work.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['configure-maine-antenna'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: "Acknowledge Catherine's Check",
          params: {
            question: 'I see you used program-track mode. Good choice. Do you know why I was checking the antenna pointing?',
            options: [
              'Because look angles to a satellite depend on where the ground station is',
              'Because the antenna might have been damaged while it was sitting in storage',
              'Because program-track mode sometimes locks onto the wrong satellite by mistake',
              'Because Maine uses a different antenna model than Vermont with its own offsets',
            ],
            reviewHint: 'Compare the antenna pointing readout with the expected satellite position.',
            correctIndex: 0,
            explanation:
              "Each ground station has its own look angles to any given satellite, based on its latitude and longitude. Maine is about 150 miles from Vermont, so TIDEMARK-1 sits about 4 degrees further around in azimuth from there, which is many beamwidths. Program-track mode calculates this for each station automatically, but a common mistake for new operators is typing Vermont's angles in at Maine.",
            pointPenalty: 10,
            character: Character.CATHERINE_VEGA,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // CONFIGURE MAINE LNB
    // ============================================================
    {
      id: 'navigate-rx-maine-lnb',
      // S0421: Skill in operating network equipment - navigating to RX analysis
      // panel to configure LNB
      nice: ['S0421'],
      title: 'Open RX Analysis Tab',
      description: 'Click the RX Analysis tab to configure the receive chain.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['catherine-look-angles'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'ground-station-selected',
          description: 'Maine Station Active',
          params: { groundStationId: 'ME-02' },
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
      id: 'configure-maine-lnb',
      // S0421: Skill in operating network equipment - executing LNB configuration
      // K0792: Knowledge of network configurations - matching LNB settings to
      // primary site for consistent downconversion
      nice: ['S0421', 'K0792', 'T1567'],
      title: 'Power Up LNB',
      description:
        'Power on the LNB and set it to match Vermont: LO frequency 5,250 MHz and gain 65 dB (the gain Vermont runs at, which is where the LNB powers up). Then wait about 90 s for it to warm up; the LNB panel reads "Thermal: Warming m:ss" until it shows Stable.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['navigate-rx-maine-lnb'],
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
          description: 'LNB Gain Set to 65 dB',
          params: {
            gain: 65,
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
      points: 15,
    },
    {
      id: 'verify-lnb-config-quiz',
      // K0792: Knowledge of network configurations - understanding why LNB
      // settings must match between sites
      // K0773: Knowledge of telecommunications principles and practices -
      // understanding LO frequency and IF calculation
      nice: ['K0792', 'K0773'],
      title: 'Verify LNB Configuration',
      description: "Confirm why Maine's LNB settings must match Vermont's.",
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['configure-maine-lnb'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand LNB Matching',
          params: {
            question: "Why must Maine's LNB LO frequency match Vermont's exactly?",
            options: [
              'Same LO gives the same IF, so downstream equipment configuration is identical',
              'Different LOs would produce different IFs, so the two sites would interfere',
              'The satellite expects one LO across all ground stations, so it enforces a match',
              'It is company policy for consistency, so every site gets the same LO',
            ],
            reviewHint: 'Work out where the same RF signal would land at IF with two different oscillator settings.',
            correctIndex: 0,
            explanation:
              'With the same LO frequency (5,250 MHz), the TIDEMARK-1 beacon at 4,175.5 MHz RF produces the same 1,074.5 MHz IF at both sites. This means the spectrum analyzer, receiver modem, and all downstream equipment use identical frequency settings, simplifying handover and reducing configuration errors.',
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // VERIFY BEACON ON SPECTRUM ANALYZER
    // ============================================================
    {
      id: 'configure-speca-maine',
      // S0421: Skill in operating network equipment - configuring spectrum
      // analyzer to observe beacon signal
      // K0773: Knowledge of telecommunications principles and practices -
      // setting correct IF frequency for beacon observation
      nice: ['S0421', 'K0773'],
      title: 'Configure Spectrum Analyzer',
      description:
        "Set the spectrum analyzer to watch the TIDEMARK-1 beacon: center frequency 1,074.5 MHz, span 0.002 MHz (2 kHz; the field is in MHz), Min Amp -100 dBm, Max Amp -30 dBm, and RBW on Auto (3 Hz at this span; a wide RBW buries the beacon's narrow tone in noise). The beacon reads around -60 to -55 dBm.",
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['verify-lnb-config-quiz'],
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
          type: 'speca-center-frequency',
          description: 'Center Frequency Set to 1,074.5 MHz',
          params: {
            centerFrequency: 1074.5e6 as Hertz,
            centerFrequencyTolerance: 0.5e6,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'speca-span-set',
          description: 'Span Set to 2 kHz',
          params: {
            span: 2e3 as Hertz,
            spanTolerance: 100,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'speca-min-amplitude',
          description: 'Minimum Amplitude Set to -100 dBm',
          params: {
            minAmplitude: -100 as dBm,
            minAmplitudeTolerance: 5,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'speca-max-amplitude',
          description: 'Maximum Amplitude Set to -30 dBm',
          params: {
            maxAmplitude: -30 as dBm,
            maxAmplitudeTolerance: 5,
          },
          maintainUntilObjectiveComplete: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-beacon-maine',
      // K1032: Knowledge of satellite-based communication systems and software -
      // understanding beacon as satellite health and pointing indicator
      nice: ['T0153', 'K1032'],
      title: 'Verify Beacon Signal',
      description: 'Confirm the TIDEMARK-1 beacon is visible on the spectrum analyzer.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['configure-speca-maine'],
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
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-beacon-reason-quiz',
      // K1032: Knowledge of satellite-based communication systems and software -
      // understanding why beacon verification is important even with program-track
      nice: ['K1032'],
      title: 'Understand Beacon Verification',
      description: 'Work out why we check the beacon even though program-track already points the antenna.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['verify-beacon-maine'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand Beacon Verification Purpose',
          params: {
            question:
              "The antenna is in program-track mode, which calculates its pointing from the satellite's predicted position. Why did we still check for the beacon on the spectrum analyzer?",
            options: [
              'Beacon proves the whole receive chain works - antenna, feed, LNB, cables, analyzer',
              'Program-track needs the beacon to engage - the ACU, once locked, holds the pointing',
              'The beacon calibrates the analyzer - amplitude scale, span, and center frequency',
              'Company policy requires a visual check - checklist item, sign-off, nothing technical',
            ],
            reviewHint: 'Compare what the pointing calculation predicts with what the analyzer measures.',
            correctIndex: 0,
            explanation:
              "Seeing the beacon confirms more than just antenna pointing - it proves the entire receive path is functional: antenna feed is clear, LNB is downconverting correctly, cables are connected, and the spectrum analyzer is configured properly. Program-track could have the antenna pointed perfectly, but if the LNB was misconfigured or a cable was disconnected, you'd never see the signal.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // CONFIGURE MAINE RECEIVER MODEM
    // ============================================================
    {
      id: 'configure-maine-rx-modem',
      // K0792: Knowledge of network configurations - configuring modem parameters
      // to match primary site for seamless handover
      // S0421: Skill in operating network equipment - executing modem configuration
      nice: ['K0792', 'S0421', 'T1567'],
      title: 'Configure Receiver Modem',
      description: 'Set the receiver modem to match Vermont: frequency 1,532 MHz, bandwidth 36 MHz, QPSK modulation and FEC 3/4.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['verify-beacon-reason-quiz'],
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
          type: 'rx-modem-frequency-set',
          description: 'RX Frequency Set to 1,532 MHz',
          params: {
            frequency: 1532e6 as RfFrequency,
            frequencyTolerance: 1e6 as Hertz,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'rx-modem-bandwidth-set',
          description: 'Bandwidth Set to 36 MHz',
          params: {
            bandwidth: 36e6 as Hertz,
            bandwidthTolerance: 1e6 as Hertz,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'rx-modem-modulation-set',
          description: 'Modulation Set to QPSK',
          params: {
            modulation: 'QPSK' as ModulationType,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'rx-modem-fec-set',
          description: 'FEC Set to 3/4',
          params: {
            fec: '3/4' as FECType,
          },
          maintainUntilObjectiveComplete: true,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'verify-modem-match-quiz',
      // K0792: Knowledge of network configurations - understanding why exact
      // parameter matching is critical for handover
      nice: ['K0792'],
      title: 'Understand Parameter Matching',
      description: "Work out why the modem parameters must match Vermont's exactly.",
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['configure-maine-rx-modem'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand Parameter Matching',
          params: {
            question: 'Why must the receiver modem parameters (frequency, bandwidth, modulation, FEC) match Vermont exactly?',
            options: [
              'Both sites receive the same carrier - a mismatch would fail to demodulate',
              'The satellite checks every ground station - mismatched parameters would be rejected',
              'The two sites share one transponder - mismatched parameters would interfere',
              'Copying settings is faster - calculating new parameters would delay the handover',
            ],
            reviewHint: 'Compare each receiver setting with the signal parameters in the handover brief.',
            correctIndex: 0,
            explanation:
              "TIDEMARK-1 is transmitting a single carrier with specific characteristics. Any ground station receiving that carrier must configure their modem to match those characteristics exactly - wrong frequency misses the signal, wrong bandwidth captures noise, wrong modulation/FEC produces garbage data. This isn't about coordination between ground stations; it's about matching what the satellite is actually transmitting.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // VERIFY MAINE RECEIVER LOCK
    // ============================================================
    {
      id: 'verify-maine-lock',
      // K0740: Knowledge of system performance indicators - understanding
      // C/N threshold for reliable demodulation
      nice: ['T0153', 'K0740'],
      title: 'Confirm Signal Acquisition',
      description: 'Wait for the receiver modem to lock onto the carrier, then confirm the C/N is above 10 dB.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['verify-modem-match-quiz'],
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
          type: 'receiver-signal-locked',
          description: 'Receiver Modem Locked',
          params: { requiresObservation: true, observationTab: 'rx-analysis' },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'receiver-snr-threshold',
          description: 'C/N Ratio ≥ 10 dB',
          params: {
            minCNRatio: 10,
            requiresObservation: true,
            observationTab: 'rx-analysis',
          },
          maintainUntilObjectiveComplete: true,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },
    {
      id: 'verify-lock-quality-quiz',
      // K0740: Knowledge of system performance indicators - understanding
      // the difference between lock status and link quality
      nice: ['K0740'],
      title: 'Understand Lock vs. Quality',
      description: 'Work out why we check the C/N as well as the lock status.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['verify-maine-lock'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand Lock Quality',
          params: {
            question: 'The modem shows "Locked" status. Why do we also verify the C/N ratio is above 10 dB?',
            options: [
              'Lock holds right down to threshold with no fade margin - we need that margin',
              'The lock indicator stops working below 10 dB C/N - we need it to read the status',
              '10 dB is the minimum for the modem to power on - we need it to keep the modem running',
              'C/N below 10 dB can damage the modem front end - we need margin to protect hardware',
            ],
            reviewHint: 'Compare the current C/N with the threshold where the modem loses lock.',
            correctIndex: 0,
            explanation:
              "For this QPSK 3/4 carrier the modem shows a Required Es/N0 of 5.0 dB. With Es/N0 about 0.8 dB above Raw C/N, it acquires lock from about 4.7 dB C/N (Required 5.0 plus a 0.5 dB acquisition margin, less the 0.8 dB Es/N0 offset) and holds it down to about 3.7 dB. Required Es/N0 is the DVB-S2 threshold plus 1 dB of modem implementation loss. Right at threshold the modem still decodes cleanly, but the next 1 dB fade drops it. At 10 dB of C/N there's nearly 6 dB of margin, so weather can take some of it before errors start.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // CONFIGURE MAINE TRANSMITTER
    // ============================================================
    {
      id: 'navigate-tx-maine',
      // S0421: Skill in operating network equipment - navigating to TX chain
      // panel to configure transmitter
      nice: ['S0421'],
      title: 'Open TX Chain Tab',
      description: 'Click the TX Chain tab to configure the Maine transmitter.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['verify-lock-quality-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'ground-station-selected',
          description: 'Maine Station Active',
          params: { groundStationId: 'ME-02' },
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
      id: 'configure-maine-tx-modem',
      // K0792: Knowledge of network configurations - configuring transmitter
      // parameters to match primary site
      // S0421: Skill in operating network equipment - executing TX modem configuration
      nice: ['K0792', 'S0421', 'T1567'],
      title: 'Configure Transmitter Modem',
      description:
        "Power on the transmitter modem (it's parked from its last job) and set it to match Vermont: frequency 1,057 MHz, power -7 dBm, bandwidth 36 MHz, QPSK modulation and FEC 3/4. Then enable transmission. The BUC stays muted and the HPA stays off until the handover brings them up.",
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['navigate-tx-maine'],
      timeLimitSeconds: 4 * 60,
      timerStartTrigger: 'on-activate',
      timePenalty: {
        elapsedTimeThreshold: 15 * 60, // 15 minutes
        pointsDeducted: 30,
        message: "Vermont's link has degraded significantly. The handover should have been complete by now.",
      },
      conditions: [
        {
          type: 'tab-active',
          description: 'TX Chain Tab Open',
          params: { tab: 'tx-chain' },
          mustMaintain: true,
        },
        {
          type: 'equipment-powered',
          description: 'Transmitter Powered',
          params: { equipment: 'transmitter' },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'tx-modem-frequency-set',
          description: 'TX Frequency Set to 1,057 MHz',
          params: {
            frequency: 1057e6 as IfFrequency,
            frequencyTolerance: 1e6 as Hertz,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'tx-modem-power-set',
          description: 'TX Power Set to -7 dBm',
          params: {
            power: -7 as dBm,
            powerTolerance: 1 as dB,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'tx-modem-bandwidth-set',
          description: 'Bandwidth Set to 36 MHz',
          params: {
            bandwidth: 36e6 as Hertz,
            bandwidthTolerance: 1e6 as Hertz,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'tx-modem-modulation-set',
          description: 'Modulation Set to QPSK',
          params: {
            modulation: 'QPSK' as ModulationType,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'tx-modem-fec-set',
          description: 'FEC Set to 3/4',
          params: {
            fec: '3/4' as FECType,
          },
          maintainUntilObjectiveComplete: true,
        },
        {
          type: 'tx-modem-transmitting',
          description: 'Transmitter Enabled',
          maintainUntilObjectiveComplete: true,
        },
      ],
      conditionLogic: 'AND',
      points: 15,
    },

    // ============================================================
    // EXECUTE TRAFFIC HANDOVER
    // ============================================================
    {
      id: 'navigate-dashboard-handover',
      // S0421: Skill in operating network equipment - navigating to satellite
      // dashboard for traffic handover execution
      nice: ['S0421'],
      title: 'Open Satellite Dashboard',
      description: 'Select TIDEMARK-1 in the asset tree to open its satellite page and the traffic handover controls.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['configure-maine-tx-modem'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'satellite-selected',
          description: 'TIDEMARK-1 Selected',
          params: { assetSatelliteId: 'sat-61525' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'understand-handover-quiz',
      // K0689: Knowledge of network infrastructure principles and practices -
      // understanding what traffic handover does at the network level
      // K0741: Knowledge of system availability measures - understanding
      // service continuity during handover
      // K0770: Knowledge of system administration concepts (handover procedures)
      nice: ['K0689', 'K0741', 'K0770'],
      title: 'Understand Handover Process',
      description: 'Work out what the traffic handover will do before you run it.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['navigate-dashboard-handover'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand Handover Process',
          params: {
            question: 'What happens when you execute the traffic handover from Vermont to Maine?',
            options: [
              "Vermont's uplink drops and Maine's comes up in the same step - never a dual uplink",
              'Both stations transmit at once - the satellite selects the stronger of the two uplinks',
              'Customer connections are dropped - each one is re-established through Maine',
              "Vermont's antenna is slewed away from the satellite - pointing prevents a dual uplink",
            ],
            reviewHint: 'Check the traffic owner and both transmit paths before and after the transfer.',
            correctIndex: 0,
            explanation:
              "The handover is break-before-make: Vermont's uplink (HPA off, BUC muted) drops and Maine's (BUC unmuted, HPA on) comes up in the same step. Two stations radiating the same carrier into one transponder would arrive on the downlink at about equal level and wreck each other's C/N. The transponder doesn't care which ground station is transmitting - it just relays what it receives, so the customers' modems see the same carrier at the same frequency and level.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'execute-handover',
      // S0421: Skill in operating network equipment - executing traffic handover
      // K0741: Knowledge of system availability measures - ensuring service
      // continuity during site transition
      // K0770: Knowledge of system administration concepts (handover procedures)
      nice: ['S0421', 'K0741', 'K0770', 'T1144'],
      title: 'Execute Traffic Handover',
      description: 'Transfer active customer traffic from VT-01 to ME-02. The handover process will automatically coordinate the transmitter switching.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['understand-handover-quiz'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'traffic-transferred',
          description: 'Traffic Transferred to ME-02',
          params: {
            sourceStation: 'VT-01',
            targetStation: 'ME-02',
            satelliteId: 61525, // TIDEMARK-1
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 20,
    },
    {
      id: 'verify-handover-success-quiz',
      nice: ['T0153'],
      title: 'Confirm Handover Success',
      description: "Check the indicators that show Maine is carrying the traffic and Vermont's uplink is off.",
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['execute-handover'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Verify Handover Success',
          params: {
            question: 'How do you confirm the handover was successful?',
            options: [
              'Traffic indicator shows ME-02 active, VT-01 TX disabled, no ME-02 alarms, data flowing',
              'Traffic indicator shows ME-02 active, VT-01 antenna stowed, no ME-02 alarms, data paused',
              'Traffic indicator shows both stations active, satellite acknowledged, no alarms, data flowing',
              'Traffic indicator shows VT-01 active, ME-02 C/N increased, no ME-02 alarms, data flowing',
            ],
            reviewHint: 'Compare the traffic owner, transmitter states and alarms at both sites.',
            correctIndex: 0,
            explanation:
              "A successful handover shows Maine as the active traffic owner, Vermont's transmitter disabled (so there's no dual uplink), no error alarms at Maine, and data flowing without packet loss. Vermont's ICE ON FEED alarm doesn't count against it, because that's the weather you're moving away from. The customers shouldn't notice any interruption, since from their side nothing changed.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // STOW VERMONT ANTENNA
    // ============================================================
    {
      id: 'switch-to-vermont-stow',
      // S0421: Skill in operating network equipment - switching back to
      // Vermont to protect equipment
      nice: ['S0421'],
      title: 'Return to Vermont Station',
      description: 'Select VT-01 in the asset tree to stow the antenna before the storm worsens.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-handover-success-quiz'],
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
      id: 'navigate-acu-vt01-stow',
      // S0421: Skill in operating network equipment - navigating to ACU
      // for antenna stow operation
      nice: ['S0421'],
      title: 'Open ACU Control Tab',
      description: 'Click the ACU Control tab to stow the Vermont antenna.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['switch-to-vermont-stow'],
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
      id: 'stow-vermont-antenna',
      // S0421: Skill in operating network equipment - commanding antenna stow
      // K0741: Knowledge of system availability measures - protecting equipment
      // to ensure future availability
      nice: ['S0421', 'K0741'],
      title: 'Stow Vermont Antenna',
      description:
        'Click STOW, then press APPLY on the Antenna Positioning card to start the move. The stow position is straight up (El: 90°), which minimizes wind loading. A face-up dish still collects snow, so leave the feed heater on.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['navigate-acu-vt01-stow'],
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
          type: 'antenna-tracking-mode-set',
          description: 'Tracking Mode Set to Stow',
          params: { trackingMode: 'stow' },
          mustMaintain: true,
        },
        {
          type: 'antenna-position',
          // Stow is zenith at the current azimuth (phase 19.4)
          description: 'Antenna at Stow Position',
          params: {
            elevation: 90 as Degrees,
            tolerance: 1,
          },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-stow-quiz',
      // K0741: Knowledge of system availability measures - understanding why
      // stow position protects antenna during severe weather
      nice: ['K0741'],
      title: 'Understand Stow Position',
      description: 'Work out why pointing straight up protects the antenna in a blizzard.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['stow-vermont-antenna'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Understand Stow Protection',
          params: {
            question: 'Why does pointing the antenna straight up (90° elevation) protect it during a blizzard?',
            options: [
              'Turns the dish face out of the wind, so the load on the pedestal and drives is minimal',
              'Tips the reflector vertical, so falling snow slides off and nothing builds up in the dish',
              'Keeps the feed horn dry and prevents meltwater from running into the waveguide',
              'Reduces electrical interference from the storm and shields the LNB from lightning strikes',
            ],
            reviewHint: 'Picture how much of the dish faces the wind at different elevations.',
            correctIndex: 0,
            explanation:
              "At 90° elevation the dish looks straight up, so the horizontal wind meets the reflector's rim, not its face. The load spreads evenly around the pedestal, which puts the overturning torque on the structure and the drives at its minimum. It does nothing for snow, though. A face-up reflector is the most bowl-like position there is (the ACU reads El 90°), so snow still collects, and that's why the feed heater stays on while the antenna is stowed. Left at its 30-40° operating elevation, the dish would take the gusts on its full face.",
            pointPenalty: 10,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'document-handover-event',
      nice: ['K0645'],
      title: 'Document Handover Event',
      description:
        'Type an entry in the Ops Log (in the station sidebar) covering when the snow began to hurt the link, when the handover finished, TIDEMARK-1, and VT-01 to ME-02. Then answer the documentation questions.',
      groundStation: 'ME-02',
      prerequisiteObjectiveIds: ['verify-stow-quiz'],
      timeLimitSeconds: 4 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'ops-log-entry',
          description: 'Handover Typed in Ops Log',
          params: { logKeywords: ['handover|handoff|hand over|hand off', 'me-02|maine', 'snow|blizzard|weather'], logMinLength: 30 },
          mustMaintain: false,
        },
        {
          type: 'status-check',
          description: 'Documentation Requirements',
          params: {
            question: 'What information should be logged for this weather handover event?',
            options: ['Time of degradation onset and handover completion', 'Affected satellite and services', 'Primary and backup station identifiers', 'All of the above'],
            reviewHint: 'Check which times, station names and readings the next shift would need.',
            correctIndex: 3,
            explanation:
              'A complete log entry covers the timestamps for the degradation and the handover, the affected assets, the stations involved, the weather conditions and any anomalies you saw. Each of the other options is only part of that, so all of them belong in the entry. Later reviews and pattern analysis depend on it.',
            pointPenalty: 5,
            preserveOptionOrder: true,
          },
          mustMaintain: false,
        },
        {
          type: 'status-check',
          description: 'Documentation Purpose',
          params: {
            question: 'Why is documenting routine handover events important?',
            options: [
              'Enables pattern analysis and improves future response procedures',
              'Required only for customer billing and service-credit calculations',
              'Only necessary when something went wrong during the handover itself',
              'Optional for weather events since they are outside operator control',
            ],
            reviewHint: 'Think about what a later shift could learn by comparing handover records.',
            correctIndex: 0,
            explanation:
              'Even routine events get documented, because over time the records reveal patterns: which sites the weather hits most, how long handovers take, and seasonal trends. Those patterns drive infrastructure improvements and better procedures.',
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
        Good timing - we've got a situation developing on Vermont. Before I brief you, pull up the mission document and review the weather handover procedures.
      </p>
      <p>
        Click the Mission Brief button to open the documentation.
      </p>
      `,
      character: Character.CHARLIE_BROOKS,
      emotion: Emotion.NEUTRAL,
      audioUrl: getAssetUrl('/assets/campaigns/nats/3/intro.mp3'),
    },
    objectives: {
      // ============================================================
      // MISSION PREPARATION
      // ============================================================
      'review-mission-brief': {
        text: `
        <p>
          Look outside. It's already coming down hard, and the weather service has upgraded the forecast to a full blizzard warning. We've got maybe fifteen minutes before the link margin drops below threshold and we lose TIDEMARK-1.
        </p>
        <p>
          First priority is to enable the feed heater on Vermont. Ice on the feed horn weakens the signal and can physically damage the feed assembly. The feed horn is the part at the focus of the dish that gathers the signal. The heater won't save the link, but it'll protect the equipment.
        </p>
        <p>
          Select Vermont Ground Station in the asset tree on the left.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONCERNED,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-review-mission-brief.mp3'),
      },

      // ============================================================
      // WEATHER PROTECTION
      // ============================================================
      'select-vermont-station': {
        text: `
        <p>
          Good. Now open the ACU Control tab - that's where the feed heater control is.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-select-vermont-station.mp3'),
      },
      'navigate-acu-vt01-heater': {
        text: `
        <p>
          Find the feed heater toggle and enable it. It's on the Environmental card on this tab.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-navigate-acu-vt01-heater.mp3'),
      },
      'enable-vt01-heater': {
        text: `
        <p>
          Heater's on. Good instinct getting that enabled quickly.
        </p>
        <p>
          Quick lesson while the heater warms up. In this job, you'll often have multiple things demanding attention at once. You need a framework for deciding what comes first.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-enable-vt01-heater.mp3'),
      },
      'understand-prioritization': {
        text: `
        <p>
          Safety, customer, equipment, efficiency. Memorize it. When things get hectic, that order will keep you out of trouble.
        </p>
        <p>
          Now - what would happen if we turned the heater off during this storm?
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-understand-prioritization.mp3'),
      },
      'verify-heater-quiz': {
        text: `
        <p>
          Right. Ice does more than weaken the signal. It can damage the hardware as well, and that's what the heater protects.
        </p>
        <p>
          Now let's see what the snow is doing to our signal. Open the RX Analysis tab.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-heater-quiz.mp3'),
      },

      // ============================================================
      // AGC MONITORING
      // ============================================================
      'navigate-rx-vt01-agc': {
        text: `
        <p>
          Look at the AGC card, next to the LNB card. AGC stands for Automatic Gain Control. It shows its Gain in dB, the Input level it sees in dBm, and the Output it holds at -30 dBm. As the snow weakens our signal, the input sags and the gain comes up to match.
        </p>
        <p>
          Think about what would happen if we didn't have AGC right now.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-navigate-rx-vt01-agc.mp3'),
      },
      'verify-agc-status': {
        text: `
        <p>
          Right. The AGC keeps the level right for the modem, but it can't give us back C/N - it turns the noise up with the carrier. Based on the forecast, we've got well under fifteen minutes before C/N drops below the lock threshold.
        </p>
        <p>
          Do you understand why weather handovers are so time-critical?
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONCERNED,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-agc-status.mp3'),
      },
      'estimate-time-remaining': {
        text: `
        <p>
          Exactly. Weather degradation doesn't plateau - it keeps getting worse until you lose the link entirely. Fifteen minutes isn't much time to bring up a backup site.
        </p>
        <p>
          This is why we practice handovers when there's no pressure. When the clock is ticking, you need to execute from muscle memory.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-estimate-time-remaining.mp3'),
      },
      'verify-agc-limits-quiz': {
        text: `
        <p>
          Right, so the AGC can't save us. When C/N falls under the lock threshold, the modem drops the carrier whatever the AGC reads, and Vermont's C/N is still falling.
        </p>
        <p>
          Time to bring Maine online. Click Maine Backup Station in the asset tree on the left.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONCERNED,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-agc-limits-quiz.mp3'),
      },

      // ============================================================
      // SWITCH TO MAINE
      // ============================================================
      'switch-to-maine': {
        text: `
        <p>
          You're looking at Maine's equipment now. Quick check before we go further: what did that click do to Vermont?
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-switch-to-maine.mp3'),
      },
      'verify-multisite-quiz': {
        text: `
        <p>
          Right. Vermont keeps serving the customers while you work on Maine.
        </p>
        <p>
          On any cold start, the first thing to check is the frequency reference, because everything else keys off the GPSDO. Open the GPS Timing tab and let's make sure Maine's is locked.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-multisite-quiz.mp3'),
      },

      // ============================================================
      // MAINE GPSDO
      // ============================================================
      'navigate-gps-timing-maine': {
        text: `
        <p>
          Check the lock indicator. Same as Vermont - green means we have a stable reference.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-navigate-gps-timing-maine.mp3'),
      },
      'verify-maine-gpsdo': {
        text: `
        <p>
          Locked, so Maine has a stable frequency reference. You might be wondering why Vermont's GPSDO is still locked with all this snow coming down.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-maine-gpsdo.mp3'),
      },
      'verify-gpsdo-weather-quiz': {
        text: `
        <p>
          Right. The falling snow barely touches either band. It's the ice loading our feed that's killing the link. The GPS antenna is a sealed patch under a cover called a radome, so it has no feed to load, and the GPSDO stays locked.
        </p>
        <p>
          Now let's point the Maine antenna. Open the ACU Control tab.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-gpsdo-weather-quiz.mp3'),
      },

      // ============================================================
      // MAINE ANTENNA
      // ============================================================
      'navigate-acu-maine': {
        text: `
        <p>
          Click PROGRAM, select TIDEMARK-1 as the target and press Move to Target. The system calculates the pointing angles for Maine's location and slews the antenna.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-navigate-acu-maine.mp3'),
      },
      'configure-maine-antenna': {
        text: `
        <p>
          Antenna's on TIDEMARK-1 from Maine. Good. Catherine just called - she's almost at the station.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-configure-maine-antenna.mp3'),
      },

      // ============================================================
      // MAINE LNB
      // ============================================================
      'navigate-rx-maine-lnb': {
        text: `
        <p>
          Antenna's settled on the bird, so let's get the receive chain configured. Power on the LNB and set it to match Vermont - LO 5,250 MHz, gain 65 dB. Check Vermont's LNB panel if you don't believe me.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-navigate-rx-maine-lnb.mp3'),
      },
      'configure-maine-lnb': {
        text: `
        <p>
          LNB's powered and settled. Noise temperature's down under 100 K and LOCK is green - now we can trust the receive path.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-configure-maine-lnb.mp3'),
      },
      'verify-lnb-config-quiz': {
        text: `
        <p>
          Exactly. The same LO gives the same IF, so everything downstream is identical between the two sites, and that means fewer mistakes.
        </p>
        <p>
          Now let's confirm we're actually seeing the satellite. Set the spectrum analyzer to center frequency 1,074.5 MHz, span 0.002 MHz, Min Amp -100 dBm and Max Amp -30 dBm. Leave RBW on Auto, because at 1 MHz of RBW the beacon hides in the noise. RBW is the analyzer's filter width.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-lnb-config-quiz.mp3'),
      },

      // ============================================================
      // MAINE SPECTRUM ANALYZER / BEACON
      // ============================================================
      'configure-speca-maine': {
        text: `
        <p>
          Good. Now look for the beacon - with RBW on Auto it should be a clean spike at center, somewhere around -60 to -55 dBm. That's your proof the antenna is pointed correctly and the receive chain is working.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-configure-speca-maine.mp3'),
      },
      'verify-beacon-maine': {
        text: `
        <p>
          There's the beacon, a clean spike at a good level. That tells us the receive path is working.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-beacon-maine.mp3'),
      },
      'verify-beacon-reason-quiz': {
        text: `
        <p>
          Right. The beacon doesn't just prove the pointing. It proves the whole chain. I've seen operators trust program-track blindly and waste an hour because a cable was loose. Trust but verify.
        </p>
        <p>
          Now configure the receiver modem to match Vermont: 1,532 MHz, 36 MHz bandwidth, QPSK, and FEC 3/4, which is the error-correction rate.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-beacon-reason-quiz.mp3'),
      },

      // ============================================================
      // MAINE RX MODEM
      // ============================================================
      'configure-maine-rx-modem': {
        text: `
        <p>
          That's the receiver set up, and the LOCK badge should come up in a second. First, a quick question about why those settings have to match Vermont's.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-configure-maine-rx-modem.mp3'),
      },
      'verify-modem-match-quiz': {
        text: `
        <p>
          Right. The satellite transmits what it transmits. Our job is to configure the modem to receive it correctly. Mismatch any parameter and you get garbage.
        </p>
        <p>
          Watch for lock and check the C/N ratio. We need at least 10 dB before we can safely hand over.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-modem-match-quiz.mp3'),
      },

      // ============================================================
      // MAINE RX LOCK
      // ============================================================
      'verify-maine-lock': {
        text: `
        <p>
          We have lock, and the C/N looks solid. Maine's seeing a cleaner signal than Vermont right now, because it has clear skies.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-maine-lock.mp3'),
      },
      'verify-lock-quality-quiz': {
        text: `
        <p>
          Right. Lock without margin is asking for trouble, because the next fade would drop it. 10 dB gives us headroom, so even if Maine's weather changes later, we've got a buffer.
        </p>
        <p>
          The receive side is ready, so now for the transmitter. Open the TX Chain tab.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-lock-quality-quiz.mp3'),
      },

      // ============================================================
      // MAINE TX MODEM
      // ============================================================
      'navigate-tx-maine': {
        text: `
        <p>
          Configure the transmitter modem to match Vermont - 1,057 MHz, -7 dBm, 36 MHz bandwidth, QPSK, FEC 3/4. Then enable transmission.
        </p>
        <p>
          The handover process will handle the BUC and HPA automatically - you just need to get the modem configured and enabled.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-navigate-tx-maine.mp3'),
      },
      'configure-maine-tx-modem': {
        text: `
        <p>
          Maine's transmitter is ready, so now for the handover itself.
        </p>
        <p>
          Select TIDEMARK-1 in the asset tree to open its satellite page, because that's where the traffic control is.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-configure-maine-tx-modem.mp3'),
      },

      // ============================================================
      // HANDOVER EXECUTION
      // ============================================================
      'navigate-dashboard-handover': {
        text: `
        <p>
          Before you hit the button, make sure you understand what's about to happen.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-navigate-dashboard-handover.mp3'),
      },
      'understand-handover-quiz': {
        text: `
        <p>
          Right. The system coordinates everything, so Maine's uplink comes up as Vermont's goes down. That means no dual uplink, no interference, and no interruption for the customers.
        </p>
        <p>
          Now execute the handover, and watch both sites while it happens.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-understand-handover-quiz.mp3'),
      },
      'execute-handover': {
        text: `
        <p>
          Traffic's on Maine now, and Vermont's transmitter is off. Clean handover. That's how it's supposed to work.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-execute-handover.mp3'),
      },
      'verify-handover-success-quiz': {
        text: `
        <p>
          Perfect. Maine's active, Vermont's transmitter is disabled, and the customers never noticed. That's a textbook weather handover.
        </p>
        <p>
          There's one more job. Stow Vermont's antenna to protect it from the storm, which parks it out of harm's way. Switch back to Vermont Ground Station in the asset tree.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-handover-success-quiz.mp3'),
      },

      // ============================================================
      // STOW VERMONT
      // ============================================================
      'switch-to-vermont-stow': {
        text: `
        <p>
          Good. Open the ACU Control tab so we can stow the antenna.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-switch-to-vermont-stow.mp3'),
      },
      'navigate-acu-vt01-stow': {
        text: `
        <p>
          Click STOW, then APPLY. That points the antenna straight up, at 90 degrees elevation, which turns the face of the dish out of the wind so the load on the pedestal and drives drops to a minimum. A dish facing up will still collect snow, so leave the feed heater on.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-navigate-acu-vt01-stow.mp3'),
      },
      'stow-vermont-antenna': {
        text: `
        <p>
          The antenna's stowed, straight up at 90 degrees. Good. Now tell me why that position protects it.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-stow-vermont-antenna.mp3'),
      },
      'verify-stow-quiz': {
        text: `
        <p>
          Maine is carrying the TIDEMARK-1 traffic now, and Vermont stays in standby until the weather clears.
        </p>
        <p>
          That leaves documentation before we're done. Every handover event gets logged, even routine weather ones. Open the Ops Log in the station sidebar and type up when the snow started hurting the link, when the handover finished, which satellite it was, and that the traffic went from Vermont to Maine.
        </p>
        `,
        character: Character.CHARLIE_BROOKS,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-verify-stow-quiz.mp3'),
      },
      'document-handover-event': {
        text: `
        <p>
          Hey, it's Catherine again. I've got things under control here - good C/N, clean traffic flow, no warnings on the board. You did good work getting us set up.
        </p>
        <p>
          I'll keep an eye on the link and coordinate with you when the storm clears so we can bring Vermont back online. Weather service says the worst should pass in a couple of hours.
        </p>
        <p>
          Stay safe over there. And nice job on the handover. Maine has the traffic and Vermont's transmitter is off, exactly what we want to see.
        </p>
        `,
        character: Character.CATHERINE_VEGA,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-document-handover-event.mp3'),
      },
    },
    objectivesOnStart: {
      // Phase 29 D18 (nats-r4-s03-F1): Catherine introduces herself and says
      // she checked the pointing BEFORE her quiz asks why she checked it
      'catherine-look-angles': {
        text: `
        <p>
          Hey, it's Catherine. Just got to the station - roads are fine up here, clear skies. I saw the antenna moving when I pulled in.
        </p>
        <p>
          I did a quick sanity check that you weren't inputting the same az/el for ME-02 that you were using at VT-01. We had a new guy mess that up a few months ago - spent twenty minutes troubleshooting before someone noticed he'd copied Vermont's angles. Program-track was the right call.
        </p>
        `,
        character: Character.CATHERINE_VEGA,
        emotion: Emotion.NEUTRAL,
        audioUrl: getAssetUrl('/assets/campaigns/nats/3/obj-catherine-look-angles.mp3'),
      },
    },
  },
};
