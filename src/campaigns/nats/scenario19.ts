import { createRfFrontEnd } from '@app/campaigns/rf-front-end-factory';
import { Character, Emotion } from '@app/modal/character-enum';
import type { Objective } from '@app/objectives/objective-types';
import type { ScenarioData } from '@app/ScenarioData';
import type { dB, dBm, FECType, Hertz, IfFrequency, MHz, ModulationType } from '@app/types';
import { getAssetUrl } from '@app/utils/asset-url';
import { vermontGroundStation } from './ground-stations';
import { aurora7Satellite, tidemark1Satellite } from './satellites';

/**
 * NATS Level 19: "Train the New Hire"
 *
 * Phase: Crisis Operations (Phase 3, Scenario 3 of 8)
 * Time Pressure: None - teaching is the work
 * Calculation Required: YES - the card's numbers must be derived correctly
 * New Mechanic: the Working Document panel. Each teaching quiz carries a
 *   params.documentLine; correct answers append to the in-game quick-reference
 *   card the player is producing. The deliverable is visible and reviewable.
 *
 * NICE Framework Alignment:
 * Tasks, each shown by a scored step:
 *   - T0153: Monitor network capacity and performance
 *   - T1411: Develop technical training curriculum and resources
 *   - T1567: Configure system hardware, software, and peripheral equipment
 *
 * Primary Codes:
 *   - K0645: Knowledge of standard operating procedures (SOPs)
 *
 * Supporting Codes:
 *   - S0421: Skill in operating network equipment
 *   - K0773: Knowledge of telecommunications principles and practices
 *
 * Premise: Dana wants a one-page AURORA-7 acquisition/track quick-reference
 * card for an incoming new hire - written by someone who flies the procedure,
 * not copied from a vendor manual. The player performs the live procedure
 * end-to-end and, at each step, chooses which callout, formula, or
 * common-mistake warning belongs on the card. Correct choices build the card
 * in the Working Document panel.
 *
 * The deeper lesson: executing a procedure and knowing which three of its
 * fifty steps a new operator will get wrong are different skills. This is the
 * campaign's mentoring beat - the player must articulate the WHY.
 *
 * Tone: Reflective-operational. Dana intro + acknowledgment only (3 clips).
 * All quizzes SYSTEM. The new hire never appears on screen.
 */

