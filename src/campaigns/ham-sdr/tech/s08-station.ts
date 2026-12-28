/**
 * @file s08-station - Station fixture for C3 Technician S8 "Noise in the Shack"
 * @description A USB SDR on a direction-finding Yagi, a laptop charger and a switching supply on the desk. Fixtures:
 * - the suspect supply sits about 6 m from the antenna on a bearing of 55 degrees; a reflection lobe appears 110 degrees away, 8 dB weaker
 * - the receiver sits on 146.550 MHz FM; the noise rise is read with the player's own `rx.record`
 * - a clean spare supply is on the shelf; installing it quiets the noise for good
 * - the mobile radio runs 15 W with its microphone gain at a clean 5. Its feed line has no ferrite choke (fault
 *   `rf-feedback-feed`, threshold 8 W): above 8 W, RF gets into the audio and Riley (KD2XQZ) hears hum and a squeal
 *   whatever the mic gain is. The remedy is the spare feed line with a choke (`install`). Separately, mic gain above 7
 *   overdrives the audio at ANY power and is cured by lowering the gain, so the two symptoms differ:
 *   feedback follows the power, overdrive follows the gain. Riley's voice-test reports tell them apart.
 */

import { HAM_STATION_SCHEMA, type HamStationConfig, type Worksheet } from '@app/ham/ham-station-config';
import { AUDIO_REPORTS } from '@app/ham/ops/audio-reports';

export const S08_FAULT_ID = 'noisy-supply';
export const S08_FEEDBACK_FAULT_ID = 'rf-feedback-feed';
/** Output power above which the unchoked feed line corrupts the audio, W */
export const S08_FEEDBACK_THRESHOLD_W = 8;
/** True bearing from the antenna to the suspect supply, degrees */
export const S08_SOURCE_BEARING_DEG = 55;
const SOURCE_DISTANCE_M = 6;

const reflectionSheet: Worksheet = {
  id: 's08-reflection',
  title: 'Why two directions?',
  prompt: 'The noise shows up strongly in one direction and weakly in another. Choose the best explanation, then the direction you would trust.',
  fields: [
    {
      id: 'why',
      label: 'What causes the weaker second direction?',
      kind: 'choice',
      options: [
        'The noise bounces off a nearby surface and reaches the antenna from another direction',
        'There are two separate noise sources',
        'The antenna is broken',
        'The receiver is picking up its own noise',
      ],
      answer: 'The noise bounces off a nearby surface and reaches the antenna from another direction',
    },
    {
      id: 'trust',
      label: 'Which direction do you trust as the real source?',
      kind: 'choice',
      options: ['The direction with the strongest, most consistent reading', 'The weakest direction', 'Any direction, they are the same', 'The direction the antenna started in'],
      answer: 'The direction with the strongest, most consistent reading',
    },
  ],
  explanation:
    'Radio noise reflects off walls and metal, so a second, weaker lobe can show up at another bearing. The strongest and most repeatable reading points at the real source.',
  wrongFeedback: {
    why: 'Think about what happens to radio waves that meet a wall or a metal surface.',
    trust: 'A reflection loses some strength on the way, so it reads weaker than the direct path.',
  },
};

