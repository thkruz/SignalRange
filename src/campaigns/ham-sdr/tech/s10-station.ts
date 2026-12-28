/**
 * @file s10-station - Station fixture for C3 Technician S10 "Beyond the Local Horizon"
 * @description The club's borrowed HF transceiver at Riley's, on a known-good ten-meter dipole.
 * Fixtures (match the S10 mission brief; all stations are simulation fixtures):
 * - Technician phone segment 28.300 to 28.500 MHz, operating frequency 28.400 MHz USB, 5 W (1 W does not reach W0SRC over the noise)
 * - the rig starts on 28.250 MHz LSB with a wide filter, which is the wrong place for voice
 * - K0LCL is a local USB net on 28.380 MHz; W0OFF on 28.420 MHz sits 700 Hz high, so only RIT
 *   makes it intelligible while the transmit frequency stays on the dial (separate channels avoid collisions with the 28.400 MHz contact)
 * - W0SRC (Sam) is a distant USB station on 28.400 MHz reached by a daytime F2 path, open at the
 *   authored scenario time; CW (28.060 W0XQT) and FT8 (28.074 N0FTX) examples are emitted by the HF module
 */

import { HAM_STATION_SCHEMA, type HamStationConfig, type Worksheet } from '@app/ham/ham-station-config';
import { conn } from './s09-12-helpers';

export const S10_RIT_OFFSET_HZ = 700;

const segmentSheet: Worksheet = {
  id: 's10-segment',
  title: 'Read the band and privilege card',
  prompt: 'Use the Technician privilege card for ten meters. A USB voice signal occupies the 2.8 kHz above the dial frequency.',
  fields: [
    { id: 'low', label: 'Lowest frequency (MHz) of the Technician phone segment', kind: 'number', answer: 28.3, tolerance: 0.0005 },
    { id: 'high', label: 'Highest frequency (MHz) of the Technician phone segment', kind: 'number', answer: 28.5, tolerance: 0.0005 },
    { id: 'maxDial', label: 'Highest USB dial frequency (MHz) that keeps the whole 2.8 kHz signal inside the segment', kind: 'number', answer: 28.4972, tolerance: 0.0004 },
    {
      id: 'below',
      label: 'You hear voice on 28.250 MHz. May a Technician transmit voice there?',
      kind: 'choice',
      options: ['No, that part of the band is for CW and data', 'Yes, any frequency on ten meters allows voice', 'Yes, if the power is low'],
      answer: 'No, that part of the band is for CW and data',
    },
  ],
  explanation: 'Technician voice privileges on ten meters are 28.300 to 28.500 MHz. A USB signal reaches 2.8 kHz above the dial, so the dial stops at 28.4972 MHz.',
  wrongFeedback: {
    low: 'Read the phone row of the privilege card.',
    high: 'Read the phone row of the privilege card.',
    maxDial: 'Subtract the 2.8 kHz of occupied bandwidth from the upper segment edge.',
    below: 'Check which row of the card covers that frequency.',
  },
};

const propagationSheet: Worksheet = {
  id: 's10-propagation',
  title: 'Match the propagation examples',
  prompt: 'Match each path name to what the example shows.',
  fields: [
    {
      id: 'paths',
      label: 'Propagation examples',
      kind: 'match',
      options: [
        'A direct path between two antennas that see each other',
        'A layer of air near the ground that guides a VHF signal far beyond the horizon',
        'A short-lived patch of dense ionization that opens a distant path',
        'A signal refracted back by a charged layer high above the ground',
        'The distance at which the curve of the Earth blocks a direct path',
      ],
      answer: {
        'Line of sight': 'A direct path between two antennas that see each other',
        'Ionospheric path': 'A signal refracted back by a charged layer high above the ground',
        'Sporadic E': 'A short-lived patch of dense ionization that opens a distant path',
        Ducting: 'A layer of air near the ground that guides a VHF signal far beyond the horizon',
        'Radio horizon': 'The distance at which the curve of the Earth blocks a direct path',
      },
    },
  ],
  explanation: 'A direct path ends at the radio horizon. The ionosphere and sporadic E bend signals back to the ground, and ducting traps VHF signals in a layer of air.',
  wrongFeedback: { paths: 'Decide whether each example needs the ionosphere, the lower air, or only a clear straight line.' },
};

