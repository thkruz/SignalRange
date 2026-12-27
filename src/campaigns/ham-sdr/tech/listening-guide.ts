import type { ReferenceCard } from '@app/ham/ham-station-config';

export const bandCard: ReferenceCard = {
  id: 'us-listening',
  title: 'What is where',
  body: `U.S. voice channels · MHz
Listen to open signals where local law allows. Each row gives a starting filter and who can transmit.
88–108 · FM broadcast · Wide FM, 200 kHz (automatic) · Licensed stations
118–136.975 · Aircraft · AM, 10 kHz · Authorized aviation stations
144–148 · 2 meters · FM, 15 kHz · Amateur license. Repeater outputs include 145.20–145.50.
162.400–162.550 · Weather · FM, 15 kHz · Authorized weather stations
420–450 · 70 centimeters · FM, 15 kHz · Amateur license, regional limits
462.550–462.725 and 467.550–467.725 · FRS and GMRS channels · Narrow FM (choose FM), 12.5 kHz for FRS · Certified FRS radio or licensed GMRS operation. Both share FRS channel 1 at 462.5625.`,
};