const audioCauseSheet: Worksheet = {
  id: 's08-audio-cause',
  title: 'Two audio problems',
  prompt: 'Riley gave you two different reports. Match each symptom to its cause and pick the remedy the evidence supports.',
  fields: [
    {
      id: 'follows-gain',
      label: 'Distorted at every power level, and worse as the mic gain goes up. Cause?',
      kind: 'choice',
      options: ['Microphone gain set too high', 'RF getting back into the audio path'],
      answer: 'Microphone gain set too high',
    },
    {
      id: 'follows-power',
      label: 'Hum and squeal on the carrier only when you run high power, with the mic gain normal. Cause?',
      kind: 'choice',
      options: ['Microphone gain set too high', 'RF getting back into the audio path'],
      answer: 'RF getting back into the audio path',
    },
    {
      id: 'remedy',
      label: 'You hear the hum and squeal at high power with the gain at 5. Which remedy does that evidence support?',
      kind: 'choice',
      options: ['Fit a ferrite choke on the feed line', 'Turn the mic gain down further', 'Replace the microphone'],
      answer: 'Fit a ferrite choke on the feed line',
    },
  ],
  explanation:
    'Overdrive follows the gain: it shows at any power and clears when you lower the gain. RF feedback follows the power: the voice is fine, the carrier carries hum, and a choke on the feed line (or more distance) cures it. A choke goes on the cable that carries the stray energy. Here that is the feed line, which runs beside the microphone cable. At another station it may be the microphone cable itself, so change one cable at a time and test again. Turning the gain down does nothing for feedback.',
  wrongFeedback: {
    'follows-gain': 'Compare the two reports. Which problem stayed when you cut the power?',
    'follows-power': 'This symptom appeared only at high power and went away at low power.',
    remedy: 'Your gain was already at 5. A fix has to match the symptom: this one followed the power, not the gain.',
  },
};

const symptomSheet: Worksheet = {
  id: 's08-symptoms',
  title: 'Symptoms and causes',
  prompt: 'Match the symptom to the most likely cause. The reported audio had hum and a squeal at high power, and receive was clean.',
  fields: [
    {
      id: 'audio',
      label: 'Hum and squeal on transmit at high power, clean on receive, normal mic gain. Most likely cause?',
      kind: 'choice',
      options: ['RF getting back into the audio path', 'A noisy power supply near the receiver', 'A loose antenna connector on receive', 'A weak battery in the laptop'],
      answer: 'RF getting back into the audio path',
    },
  ],
  explanation: 'RF feedback corrupts the transmitted audio when power is high. Noise from a nearby supply raises the receive floor instead and does not change how you sound.',
  wrongFeedback: { audio: 'Only the transmit audio is bad, and only at high power, so look at what lets RF into the audio.' },
};

