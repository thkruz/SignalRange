/**
 * @file s09-station - Station fixture for C3 Technician S9 "Send the Message"
 * @description Riley's shack: dual-band FM mobile on a vertical, a USB audio/PTT interface and a
 * laptop running packet software. Fixtures (match the S9 mission brief):
 * - training channel 145.570 MHz FM (simulation fixture), remote station KD2XQZ, path WIDE1-1
 * - the packet software starts on the wrong sound input (laptop microphone), transmit level 9
 *   (over-driven), output on the laptop speakers, system sounds routed to the interface, and the
 *   default identity (N0CALL to APRS, no path)
 * - KD2XQZ's node beacons a reference packet every 30 s, so a decode can be checked before the
 *   player transmits anything
 */

import { HAM_STATION_SCHEMA, type HamStationConfig, type Worksheet } from '@app/ham/ham-station-config';
import { conn } from './s09-12-helpers';

export const S09_MESSAGE = 'Swap meet at the club on Saturday, tables open at nine';
export const S09_CHANNEL_MHZ = 145.57;

const traceSheet: Worksheet = {
  id: 's09-trace',
  title: 'Trace the audio and PTT connections',
  prompt: 'Match each signal in the packet setup to the connection that carries it.',
  fields: [
    {
      id: 'paths',
      label: 'Signal paths',
      kind: 'match',
      options: [
        'A keying line from the interface to the radio',
        'Computer output, then the interface, then the radio',
        'Mini-DIN cable between the radio data port and the interface',
        'Radio to the interface, then the computer input',
      ],
      answer: {
        'Receive audio': 'Radio to the interface, then the computer input',
        'Transmit audio': 'Computer output, then the interface, then the radio',
        'Push-to-talk': 'A keying line from the interface to the radio',
        'Radio lead': 'Mini-DIN cable between the radio data port and the interface',
      },
    },
  ],
  explanation:
    'Audio from the radio reaches the computer through the interface, audio from the computer goes back out the same way, and a separate keying line tells the radio when to transmit.',
  wrongFeedback: { paths: 'Follow the signal one way at a time: radio to computer for receive, computer to radio for transmit, and a keying line for push-to-talk.' },
};

const networksSheet: Worksheet = {
  id: 's09-networks',
  title: 'Tell the digital networks apart',
  prompt: 'Answer from what you saw in the packet window and on the Digital networks card.',
  fields: [
    {
      id: 'ui',
      label: 'Which frame type is never acknowledged by the receiver?',
      kind: 'choice',
      options: ['An unconnected UI frame, such as a position report', 'A connected-mode information frame', 'A connection request'],
      answer: 'An unconnected UI frame, such as a position report',
    },
    {
      id: 'internet',
      label: 'A packet gateway connects the radio network to the Internet. What does that change about transmit privileges?',
      kind: 'choice',
      options: [
        'Nothing, because Internet access grants no transmit privileges',
        'Anyone online may then transmit on amateur frequencies',
        'Encoded messages no longer need a station identification',
      ],
      answer: 'Nothing, because Internet access grants no transmit privileges',
    },
    {
      id: 'kinds',
      label: 'Match each service to its job',
      kind: 'match',
      options: ['Email carried through radio gateways', 'Many nodes relaying data for each other', 'Position reports and short messages', 'Voice contacts over a wide area'],
      answer: {
        APRS: 'Position reports and short messages',
        'Linked voice repeater': 'Voice contacts over a wide area',
        Winlink: 'Email carried through radio gateways',
        'Mesh network': 'Many nodes relaying data for each other',
      },
    },
  ],
  explanation:
    'Unconnected frames are never acknowledged, and an Internet link adds reach but no privileges. Each service is a different way to move information over the same amateur bands.',
  wrongFeedback: {
    ui: 'Think about which frame does not wait for a reply from the far station.',
    internet: 'Privileges come from the license and the band rules, not from how a message is carried.',
    kinds: 'Match by what each service carries: positions, voice, email or relayed data.',
  },
};