export const scenario19Data: ScenarioData = {
  id: 'nats-scenario19',
  prerequisiteScenarioIds: ['nats-scenario18'],
  url: 'nats/scenarios/nats-scenario19',
  imageUrl: 'nats/19/card.webp',
  number: 19,
  title: 'Train the New Hire',
  subtitle: 'Producing the Quick-Reference Card',
  duration: '30-35 min',
  difficulty: 'intermediate',
  missionType: 'Knowledge Transfer',
  description: `A new hire starts ground school next month, and Dana wants a one-page quick-reference card for the AURORA-7 acquisition and step-track procedure, written by someone who actually flies it.<br><br>You'll run the procedure live this afternoon. At each step you choose the one callout, formula or warning that belongs on the card, and the card builds in the Working Document panel as you work. At the end it goes to a new operator, and for them it may be the only thing between a clean acquisition and a lost afternoon.<br><br>Anyone can execute a procedure. Teaching it means knowing which mistakes are waiting for the person who comes after you.`,
  equipment: ['9-meter C-band Antenna', 'RF Front End', 'Spectrum Analyzer', 'RX/TX Modems', 'Working Document panel (the card)'],
  timeLimitSeconds: 35 * 60,
  settings: {
    isSync: true,
    // Brief: Wednesday 1300 local
    scenarioStartDate: '2026-03-04',
    scenarioStartWallTime: '13:00:00',
    groundStations: [
      {
        // RX modem 1 starts on the TIDEMARK-1 default (1532 / 36 MHz): the
        // player retunes it to AURORA-7 in 'Prove the Link' instead of finding
        // it pre-tuned and locked (nats-s19-F4)
        ...vermontGroundStation,
        // The analyzer starts wide on the TIDEMARK-1 carrier IF, so 'Fly It:
        // Find the Beacon' is the player's retune and narrowing, not a
        // pre-set screen (phase 27, r2-s19). The window holds a carrier's
        // density (~-55 dBm in 100 kHz) and, once narrowed, the AURORA-7
        // beacon (~-80 dBm) over its ~-113 dBm floor
        //
        // Off the air (phase 27): VT-01's TIDEMARK-1 traffic is on ME-02 this
        // afternoon, so nothing is keyed while the dish leaves TIDEMARK-1.
        // The TX chain is staged for AURORA-7 (BUC LO 7500, modem 1447 MHz /
        // 24 MHz) and the player brings it up after acquisition: with the
        // C1 stand-ins gone, the AURORA-7 carrier the RX modem locks to is
        // VT-01's own uplink (S10 ledger: ~10 dB C/N at 10 dB back-off).
        rfFrontEnds: [
          createRfFrontEnd(vermontGroundStation.rfFrontEnds[0], {
            buc: {
              isPowered: true,
              isMuted: true,
              isLoopback: false,
              loFrequency: 7500 as MHz,
              isExtRefLocked: true,
              gain: 23 as dB,
            },
            hpa: {
              isPowered: true,
              isHpaEnabled: false,
              isHpaSwitchEnabled: false,
              backOff: 10,
            },
          }),
        ],
        transmitters: [
          {
            ...vermontGroundStation.transmitters[0],
            activeModem: 1,
            modems: [
              {
                ...vermontGroundStation.transmitters[0].modems[0],
                isTransmitting: false,
                isTransmittingSwitchUp: false,
                ifSignal: {
                  ...vermontGroundStation.transmitters[0].modems[0].ifSignal,
                  signalId: 'AURORA-7-Uplink',
                  noradId: 28899,
                  frequency: 1447e6 as IfFrequency, // 7500 - 6053
                  bandwidth: 24e6 as Hertz,
                  modulation: 'QPSK' as ModulationType,
                  fec: '3/4' as FECType,
                  power: -7 as dBm,
                },
              },
            ],
          },
        ],
        spectrumAnalyzers: [
          {
            ...vermontGroundStation.spectrumAnalyzers[0],
            centerFrequency: 1532e6 as Hertz,
            span: 50e6 as Hertz,
            rbw: null,
            referenceLevel: -30 as dBm,
            minAmplitude: -120 as dBm,
            maxAmplitude: -30 as dBm,
          },
        ],
      },
    ],
    satellites: [aurora7Satellite, tidemark1Satellite],
    workingDocument: {
      title: 'AURORA-7 Quick-Reference Card',
      description: 'Console copy for the incoming new hire - built live during the procedure run.',
    },
    missionBriefUrl: 'https://docs.signalrange.space/campaign-1/scenario-19?content-only=true&dark=true',
    isExtraSatellitesVisible: true,
  },
  objectives: [
    // ============================================================
    // MISSION PREPARATION
    // ============================================================
    {
      id: 'review-mission-brief',
      nice: ['K0645'],
      title: 'Review the Assignment',
      description: "Open the mission brief. Today's deliverable is a document, and you build it by flying the procedure.",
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
          description: 'Accept the Assignment',
          params: {
            character: Character.SYSTEM,
            question: 'Ready to fly the AURORA-7 procedure and build the card as you go?',
            options: ['Ready - procedure live, card building in the Working Document panel.'],
            reviewHint: "Review the card's intended audience and the procedure you will validate.",
            correctIndex: 0,
            explanation: "Every teaching choice you make is added to the card, so choose as if the reader's first solo shift depends on it.",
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
    {
      id: 'card-scope-quiz',
      nice: ['T1411'],
      title: "Set the Card's Scope",
      description: 'Decide what kind of document this is before writing a line of it.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['select-vermont-station'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Scope Decision',
          params: {
            character: Character.SYSTEM,
            question: 'What is a quick-reference card, as opposed to the SOP (the standard operating procedure) it accompanies?',
            options: [
              'The numbers needed under pressure plus the highest-base-rate local mistakes - one page; the procedure stays in the SOP',
              'Every SOP step condensed into smaller type - one page; the reader never has to open the SOP itself',
              'The vendor datasheet values for the AURORA-7 chain - one page; the procedure stays in the SOP',
              'The first-month training syllabus as a checklist - one page, taped to the console; the SOP is retired once it is learned',
            ],
            reviewHint: 'Compare what a trained operator needs at the console with what the full procedure covers.',
            correctIndex: 0,
            explanation:
              "Selection is the work. Everything on the card competes for attention during a real acquisition, so a line that doesn't earn its place costs the reader time when they can least afford it. The card is a pressure kit taped to the console. It isn't a condensed SOP, a datasheet or a syllabus.",
            pointPenalty: 5,
            documentSection: 'Header',
            documentLine: 'AURORA-7 ACQUIRE & TRACK - console copy | Audience: first-solo operator | The SOP is the procedure; this card is the pressure kit',
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 1: ACQUIRE (and teach the acquisition)
    // ============================================================
    {
      id: 'repoint-to-aurora',
      nice: ['S0421', 'K1032'],
      title: 'Fly It: Acquire AURORA-7',
      description: 'In ACU Control, retarget program-track to AURORA-7 (NORAD 28899) and let the dish slew and lock on. This is the live half of the lesson.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['card-scope-quiz'],
      timeLimitSeconds: 4 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'tab-active',
          hidden: true,
          description: 'ACU Control Open',
          params: { tab: 'acu-control' },
          mustMaintain: true,
        },
        // No separate Program-Track row: the dish is already in program-track
        // on TIDEMARK-1, so it ticked before the player acted (s19-F4). Lock
        // on AURORA-7 needs the retarget and the slew.
        {
          type: 'antenna-locked',
          description: 'Locked on AURORA-7',
          params: { noradId: 28899 },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'acquire-callout-quiz',
      nice: ['T1411', 'K1032'],
      title: 'Card Line: Acquisition',
      description: 'You just acquired the bird. Which callout belongs on the card for this step?',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['repoint-to-aurora'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Acquisition Callout',
          params: {
            character: Character.SYSTEM,
            question: 'Which line teaches the acquisition step best?',
            options: [
              'Program-track FIRST - it puts you inside beacon capture range. Nominal Az 190, El 32, but the bird rides a ±3° figure-8',
              'Step-track FIRST - it hunts the beacon from any starting point. Nominal Az 190, El 32, and the figure-8 takes care of itself',
              'Manual FIRST - slew to nominal and wait for the beacon to appear. Nominal Az 190, El 32, and the bird holds within ±3° of it',
              'Program-track FIRST - it follows the standard acquisition procedure. Nominal Az 190, El 32, launched over nineteen years ago',
            ],
            reviewHint: 'Check which instructions give a usable control, target and observable result.',
            correctIndex: 0,
            explanation: `The right line gives the numbers plus the why. "Use the standard procedure" teaches nothing, and trivia about launch dates costs card space the reader pays for at 2 AM. Step-track can't start without a beacon in capture range, and a manual park loses a bird that wanders ±3°.`,
            pointPenalty: 5,
            documentSection: 'Acquire',
            documentLine: 'Program-track FIRST - puts you inside beacon capture range. Nominal Az 190 / El 32, bird rides a ±3° figure-8',
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'tune-beacon',
      nice: ['S0421', 'K0773'],
      title: 'Fly It: Find the Beacon',
      description:
        'In RX Analysis, center the spectrum analyzer on the AURORA-7 beacon IF you work out from the LO, set a narrow span of about 2 kHz, and confirm you can see the beacon.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['acquire-callout-quiz'],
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
          description: 'Spectrum at 1085 MHz IF',
          params: {
            centerFrequency: 1085e6,
            centerFrequencyTolerance: 1e6,
          },
          mustMaintain: true,
        },
        {
          // The card's own advice: a weak CW line needs a narrow span
          type: 'speca-span-set',
          description: 'Narrow Span (≤ 10 kHz)',
          params: { span: 2e3, spanTolerance: 8e3 },
          mustMaintain: true,
        },
        {
          type: 'signal-detected',
          description: 'AURORA-7 Beacon Detected',
          params: {
            signalId: 'AURORA-7-Beacon',
            minPower: -100 as dBm,
          },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'beacon-formula-quiz',
      nice: ['T1411', 'K0773'],
      title: 'Card Line: the Beacon Number',
      description: 'The beacon is on your screen. Put the number on the card the way the reader needs it.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['tune-beacon'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Beacon Callout',
          params: {
            character: Character.SYSTEM,
            question: 'Which beacon line belongs on the card?',
            options: [
              'Beacon IF = LO − RF = 5250 − 4165 = 1085 MHz. Weak CW (aging bird) - use a narrow span, ~2 kHz',
              'Beacon IF = LO − RF = 6080 − 4165 = 1915 MHz. Weak CW (aging bird) - use a narrow span, ~2 kHz',
              'Beacon IF = LO − RF = 5250 − 4165 = 1085 MHz. Weak CW (aging bird) - use a wide span, ~24 MHz',
              'Beacon IF = |LO − RF| per the SOP values, currently 1085 MHz. Weak CW (aging bird) - use a narrow span, ~2 kHz',
            ],
            reviewHint: 'Compare the tuning value, units and expected indication with your acquisition readings.',
            correctIndex: 0,
            explanation: `The right line gives the formula with the worked numbers, plus the trap. A bare "1085" breaks the day the LO changes, and a bare formula is slow to use at 2 AM. CW means continuous wave, a steady unmodulated tone, and a weak one needs a narrow span. The 6080 option is the Maine LO, and a 24 MHz span buries a CW line in the noise.`,
            pointPenalty: 5,
            documentSection: 'Acquire',
            documentLine: 'Beacon IF = LO − RF = 5250 − 4165 = 1085 MHz. Weak CW - use ~2 kHz span',
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'mistake-lo-quiz',
      nice: ['K0645', 'T1411'],
      title: 'Card Line: First Watch-Out',
      description: "Pick the highest-value warning for the acquisition phase from the station's actual history.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['beacon-formula-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Watch-Out Selection',
          params: {
            character: Character.SYSTEM,
            question: 'Station history lists five past mistakes. Which acquisition-phase warning earns card space?',
            options: [
              'Beacon "missing" at 1085? Check the LNB LO = 5250 - an operator fresh from Maine duty once hunted a healthy beacon for an hour',
              'Beacon "missing" at 1085? Check the analyzer is powered on - a dark screen has fooled more than one operator at the end of a shift',
              'Beacon "missing" at 1085? Remember AURORA-7 is the oldest bird - its beacon runs weaker than the TIDEMARK beacons and is easy to miss',
              'Beacon "missing" at 1085? Check the dish is powered and out of stow - nothing reaches the feed until the drives are up',
            ],
            reviewHint: 'Review the recorded errors for frequency and severity at this stage of acquisition.',
            correctIndex: 0,
            explanation:
              "It actually happened here, it costs an hour, and the check takes five seconds. That ratio, the cost of the mistake over the cost of the check, is what earns a warning its card space. The LO was still at Maine's 6080 default. A dark analyzer is obvious the moment you look at it, and a stowed dish would have stopped the acquisition step before this one. A weaker beacon is a fact, not a mistake.",
            pointPenalty: 5,
            documentSection: 'Watch Out',
            documentLine: 'Beacon "missing"? Verify LNB LO = 5250 - the Maine default (6080) bites cross-site operators',
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 2: TRACK (and teach the tracking)
    // ============================================================
    {
      id: 'enable-step-track',
      nice: ['S0421', 'K1032'],
      title: 'Fly It: Engage Step-Track',
      description: 'In ACU Control, switch the antenna to step-track on the acquired beacon. This is the half of the procedure the card is really for.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['mistake-lo-quiz'],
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
          description: 'Step-Track Engaged',
          params: { trackingMode: 'step-track' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'step-track-rule-quiz',
      nice: ['T1411', 'K1032'],
      title: 'Card Line: the Engagement Rule',
      description: 'Capture the step-track rule that prevents the most common engagement error.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['enable-step-track'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Engagement Rule',
          params: {
            character: Character.SYSTEM,
            question: 'Which step-track line goes on the card?',
            options: [
              'Step-track RIDES program-track - engage it on an acquired beacon, never from MANUAL (the loop needs a beacon to optimize)',
              'Step-track REPLACES program-track - engage it as soon as the dish is powered, from any mode (the loop finds the beacon itself)',
              'Step-track FOLLOWS the ephemeris - engage it before acquisition whenever AURORA-7 is the target (the loop pre-positions the dish)',
              'Step-track NEEDS manual first - park on nominal Az 190 / El 32, then engage from MANUAL (the loop optimizes from a still start)',
            ],
            reviewHint: 'Check the sequence of prerequisites, action and confirmation in the tracking procedure.',
            correctIndex: 0,
            explanation:
              "The right line gives the rule plus the reason, which keeps a new operator from repeating the mistake: a new hire here once engaged step-track from manual with no beacon in range and watched the dish wander. The loop has no search and no ephemeris (the satellite's predicted-position data), so it can only optimize a beacon it can already see.",
            pointPenalty: 5,
            documentSection: 'Track',
            documentLine: 'Step-track RIDES program-track - engage on an acquired beacon, never from MANUAL',
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'hold-beacon',
      nice: ['T0153', 'K1032'],
      title: 'Fly It: Hold the Figure-8',
      description:
        'Stay on ACU Control for 20 seconds and keep the beacon lock while the bird wanders. You don\'t need to touch anything; watch what "healthy" looks like so you can describe it.',
      groundStation: 'VT-01',
      // A watch: the lock is meant to be there already
      intent: 'confirm',
      prerequisiteObjectiveIds: ['step-track-rule-quiz'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          // B3: the 20 s accrue only while the player is watching ACU Control
          type: 'tab-active',
          hidden: true,
          description: 'ACU Control Open',
          params: { tab: 'acu-control' },
          mustMaintain: true,
        },
        {
          type: 'antenna-beacon-locked',
          description: 'Beacon Lock Held',
          mustMaintain: true,
          maintainDuration: 20,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'healthy-track-quiz',
      nice: ['T1411'],
      title: 'Card Line: What Healthy Looks Like',
      description: "Describe what a working step-track looks like, so the reader can recognize it and notice when it's missing.",
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['hold-beacon'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Healthy Picture',
          params: {
            character: Character.SYSTEM,
            question: 'Which description of a healthy step-track belongs on the card?',
            options: [
              'Healthy = beacon C/N steady at its peak while Az/El wander the figure-8. Moving dish + flat C/N is the loop WORKING',
              'Healthy = Az/El frozen on nominal 190 / 32 while beacon C/N rides the figure-8. Still dish + moving C/N is the loop WORKING',
              'Healthy = beacon C/N climbing steadily as Az/El converge on the peak. Slowing dish + rising C/N is the loop WORKING',
              'Healthy = step-track LED lit and Az/El matching the ephemeris exactly. Matched dish + any C/N is the loop WORKING',
            ],
            reviewHint: 'Compare the live beacon and pointing indications over several corrections.',
            correctIndex: 0,
            explanation: `The counterintuitive part is the lesson: motion is health. A new operator who expects a still dish will "fix" a working loop, and this line stops them. A still dish on a bird that traces a figure-8 means the loop isn't following it, and the LED only says the mode is selected.`,
            pointPenalty: 5,
            documentSection: 'Track',
            documentLine: 'Healthy = C/N steady at peak while Az/El wander the figure-8. Moving dish + flat C/N = loop WORKING',
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'mistake-chase-quiz',
      nice: ['K0645', 'T1411'],
      title: 'Card Line: Second Watch-Out',
      description: 'Pick the tracking warning for the mistake operators here make most often.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['healthy-track-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Watch-Out Selection',
          params: {
            character: Character.SYSTEM,
            question: 'Which tracking warning earns the card space?',
            options: [
              'C/N sagging mid-track? Verify step-track is still ON before touching the axes - hand-chasing the figure-8 is a losing game',
              'C/N sagging mid-track? Nudge the axes toward the peak before the loop loses it - step-track recovers faster from a good start',
              'C/N sagging mid-track? Leave the step-track parameters alone until engineering clears it - the loop is tuned per axis',
              'C/N sagging mid-track? Narrow the span before judging the carrier - the AURORA-7 transponder is narrower than TIDEMARK',
            ],
            reviewHint: 'Look for the documented mistake most likely to undermine a good track.',
            correctIndex: 0,
            explanation: `This is the local base rate again. The chase mistake has really happened (an operator here hand-chased the figure-8 for twenty minutes), the check is cheap (is the loop on?), and the failure is expensive (losing the beacon entirely). Nudging the axes under a live loop fights it, and the other two options aren't tracking faults at all.`,
            pointPenalty: 5,
            documentSection: 'Watch Out',
            documentLine: 'C/N sagging? Check step-track is ON before touching axes - never hand-chase the figure-8',
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 3: VERIFY (and teach the proof chain)
    // ============================================================
    {
      id: 'key-aurora-uplink',
      nice: ['S0421'],
      title: 'Fly It: Bring the Uplink Up',
      description:
        'In the TX Chain tab, the transmit chain is already staged for AURORA-7 (BUC LO 7500 MHz, TX modem 1447 MHz at 24 MHz bandwidth) but is off the air. With the dish tracking the beacon, bring it up drive first: start the TX modem transmitting, then unmute the BUC, then enable the HPA.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['mistake-chase-quiz'],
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
          type: 'tx-modem-transmitting',
          description: 'TX Modem Transmitting',
          mustMaintain: true,
        },
        {
          type: 'buc-unmuted',
          description: 'BUC Unmuted',
          mustMaintain: true,
        },
        {
          type: 'hpa-enabled',
          description: 'HPA Enabled',
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-receiver',
      nice: ['T0153', 'S0421', 'T1567'],
      title: 'Fly It: Prove the Link',
      description:
        'In RX Analysis, tune receiver modem 1 to the AURORA-7 carrier (1422 MHz IF, 24 MHz bandwidth) and click Apply. Then confirm the receiver is locked with C/N of at least 8 dB. The carrier is your own uplink coming back down through AURORA-7, and this is the proof chain the card must teach.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['key-aurora-uplink'],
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
          type: 'rx-modem-frequency-set',
          description: 'RX Modem at 1422 MHz IF',
          params: { modemNumber: 1, frequency: 1422e6, frequencyTolerance: 0.5e6 },
          mustMaintain: true,
        },
        {
          type: 'rx-modem-bandwidth-set',
          description: 'RX Modem Bandwidth 24 MHz',
          params: { modemNumber: 1, bandwidth: 24e6, bandwidthTolerance: 1e6 },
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
          description: 'C/N ≥ 8 dB',
          params: { minCNRatio: 8, requiresObservation: true, observationTab: 'rx-analysis' },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'verify-chain-quiz',
      nice: ['T1411', 'K0773'],
      title: 'Card Line: the Proof Chain',
      description: 'Reduce link verification to the minimum chain that actually proves it.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-receiver'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Proof Chain',
          params: {
            character: Character.SYSTEM,
            question: 'Which verification line belongs on the card?',
            options: [
              'Proof chain, in order: beacon at 1085 (pointing + LO) → RX locked at 1422 / 24 MHz (carrier) → C/N ≥ 8 dB (margin)',
              'Proof chain, in order: C/N ≥ 8 dB (margin) → RX locked at 1422 / 24 MHz (carrier) → beacon at 1085 (pointing + LO)',
              'Proof chain, in order: dashboard green (link) → RX locked at 1422 / 24 MHz (carrier) → link budget matches design (margin)',
              'Proof chain, in order: beacon at 1085 (pointing + LO) → RX locked at 1447 / 24 MHz (carrier) → C/N ≥ 8 dB (margin)',
            ],
            reviewHint: 'Check which readings demonstrate usable service beyond the beacon.',
            correctIndex: 0,
            explanation: `The right line is ordered, numeric, and says what each check proves. It's the rule from your first qualified shifts (the beacon proves RF, lock proves data, margin proves durability) compressed into one card line. Each link proves something the others don't, and the order matters, because there's no margin without lock and no lock without pointing. 1447 is the TX IF, not the receive carrier, and a green dashboard proves nothing by itself.`,
            pointPenalty: 5,
            documentSection: 'Verify',
            documentLine: 'Proof chain: beacon 1085 (pointing+LO) → RX locked 1422 / 24 MHz (carrier) → C/N ≥ 8 (margin)',
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'mistake-span-quiz',
      nice: ['K0773', 'T1411'],
      title: 'Card Line: Third Watch-Out',
      description: 'One more warning slot. Spend it on the verification-phase trap.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['verify-chain-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Watch-Out Selection',
          params: {
            character: Character.SYSTEM,
            question: 'Which verification warning earns the last slot on the card?',
            options: [
              'Carrier "gone" but beacon fine? Widen the span - a 24 MHz carrier is invisible at the 2 kHz span you used for the beacon',
              'Carrier "gone" but beacon fine? Check Max Amp / Min Amp - a 24 MHz carrier hides under a window set for a narrow CW beacon line',
              'Carrier "gone" but beacon fine? Check the operations bulletin - AURORA-7 is near retirement and its transponder may be off',
              'Carrier "gone" but beacon fine? Re-acquire in program-track - the dish has drifted off the transponder beam but not the beacon',
            ],
            reviewHint: 'Review the past verification errors and how an operator could detect them immediately.',
            correctIndex: 0,
            explanation: `The span trap follows from the card's own beacon advice ("use a 2 kHz span"), and a good card warns about the mistakes its own instructions set up. An operator here once declared an outage over it. The beacon and carrier ride the same beam, so pointing is already proven, and Max Amp / Min Amp move the display window, not the carrier.`,
            pointPenalty: 5,
            documentSection: 'Watch Out',
            documentLine: 'Carrier "gone" but beacon fine? WIDEN THE SPAN - 24 MHz won\'t show at the beacon\'s 2 kHz',
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'tx-numbers-quiz',
      nice: ['T1411', 'K0773'],
      title: 'Card Line: the TX Number',
      description: 'You keyed the AURORA-7 uplink today. Put its number on the card with the trap that goes with it.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['mistake-span-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'TX Card Line',
          params: {
            character: Character.SYSTEM,
            question: 'Which transmit-side line belongs on the card?',
            options: [
              "TX IF = BUC LO − uplink RF = 7500 − 6053 = 1447 MHz. AURORA's chain uses BUC LO 7500 - NOT the TIDEMARK 7000",
              "TX IF = BUC LO − uplink RF = 7000 − 6053 = 947 MHz. AURORA's chain uses BUC LO 7000 - the same as the TIDEMARK chain",
              "TX IF = uplink RF − LNB LO = 6053 − 5250 = 803 MHz. AURORA's chain uses the one LO 5250 - the same on both sides",
              "TX IF = 1447 MHz per the transmit SOP. AURORA's chain uses its own BUC LO - see the separate transmit procedure for the value",
            ],
            reviewHint: 'Check the transmit authorization boundary and the safe state in the SOP.',
            correctIndex: 0,
            explanation:
              'The worked formula carries both the number and the trap in one line. Mixing up 7500 and 7000 has burned a real operator here, leaving the carrier 500 MHz off. The LNB LO belongs to the receive chain, and a bare number with no working breaks the day the LO changes.',
            pointPenalty: 5,
            documentSection: 'Numbers',
            documentLine: 'TX IF = 7500 − 6053 = 1447 MHz. AURORA BUC LO is 7500 - NOT the TIDEMARK 7000',
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },

    // ============================================================
    // PHASE 4: EDITORIAL REVIEW AND HANDOFF
    // ============================================================
    {
      id: 'card-review-quiz',
      nice: ['T1411'],
      title: 'Editorial Review',
      description: 'Review the finished card in the Working Document panel, then explain why you left things off it.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['tx-numbers-quiz'],
      timeLimitSeconds: 3 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'The Cut List',
          params: {
            character: Character.SYSTEM,
            question: 'The card intentionally omits launch history, link-budget math, and the full SOP steps. Why is leaving things OFF the card a teaching decision?',
            options: [
              "Card space is the reader's attention under pressure - every line they scan past is time lost on a degraded link",
              'Card space is a printing budget - every extra line pushes the card past one page and onto a second sheet',
              'Card space is not the question - the omitted material lives in the SOP, so the card was simply finished when the run ended',
              'Card space is a security boundary - launch history and link-budget math are restricted to engineering distribution',
            ],
            reviewHint: 'Consider the time available to find a critical instruction while operating the console.',
            correctIndex: 0,
            explanation:
              "Dana's test for the card is whether she'd tape it to a console herself. Editing is what separates a reference from a reprinted manual. The card earns trust by holding only what earns its place, and the omitted material is neither restricted nor an afterthought.",
            pointPenalty: 5,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'log-handoff',
      nice: ['K0645'],
      title: 'Hand Off the Card',
      description: 'Choose the log entry that records the finished card for Dana.',
      groundStation: 'VT-01',
      prerequisiteObjectiveIds: ['card-review-quiz'],
      timeLimitSeconds: 2 * 60,
      timerStartTrigger: 'on-activate',
      conditions: [
        {
          type: 'status-check',
          description: 'Handoff Entry',
          params: {
            character: Character.SYSTEM,
            question: 'Which log entry closes the assignment?',
            options: [
              'AURORA-7 card complete - built against a live procedure run, all green; delivered to Dana for the new-hire packet',
              'AURORA-7 card drafted - values copied from the vendor manual, procedure not run; held pending engineering review',
              'AURORA-7 procedure run complete - acquire, step-track and verify all green; no anomalies, card to follow next shift',
              'AURORA-7 training card finished - built from the SOP step list, condensed to one page; delivered to Dana for ground school',
            ],
            reviewHint: 'Compare the delivered card and its validation status with the original task.',
            correctIndex: 0,
            explanation: `"Built against a live run" is the card's provenance, and it's what separates this document from the vendor manual it replaces. The card has Acquire, Track, Verify and Numbers sections plus three Watch-Outs from station history, and the procedure behind it was flown green today.`,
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
        <em>[Text message from Dana at 12:55]</em>
      </p>
      <p>
        "New hire starts ground school next month. I want a one-page quick-reference card for AURORA-7 acquisition and step-track - written by someone who flies it, not copied from the vendor book. Run the procedure this afternoon; at each step pick the one callout that belongs on the card. It builds in the Working Document panel as you go. When you're done I want to be able to hand it to someone on day one."
      </p>
      `,
      character: Character.DANA_TORRES,
      emotion: Emotion.NEUTRAL,
      audioUrl: getAssetUrl('/assets/campaigns/nats/19/intro.mp3'),
    },
    objectives: {
      'mistake-chase-quiz': {
        text: `
        <p>
          I'm reading the card as it builds, and the Watch-Out section is right so far. Every line in it comes from something that actually happened here, and that's the difference between a warning and a superstition. Next you'll bring the uplink up, so keep going.
        </p>
        `,
        character: Character.DANA_TORRES,
        emotion: Emotion.CONFIDENT,
        audioUrl: getAssetUrl('/assets/campaigns/nats/19/obj-mistake-chase-quiz.mp3'),
      },
      'log-handoff': {
        text: `
        <p>
          This is the card I'd have wanted my first week. You flew the procedure clean, you worked the numbers instead of copying them, and each of the three warnings cost somebody here a real afternoon. It goes in the new-hire packet today, and I'm off to see whether Maine's spare BUC has moved an inch in procurement.
        </p>
        <p>
          You know the material differently now than you did when you started. That's no accident, because the last step of learning something is teaching it.
        </p>
        `,
        character: Character.DANA_TORRES,
        emotion: Emotion.HAPPY,
        audioUrl: getAssetUrl('/assets/campaigns/nats/19/obj-log-handoff.mp3'),
      },
    },
  },
};
