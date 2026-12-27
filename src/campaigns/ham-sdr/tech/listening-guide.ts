import type { ReferenceCard } from '@app/ham/ham-station-config';

export const bandCard: ReferenceCard = {
  id: 'us-listening',
  title: 'What is where',
  body: 'U.S. voice channels. Listen to open signals where local law allows. Try these filters first.',
  table: {
    headers: ['Range (MHz)', 'Service', 'Mode and filter', 'Who may transmit'],
    rows: [
      ['88–108', 'FM broadcast', 'Wide FM, 200 kHz (auto)', 'Licensed stations'],
      ['118–136.975', 'Aircraft', 'AM, 10 kHz', 'Authorized aviation stations'],
      ['144–148', '2 meters', 'FM, 15 kHz', 'Amateur license holders'],
      ['162.400–162.550', 'Weather radio', 'FM, 15 kHz', 'Authorized weather stations'],
      ['420–450', '70 centimeters', 'FM, 15 kHz', 'Amateur license holders, regional limits'],
      ['462.550–462.725', 'FRS / GMRS', 'FM, 12.5 kHz for FRS', 'Certified FRS radio or GMRS license'],
    ],
    notes: ['Repeater outputs include 145.20–145.50 MHz on 2 meters.', 'FRS and GMRS share channels, including FRS channel 1. Also check 467.550–467.725 MHz.'],
  },
};
