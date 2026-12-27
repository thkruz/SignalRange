import type { AudioVerdict } from './qso-machine';

export const AUDIO_REPORTS: Record<AudioVerdict, string> = {
  clean: 'Your audio is clean at this power and gain.',
  overdrive: 'Your audio is distorted at all power levels. It follows the mic gain, not the power.',
  feedback: 'Your voice is fine, but there is a hum and squeal on your carrier when you run this much power.',
  both: 'Your audio is distorted, and there is also a hum and squeal on the carrier at this power.',
};