const allowedSheet: Worksheet = {
  id: 's10-allowed',
  title: 'Place the examples on the band chart',
  prompt: 'You heard CW on 28.060 MHz and an FT8 signal on 28.074 MHz. Answer from the reference cards Band and Privilege Card and How Wide a Signal Is.',
  fields: [
    {
      id: 'cw',
      label: 'Which Technician privilege covers the CW signal on 28.060 MHz?',
      kind: 'choice',
      options: ['CW is allowed there, in the segment below 28.300 MHz', 'Voice is allowed there', 'Nothing is allowed there for Technicians'],
      answer: 'CW is allowed there, in the segment below 28.300 MHz',
    },
    {
      id: 'ft8',
      label: 'Is the FT8 signal on 28.074 MHz a voice mode?',
      kind: 'choice',
      options: ['No, it is a narrow digital mode in the data segment', 'Yes, it is a voice mode', 'It is a CW signal'],
      answer: 'No, it is a narrow digital mode in the data segment',
    },
    { id: 'fit', label: 'How many 50 Hz FT8 signals fit side by side in the 2,800 Hz of one voice signal?', kind: 'number', answer: 56, tolerance: 1 },
  ],
  explanation:
    'The bottom of ten meters holds CW and digital signals. Voice belongs in the phone segment from 28.300 MHz up. One voice signal takes the room of 56 FT8 signals, or about 18 CW signals.',
  wrongFeedback: {
    cw: 'Look at the segment that starts at 28.000 MHz on the chart.',
    ft8: 'FT8 is a digital mode sent as tones.',
    fit: 'Divide the width of the voice signal by the width of one FT8 signal.',
  },
};