const audioStation: HamStationConfig = {
  schema: HAM_STATION_SCHEMA,
  bench3d: 'shack',
  outside3d: ['outdoor-ant'],
  pauseOnQuiz: true,
  seed: 808,
  operator: { license: 'technician', callsign: 'K0XQW', name: 'You' },
  locations: [{ id: 'bench', label: 'Desk', description: 'Desk with the SDR, laptop and radio', position: { xKm: 0, yKm: 0, heightM: 4 } }],
  startLocation: 'bench',
  stationPosition: { xKm: 0, yKm: 0, heightM: 4 },
  devices: [
    { id: 'laptop', kind: 'laptop', label: 'Laptop', location: 'bench', powered: true },
    { id: 'laptop-charger', kind: 'charger', label: 'Laptop charger', location: 'bench', powered: true },
    { id: 'sdr', kind: 'sdr', label: 'USB SDR', location: 'bench', profileId: 'usb-sdr', powered: true, radio: { vfoMHz: 146.55, mode: 'FM', filterHz: 15000 } },
    { id: 'adapter', kind: 'adapter', label: 'SMA adapter', location: 'bench' },
    { id: 'coax', kind: 'coax', label: 'Short coax (3 m)', location: 'bench', coax: { type: 'rg58', length: 3, unit: 'm' } },
    { id: 'df-yagi', kind: 'antenna', label: 'Direction-finding Yagi', location: 'bench', antenna: { kind: 'df-yagi' } },
    {
      id: 'suspect-supply',
      kind: 'noise-source',
      label: 'Switching supply on the shelf',
      location: 'bench',
      powered: true,
      position: {
        xKm: (SOURCE_DISTANCE_M * Math.sin((S08_SOURCE_BEARING_DEG * Math.PI) / 180)) / 1000,
        yKm: (SOURCE_DISTANCE_M * Math.cos((S08_SOURCE_BEARING_DEG * Math.PI) / 180)) / 1000,
        heightM: 2,
      },
      noise: { psdDbmHzAt1m: -128, reflection: { bearingOffsetDeg: 110, extraLossDb: 8 } },
    },
    { id: 'spare-supply', kind: 'noise-source', label: 'Spare supply (known clean)', location: 'bench', spare: true },
    {
      id: 'mobile',
      kind: 'mobile',
      label: 'Mobile radio',
      location: 'bench',
      profileId: 'dual-band-mobile',
      powered: true,
      radio: { vfoMHz: 146.55, mode: 'FM', txPowerW: 15, micGain: 5 },
    },
    { id: 'psu', kind: 'power-supply', label: '13.8 V supply', location: 'bench', powered: true, dcSystem: { radioId: 'mobile', source: 'supply' } },
    { id: 'feed', kind: 'coax', label: 'Antenna feed line (5 m)', location: 'bench', coax: { type: 'rg8x', length: 5, unit: 'm' } },
    { id: 'feed-choked', kind: 'coax', label: 'Antenna feed line (5 m) with ferrite choke', location: 'bench', coax: { type: 'rg8x', length: 5, unit: 'm' }, spare: true },
    { id: 'outdoor-ant', kind: 'antenna', label: 'Outdoor vertical', location: 'bench', antenna: { kind: 'quarter-wave-vertical' } },
  ],
  connections: [
    { id: 'sdr-usb', a: { deviceId: 'sdr', portId: 'usb' }, b: { deviceId: 'laptop', portId: 'usb1' }, seated: true },
    { id: 'sdr-sma', a: { deviceId: 'sdr', portId: 'ant' }, b: { deviceId: 'adapter', portId: 'a' }, seated: true },
    { id: 'adp-coax', a: { deviceId: 'adapter', portId: 'b' }, b: { deviceId: 'coax', portId: 'a' }, seated: true },
    { id: 'coax-yagi', a: { deviceId: 'coax', portId: 'b' }, b: { deviceId: 'df-yagi', portId: 'in' }, seated: true },
    { id: 'mob-feed', a: { deviceId: 'mobile', portId: 'ant' }, b: { deviceId: 'feed', portId: 'a' }, seated: true },
    { id: 'feed-ant', a: { deviceId: 'feed', portId: 'b' }, b: { deviceId: 'outdoor-ant', portId: 'in' }, seated: true },
  ],
  faults: [
    {
      id: S08_FAULT_ID,
      target: 'suspect-supply',
      kind: 'noisy-supply',
      inspectClue: 'The label says it is a cheap switching supply. The case is warm and the cable has no ferrite bead. It is plugged in two meters from the antenna feed.',
      clearedBy: { action: 'install', spareKind: 'noise-source' },
    },
    {
      id: S08_FEEDBACK_FAULT_ID,
      target: 'feed',
      kind: 'rf-feedback',
      value: S08_FEEDBACK_THRESHOLD_W,
      inspectClue:
        'The feed line has no ferrite choke and runs right beside the microphone cable. At high power, RF can couple into the audio path. A feed line with a choke is on the shelf.',
      clearedBy: { action: 'install', spareKind: 'coax' },
    },
  ],
  emitters: [],
  remoteStations: {
    audioCheck: true,
    stations: [
      {
        id: 'riley',
        callsign: 'KD2XQZ',
        name: 'Riley',
        location: 'across town',
        grid: 'EN34',
        position: { xKm: 6, yKm: 2, heightM: 15 },
        freqMHz: 146.55,
        mode: 'FM',
        erpDbm: 37,
        replyDelayS: 3,
        personality: ['Good to hear you. Go ahead whenever you are ready.'],
      },
    ],
  },
  worksheets: [reflectionSheet, audioCauseSheet, symptomSheet],
  cards: [
    {
      id: 's08-same-settings',
      title: 'Compare under the same settings',
      body: 'A noise reading only means something next to another reading taken with the same frequency, bandwidth and gain. Change one thing at a time, then record again.',
    },
    {
      id: 's08-find-bearing',
      title: 'Finding a noise source',
      body: 'Turn the directional antenna in steps and record the noise at each heading. The strongest repeatable reading points at the source. A weaker second peak is usually a reflection.',
    },
  ],
  hints: {
    'record-pattern': [
      'Click the laptop to open SignalBench. The noise is already there on the band view.',
      'Leave the antenna and every receiver setting alone and press Record reading.',
      'You will compare each later reading with this one. Note the frequency, mode, bandwidth and gain, so that you can tell if one of them has changed.',
    ],
    'battery-baseline': [
      'Find out what the band sounds like with the suspects off. The laptop runs from its battery for this.',
      'Click the supply on the shelf and choose Switch off. Do the same with the laptop charger. Then press Record reading in SignalBench.',
      'If the noise went away, it came from something you switched off. You do not know yet which one.',
    ],
    'isolate-source': [
      'Change one thing at a time and record a reading after each change.',
      'Switch on only the laptop charger and press Record reading. Switch it off again, switch on only the supply on the shelf, and record another one.',
      'Compare both readings with the quiet one. Only the source brings the noise back.',
    ],
    'locate-direction': [
      'The supply on the shelf has to be on, or there is nothing to find. The direction-finding Yagi does the work here.',
      'Click the Yagi, choose Adjust, and turn it about 45 degrees at a time. Press Record reading in SignalBench at each heading.',
      'You need at least four headings. Then fill in the worksheet: compare the strongest direction with the weaker second one.',
    ],
    'substitute-supply': [
      'The last proof is a swap: the same setup with a supply that is known to be clean.',
      'Click the supply on the shelf and choose Swap in: Spare supply (known clean). Switch it on.',
      'Leave every receiver setting alone and press Record reading. A lower noise level with the new supply running settles the question.',
    ],
    'compare-audio': [
      'Click the mobile radio and choose Operate. You will send two test tones and change the settings between them.',
      'On the mic card pick Test tone. Send the first one at 15 W with MIC gain at 5, and the second one at 5 W with MIC gain at 9.',
      'Read what Riley says after each one. One fault follows the power and the other follows the gain.',
    ],
    'check-audio': [
      'Call Riley at 15 W with MIC gain at 5 and read her report on your audio.',
      'If she hears hum and squeal, radio energy is getting back into the audio. Switch the radio off, click the antenna feed line, and swap in the one with the ferrite choke.',
      'Switch the radio on and answer Riley at the same power. If you lower the power, you hide the fault and do not test the cure.',
    ],
    'name-the-symptom': [
      'Open the symptoms worksheet in the Logbook, under Worksheets.',
      'Use your receiver readings and the two reports in the audio worksheet.',
      'Ask of each symptom what made it come and go: another device, the transmit power, or the microphone gain.',
    ],
  },
};

const { 'check-audio': checkAudio, 'compare-audio': compareAudio, ...receiveHints } = audioStation.hints!;
export const s08Station: HamStationConfig = {
  ...audioStation,
  receiveOnly: true,
  hints: { ...receiveHints, 'compare-audio': ['Open the reports in the Logbook.', 'Compare the power and gain beside each report. Which control changed the symptom?'] },
  worksheets: [
    reflectionSheet,
    {
      ...audioCauseSheet,
      prompt: `Riley’s reports from two earlier tests. 15 W, gain 5: “${AUDIO_REPORTS.feedback}” 5 W, gain 9: “${AUDIO_REPORTS.overdrive}” Match the causes and remedy.`,
    },
    symptomSheet,
  ],
};
export const audioPracticeStation: HamStationConfig = {
  ...audioStation,
  worksheets: [audioCauseSheet],
  hints: { 'check-audio': checkAudio, 'compare-audio': compareAudio },
};
