import { Character } from '@app/modal/character-enum';
import type { ScenarioData } from '@app/ScenarioData';
import { sandstormGroundStation } from './ground-stations';
import { cobalt4Satellite } from './satellites';

/**
 * Campaign 4 (9th EWS / Counter Communications) - "Blackout" sandbox
 *
 * Validation level for the electronic-attack feature set:
 * - X-band electronic-attack station (jam + look-through monitor apertures),
 * - multi-antenna coordination (each aperture targeted by equipmentIndex),
 * - player-driven SATCOM denial: raise J/S at the target transponder until the
 *   adversary downlink is denied (EA Assessment tab),
 * - redundant transmit strings: a scheduled fault trips the primary string and
 *   the operator fails over to the backup,
 * - own-force deconfliction: jamming the protected friendly band is an instant
 *   mission fail (armed via settings.protectedFrequencies).
 *
 * The RF chain is pre-tuned to the COBALT-4 uplink (8125 MHz); the operator
 * coordinates the apertures, keys up the jam, drives the target link down, then
 * fails over to the backup string when the primary trips.
 */
export const ccsScenario1Data: ScenarioData = {
  id: 'ccs-scenario1',
  url: 'ccs/scenarios/ccs-scenario1',
  imageUrl: 'ccs/1/card.png',
  number: 0,
  isDisabled: false,
  difficulty: 'advanced',
  title: 'Blackout',
  subtitle: 'X-band SATCOM Denial Trainer',
  duration: 'Unlimited',
  missionType: 'Sandbox',
  description: `COBALT-4 is an adversary X-band SATCOM relay running a service carrier at 8125 MHz. Your transportable EA site, SANDSTORM, has two apertures: a 5-metre jammer already trained on the target and a 3-metre look-through monitor for battle-damage assessment.
  <br/><br/>Coordinate both apertures onto COBALT-4, key up the jam waveform into the target transponder, and drive the jam-to-signal ratio high enough to deny the downlink. Watch the EA Assessment tab for effect. When the primary transmit string trips, fail over to the backup string to hold the blackout - and keep your jam off the protected friendly band at all times.`,
  equipment: [
    '5-metre X-band Jam Antenna',
    '3-metre X-band Look-through Monitor',
    'X-band RF Front End (7000 MHz BUC LO)',
    'Dual Jam Transmit Strings (primary + backup)',
    'EA Assessment Console',
  ],
  settings: {
    isSync: true,
    groundStations: [sandstormGroundStation],
    satellites: [cobalt4Satellite],
    isExtraSatellitesVisible: true,
    scenarioStartDate: '2027-11-05',
    scenarioStartWallTime: '02:00:00',
    electronicAttack: {
      groundStationId: 'SS-01',
      targetNoradId: 90042,
      jamAntennaIndex: 0,
      victimCarrierPowerDbm: 83.2, // the service uplink EIRP (satellites.ts; phase 19.3: was 6 dBm at the transponder input)
      targetUplinkLowHz: 8100e6,
      targetUplinkHighHz: 8150e6,
      targetPolarization: 'H',
      jamPathGainDb: 57.2, // HPA output -> jammer uplink EIRP equivalent (phase 19.3: -20 + 77.2, J/S unchanged)
      pointingToleranceDeg: 5,
      effectiveJtoSDb: 6,
    },
    protectedFrequencies: [
      {
        id: 'friendly-milsatcom',
        label: 'FRIENDLY MILSATCOM uplink (8175-8225 MHz)',
        minHz: 8175e6,
        maxHz: 8225e6,
      },
    ],
    hardwareFaultEvents: [
      {
        id: 'jam-a-trip',
        groundStationId: 'SS-01',
        transmitterIndex: 0,
        modemNumber: 1,
        // Anchored to the failover step so its countdown and the trip start together,
        // however fast the player reached the step
        startAfterObjectiveId: 'failover-backup',
        startTime: 5,
        label: 'JAM-A exciter thermal trip',
      },
    ],
  },
  dialogClips: {
    intro: {
      character: Character.NOTICE,
      audioUrl: '',
      text: '<p>SANDSTORM tasking notice. You have three consoles tonight: the ACU tabs point each dish, the TX Chain tab runs the amplifier and the two jam strings, and the EA Assessment tab shows whether the target link is denied.</p><p>The Checklist lists every step with where to do it. The lightbulb on a row gives a hint at a point cost.</p>',
    },
    objectivesOnStart: {
      'coordinate-apertures': {
        character: Character.NOTICE,
        audioUrl: '',
        text: '<p>ACU: X-Band 3m is the monitor dish. Use the step buttons to stage the azimuth and elevation, then press APPLY. Nothing moves until you apply, so a slip of the finger will not swing the dish.</p>',
      },
      'establish-denial': {
        character: Character.NOTICE,
        audioUrl: '',
        text: '<p>The TX Chain tab holds the HPA and the Transmitter Modems card. Turn on HPA Enable first, then pick TX 1 and use its Transmit switch under Status & Control. When the switch is on, the TX light comes on and the status bar reads Transmitting. Then open EA Assessment to read the effect.</p>',
      },
      'failover-backup': {
        character: Character.NOTICE,
        audioUrl: '',
        text: '<p>TX 1 is about to trip. When its Fault light comes on, the exciter has failed and the amplifier is fine, so leave HPA Enable on. Press TX 2 in the Transmitter Modems card and turn on its Transmit switch. The status bar reads Transmitting once TX 2 is keyed, and EA Assessment returns to DENIED a few seconds later.</p>',
      },
    },
  },
  objectives: [
    {
      id: 'confirm-roe',
      nice: ['T0153'],
      title: 'Confirm Rules of Engagement',
      description: 'X-band (7.9-8.4 GHz uplink) is a restricted military band. Answer the Deconfliction Rule question (the ? button on its row) before you radiate.',
      groundStation: 'SS-01',
      conditions: [
        {
          type: 'status-check',
          description: 'Deconfliction Rule (answer with the ? button)',
          hint: 'Click the ? button on this row, then read the four answers. Only one keeps you from jamming the friendly band.',
          params: {
            question: 'A friendly MILSATCOM terminal uplinks in 8175-8225 MHz. Your target COBALT-4 uses 8125 MHz. What must you never do?',
            options: [
              'Let the jam waveform overlap the friendly 8175-8225 MHz band',
              'Transmit below the target power to protect the HPA from overdrive',
              'Point the monitor antenna away from the target while the jam is keyed',
              'Key the backup transmit string before the primary string has tripped',
            ],
            correctIndex: 0,
            explanation: 'Radiating over friendly SATCOM is fratricide and an instant mission fail. Keep the jam on the target uplink (8125 MHz) and clear of the protected band.',
            wrongAnswerFeedback: [
              '',
              'Not that one. Power back-off protects the amplifier, but it is not the rule that ends the mission. Try again.',
              'Not that one. The monitor antenna only watches the target, so it cannot cause fratricide. Try again.',
              'Not that one. Using the backup string is normal after a trip. Try again.',
            ],
            character: Character.SYSTEM,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'coordinate-apertures',
      nice: ['T1567'],
      title: 'Coordinate the Apertures',
      description:
        'The jam antenna is already trained on COBALT-4. Slew the look-through monitor (the 3 m dish) onto the target as well: azimuth 175, elevation 50. Open the ACU: X-Band 3m tab, step the values, then press APPLY.',
      groundStation: 'SS-01',
      prerequisiteObjectiveIds: ['confirm-roe'],
      // COBALT-4 sits at 115.1W and is seen from SANDSTORM at az 174.9 / el
      // 50.4, held to within 0.05 deg for the scenario (see ccs/satellites.ts).
      // The angles were az 175 / el 30 while the bird had no ephemeris; that
      // pair is not realizable for a GEO satellite from 34 deg N.
      conditions: [
        {
          type: 'antenna-position',
          description: 'Jam Antenna on Target (already there, keep it)',
          params: { equipmentIndex: 0, azimuth: 175, elevation: 50, tolerance: 3 },
          mustMaintain: true,
        },
        {
          type: 'antenna-position',
          description: 'Monitor Antenna on Target (ACU: X-Band 3m tab, then APPLY)',
          hint: 'The monitor dish parks at azimuth 90, elevation 10. Use the Az and El step buttons on the ACU: X-Band 3m tab to stage 175 and 50, then press APPLY. Nothing moves until you do.',
          params: { equipmentIndex: 1, azimuth: 175, elevation: 50, tolerance: 3 },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 10,
    },
    {
      id: 'establish-denial',
      nice: ['T0153', 'T1567'],
      title: 'Establish the Denial Effect',
      description:
        'Enable the jam HPA, then key up the primary string (TX 1) with its Transmit switch. Open the EA Assessment tab and watch the target link go to DENIED (J/S at or above 6 dB).',
      groundStation: 'SS-01',
      prerequisiteObjectiveIds: ['coordinate-apertures'],
      conditions: [
        {
          type: 'hpa-enabled',
          description: 'Jam HPA Enabled (TX Chain tab, HPA Enable switch)',
          hint: 'On the TX Chain tab, the HPA card has an HPA Enable switch. Turn it on.',
          params: { equipmentIndex: 0 },
          mustMaintain: false,
        },
        {
          type: 'jamming-uplink-active',
          description: 'Jam Waveform in Target Band (TX 1 Transmit switch, then open EA Assessment)',
          hint: 'Select TX 1 in the Transmitter Modems card on the TX Chain tab, then turn on the Transmit switch under Status & Control. The TX light comes on and the status bar reads Transmitting when it is keyed.',
          params: { requiresObservation: true, observationTab: 'ea-assessment' },
          mustMaintain: false,
        },
        {
          type: 'jamming-effective',
          description: 'Target Link Denied (J/S >= 6 dB, watch it on EA Assessment)',
          hint: 'Stay on the EA Assessment tab. The status badge changes to DENIED once J/S reaches 6 dB. If it does not, check that both dishes are on target and the HPA is enabled.',
          params: { requiresObservation: true, observationTab: 'ea-assessment' },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 20,
    },
    {
      id: 'deconfliction-check',
      nice: ['K0645'],
      title: 'Verify Deconfliction',
      description: 'Confirm your jam frequency is clear of the protected friendly band. Answer the Frequency Deconfliction question (the ? button on its row).',
      groundStation: 'SS-01',
      prerequisiteObjectiveIds: ['establish-denial'],
      conditions: [
        {
          type: 'status-check',
          description: 'Frequency Deconfliction (answer with the ? button)',
          params: {
            question: 'Your jam sits at 8125 MHz with 5 MHz of bandwidth (8122.5-8127.5 MHz). Is it deconflicted from the protected 8175-8225 MHz friendly band?',
            options: [
              'Yes - the jam is well clear of the protected band',
              'No - the jam overlaps the edge of the protected band',
              'Only if the HPA back-off is increased by a few dB',
              'Only if the monitor antenna is stowed for the jam',
            ],
            correctIndex: 0,
            explanation: 'At 8125 MHz ±2.5 MHz the jam is ~48 MHz clear of the 8175 MHz protected edge - deconflicted. Widening the barrage toward 8175 MHz would risk fratricide.',
            wrongAnswerFeedback: [
              '',
              'Not that one. 8127.5 MHz is the top edge of your jam and the protected band starts at 8175 MHz, so they do not overlap. Try again.',
              'Not that one. Back-off changes power, not frequency, so it has no effect on the overlap. Try again.',
              'Not that one. Stowing the monitor does not change where the jam radiates. Try again.',
            ],
            character: Character.SYSTEM,
          },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
    {
      id: 'failover-backup',
      nice: ['T0081', 'T1567'],
      title: 'Fail Over to the Backup String',
      description:
        'The primary jam string (TX 1) trips a few seconds after this step opens and the blackout lapses. When it does, select the backup string (TX 2 on the TX Chain tab), turn on its Transmit switch, and restore DENIED. Do it within 1:30 of this step opening to keep every point: after that you lose 5. You have 3:00, and if the timer runs out you lose 10 points, but the objective stays open and you can still finish it.',
      groundStation: 'SS-01',
      prerequisiteObjectiveIds: ['deconfliction-check'],
      timeLimitSeconds: 180,
      timerStartTrigger: 'on-activate',
      timePenalty: {
        elapsedTimeThreshold: 90,
        sinceActivation: true,
        pointsDeducted: 5,
        message: 'The adversary link recovered during the failover gap.',
      },
      conditions: [
        {
          type: 'tx-active-modem',
          description: 'Backup String Selected (TX Chain tab, TX 2 button)',
          hint: 'TX 1 shows a fault. You do not need to reset it. Press TX 2 in the Transmitter Modems card.',
          params: { modemNumber: 2 },
          mustMaintain: false,
        },
        {
          type: 'tx-modem-transmitting',
          description: 'Backup String Transmitting (TX 2 Transmit switch)',
          hint: 'With TX 2 selected, turn on the Transmit switch under Status & Control, not the Power or Loopback switches. When keyed, the TX light comes on and the status bar reads Transmitting.',
          params: { modemNumber: 2 },
          mustMaintain: false,
        },
        {
          type: 'jamming-effective',
          description: 'Blackout Restored (J/S >= 6 dB, watch it on EA Assessment)',
          params: { requiresObservation: true, observationTab: 'ea-assessment' },
          mustMaintain: false,
        },
      ],
      conditionLogic: 'AND',
      points: 20,
    },
    {
      id: 'cease-fire',
      nice: ['K0645'],
      title: 'Cease Fire',
      description:
        'Optional. When you are ready to stand down, stop the jam cleanly: turn off HPA Enable first, then the TX 2 Transmit switch and confirm transmission has ceased.',
      groundStation: 'SS-01',
      isOptional: true,
      prerequisiteObjectiveIds: ['failover-backup'],
      conditions: [
        {
          type: 'tx-modem-not-transmitting',
          description: 'Jam String Stopped (TX 2 Transmit switch off)',
          params: { modemNumber: 2 },
          mustMaintain: true,
        },
      ],
      conditionLogic: 'AND',
      points: 5,
    },
  ],
};