export const s09Station: HamStationConfig = {
  schema: HAM_STATION_SCHEMA,
  bench3d: 'shack',
  outside3d: ['mob-ant'],
  pauseOnQuiz: true,
  seed: 109,
  operator: { license: 'technician', callsign: 'K0XQW', name: 'You' },
  locations: [{ id: 'bench', label: "Riley's shack", description: 'Radio, interface and laptop on the shack desk', position: { xKm: 0, yKm: 0, heightM: 10 } }],
  startLocation: 'bench',
  stationPosition: { xKm: 0, yKm: 0, heightM: 10 },
  devices: [
    { id: 'laptop', kind: 'laptop', label: 'Laptop with packet software', location: 'bench', powered: true },
    {
      id: 'mobile',
      kind: 'mobile',
      label: 'Dual-band FM mobile',
      location: 'bench',
      profileId: 'dual-band-mobile',
      powered: true,
      radio: { vfoMHz: S09_CHANNEL_MHZ, mode: 'FM', txPowerW: 5 },
    },
    { id: 'psu', kind: 'power-supply', label: '13.8 V supply', location: 'bench', powered: true, dcSystem: { radioId: 'mobile', source: 'supply' } },
    { id: 'mob-coax', kind: 'coax', label: 'RG-8X feedline', location: 'bench', coax: { type: 'rg8x', length: 5, unit: 'm' } },
    { id: 'mob-ant', kind: 'antenna', label: 'Roof vertical', location: 'bench', antenna: { kind: 'quarter-wave-vertical' } },
    { id: 'iface', kind: 'audio-interface', label: 'USB audio and PTT interface', location: 'bench', powered: true },
  ],
  connections: [
    conn('mob-ant-jack', 'mobile', 'ant', 'mob-coax', 'a'),
    conn('mob-feed', 'mob-coax', 'b', 'mob-ant', 'in'),
    conn('iface-radio', 'mobile', 'data', 'iface', 'radio'),
    conn('iface-usb', 'iface', 'usb', 'laptop', 'usb1'),
  ],
  faults: [],
  emitters: [],
  packet: {
    radioId: 'mobile',
    node: {
      id: 'riley-node',
      callsign: 'KD2XQZ',
      freqMHz: S09_CHANNEL_MHZ,
      position: { xKm: 6, yKm: 2, heightM: 15 },
      erpDbm: 40,
      replyDelayS: 1,
      banner: 'KD2XQZ training node',
      beacon: { text: 'KD2XQZ training node, reply with a connect request', periodS: 30 },
    },
    audio: { inputDevice: 'laptop-mic', outputDevice: 'laptop-speakers', rxLevel: 5, txLevel: 9, ptt: 'rts', systemSoundsToInterface: true },
    station: { mycall: 'N0CALL', destination: 'APRS', path: [] },
  },
  worksheets: [traceSheet, networksSheet],
  cards: [
    { id: 's09-message-card', title: 'Exercise card', body: `Message to send: "${S09_MESSAGE}". Send it exactly as written, to KD2XQZ on 145.570 MHz FM, path WIDE1-1.` },
    {
      id: 's09-interface',
      title: 'Interface settings',
      body: 'Input device: the interface. Output device: the interface. Transmit level: 4 to 6 (3 to 7 still decodes). Notification sounds: keep them on the laptop speakers. A programming cable is not an audio interface.',
    },
    {
      id: 's09-networks-card',
      title: 'Digital networks',
      body: 'APRS: position reports, weather and short messages over packet. Linked voice repeater: repeaters joined together for voice over a wide area. Winlink: email carried through radio gateways. Mesh network: many nodes relaying data for each other, built from commercial Wi-Fi equipment with modified firmware. DMR: digital voice, with two time slots sharing one 12.5 kHz repeater channel. A UI (unconnected) frame, such as a position report, is never acknowledged. A gateway to the Internet grants no transmit privileges.',
    },
  ],
  hints: {
    'trace-connections': [
      'Click the USB audio and PTT interface and the cables on both sides of it, and choose Look closely.',
      'Trace one direction at a time. Received sound goes from the radio to the computer, and sound to transmit goes the other way.',
      'Then open the trace worksheet in the Logbook, under Worksheets. One line carries no sound: it only tells the radio when to transmit.',
    ],
    'fix-receive-input': [
      'Click the laptop and choose Run Packet terminal. The radio hears the node, but the software shows nothing.',
      'The Interface settings card in the Reference cards names the right sound device. Compare it with Input device in the terminal.',
      'Set Input device to the radio interface. A laptop microphone hears the room, not the radio. Then wait for the next beacon in the frame log.',
    ],
    'set-transmit-audio': [
      'In the Packet terminal, look at Output device and at where the system sounds go. Both are on the Interface settings card.',
      'Send the sound to the radio interface and the system sounds to the laptop speakers. Otherwise a chime goes out on the air.',
      'Set the level near the middle, between 4 and 6, and press Send test frame. A level that is too high distorts the frame.',
    ],
    'enter-identity': [
      'The Exercise card in the Reference cards has the three entries you need: your call sign, the destination and the path.',
      'Type them into My call sign, Destination and Digipeater path in the Packet terminal, then press Save station.',
      'The node answers only frames that are addressed to it, so check each letter and number against the card.',
    ],
    'connect-and-send': [
      'A connection comes before the message. Press Connect in the Packet terminal and wait until the frame log shows the answer.',
      'Then type the message from the Exercise card and press Send.',
      'Sent does not mean delivered. Wait until the Delivery line shows that the far station has acknowledged it.',
    ],
    'recover-lost-frame': [
      'Press Corrupt next frame (test) in the Packet terminal, then send another message.',
      'Watch the frame log and leave the keyboard alone. The far station does not answer a frame that it could not read.',
      'The software waits, then sends the same frame again by itself. Look for the second copy and its acknowledgement.',
    ],
    'compare-networks': [
      'Open the networks worksheet in the Logbook, under Worksheets. The frame log on the laptop helps with the first question.',
      'Compare what you sent. The test frame got no reply, but the message on the connection did.',
      'For the gateway question, ask who controls the transmitter. The rules for your license are about what goes out on the air.',
    ],
  },
};