export const s10Station: HamStationConfig = {
  schema: HAM_STATION_SCHEMA,
  bench3d: 'yard',
  pauseOnQuiz: true,
  seed: 110,
  operator: { license: 'technician', callsign: 'K0XQW', name: 'You' },
  locations: [
    { id: 'bench', label: "Riley's backyard", description: 'Borrowed HF transceiver on a folding table, under the ten-meter dipole', position: { xKm: 0, yKm: 0, heightM: 10 } },
  ],
  startLocation: 'bench',
  stationPosition: { xKm: 0, yKm: 0, heightM: 10 },
  devices: [
    {
      id: 'hf',
      kind: 'hf-rig',
      label: 'Borrowed HF transceiver',
      location: 'bench',
      profileId: 'loaner-hf',
      powered: true,
      radio: { vfoMHz: 28.25, mode: 'LSB', filterHz: 6000, txPowerW: 5, squelch: 0 },
    },
    {
      id: 'hf-coax',
      kind: 'coax',
      label: 'HF feedline',
      location: 'bench',
      coax: { type: 'rg8x', length: 10, unit: 'm', endA: { family: 'BNC', gender: 'plug' }, endB: { family: 'UHF', gender: 'plug' } },
    },
    { id: 'hf-dipole', kind: 'antenna', label: 'Ten-meter dipole', location: 'bench', antenna: { kind: 'ten-meter-dipole' } },
  ],
  connections: [conn('h1', 'hf', 'ant', 'hf-coax', 'a'), conn('h2', 'hf-coax', 'b', 'hf-dipole', 'in')],
  faults: [],
  emitters: [
    {
      id: 's10-local-net',
      label: 'K0LCL local net',
      freqMHz: 28.38,
      mode: 'USB',
      erpDbm: 30,
      position: { xKm: 8, yKm: 3, heightM: 10 },
      polarization: 'H',
      payload: { kind: 'voice', text: 'K0LCL on the local ten meter net, anyone listening on twenty eight three eighty', callsign: 'K0LCL' },
    },
    {
      id: 's10-offset-voice',
      label: 'W0OFF, 700 Hz high',
      freqMHz: 28.42 + S10_RIT_OFFSET_HZ / 1e6,
      mode: 'USB',
      erpDbm: 30,
      position: { xKm: 12, yKm: 5, heightM: 10 },
      polarization: 'H',
      payload: { kind: 'voice', text: 'This is W0OFF testing, I am a few hundred hertz off your dial', callsign: 'W0OFF' },
    },
  ],
  hf: {
    schedule: [],
    defaultCondition: 'open',
    stations: [{ id: 'w0src', callsign: 'W0SRC', name: 'Sam', grid: 'EM38', position: { xKm: 1500, yKm: 200, heightM: 12 }, freqMHz: 28.4, erpDbm: 46, replyDelayS: 3 }],
  },
  worksheets: [segmentSheet, propagationSheet, allowedSheet],
  cards: [
    {
      id: 's10-privileges',
      title: 'Band and Privilege Card',
      body: 'Technician ten meters: 28.000 to 28.300 MHz CW and data, 28.300 to 28.500 MHz CW and SSB voice. A USB signal occupies the 2.8 kHz above the dial frequency, so keep the whole signal inside the segment. Power limit: 200 watts PEP (peak envelope power, the power at the loudest moments of your voice).',
    },
    {
      id: 's10-widths',
      title: 'How Wide a Signal Is',
      body: 'Room each signal takes on the band: SSB voice about 2,800 Hz, CW (Morse code) about 150 Hz, FT8 about 50 Hz. The WIDTH knob sets how much of the band your receiver lets in. It does not change how wide a signal is.',
    },
    {
      id: 's10-exchange',
      title: 'Contact card',
      body: 'Practice on the local net at 28.380 MHz and the offset station at 28.420 MHz. For the contact, listen first, then call CQ on 28.400 MHz USB at 5 W, answer W0SRC with your signal report, and identify with K0XQW before you end.',
    },
  ],
  hints: {
    'check-segment': [
      'Open the Band and Privilege Card in the Reference cards, then the segment worksheet in the Logbook, under Worksheets.',
      'Find the phone row on the card. It gives the lowest and the highest frequency for voice.',
      'An upper sideband signal takes up 2.8 kHz above the dial. The top of the signal has to stay below the edge, so the dial has to stop earlier.',
    ],
    'set-mode-and-filter': [
      'Click the transceiver and choose Operate. Voice on ten meters uses the upper sideband, which the radio calls USB.',
      'Set the mode to USB and tune DIAL to the local net on 28.380 MHz.',
      'Set WIDTH between 2.4 and 3 kHz. A narrower filter cuts the voice, and a wider one lets in more noise.',
    ],
    'tune-with-rit': [
      'Tune DIAL to 28.420 MHz. The station there sounds off pitch because it is a few hundred hertz away from your dial.',
      'Leave DIAL alone and turn CLAR. That is the RIT control, and it moves only your receiver.',
      'When the voice sounds natural, press PTT briefly. The display shows that your transmitter is still on 28.420 MHz.',
    ],
    'read-propagation': [
      'Open the propagation worksheet in the Logbook, under Worksheets.',
      'Ask of each example what brings the signal to the other station: a clear path, a layer high above the ground, or a layer of air near it.',
      'Start with the direct path and the place where it ends. Then sort the ones that go beyond the horizon by how high the layer is.',
    ],
    'make-hf-contact': [
      'The Contact card in the Reference cards has the frequency and the order of the call. Listen on 28.400 MHz before you transmit.',
      'Set the power to 5 W. On the mic card pick CQ and press PTT, then listen for an answer.',
      'When Sam answers, pick Reply with and choose the signal report. End with Identify, so that your call sign closes the contact.',
    ],
    'compare-modes': [
      'CW and digital signals sit below the voice segment. The CW signal is on 28.060 MHz and the FT8 signal on 28.074 MHz.',
      'Tune DIAL to each one and copy it. The card How Wide a Signal Is, in the Reference cards, compares both with voice.',
      'Then open the band chart worksheet in the Logbook. The Band and Privilege Card shows which row covers each frequency.',
    ],
    'reject-band-edge': [
      'Set USB on 28.498 MHz and press PTT for a moment. The radio refuses, so nothing goes out.',
      'Read the reason on the mic card. The dial is inside the segment, but add the 2.8 kHz of your signal to it.',
      'Use the highest dial frequency from your segment worksheet, or go lower, and press PTT again.',
    ],
  },
};
