/**
 * @file pine-ridge-bulletin-audio - Recording and captions of the Pine Ridge ARC bulletin
 * @description The recorded bulletin the HTQRV receiver plays and its caption cues, in seconds
 * from the start of the recording. The mp3 is a campaign asset (R2, not git); its clean 24 kHz
 * wav source sits next to it. Cue times come from the silences in the wav (alignPhrasesToSilences).
 */

import type { TransmissionRecording } from '@app/ham/audio/station-receiver-audio';
import { getAssetUrl } from '@app/utils/asset-url';

export const PINE_RIDGE_BULLETIN_RECORDING: TransmissionRecording = {
  url: getAssetUrl('/assets/campaigns/experiments/fm-voice-receive-bandwidth/pine-ridge-bulletin.mp3'),
  captions: [
    { startS: 0.04, endS: 4.66, text: 'Good evening, this is the Pine Ridge Amateur Radio Club training bulletin.' },
    { startS: 5.26, endS: 8.78, text: "Saturday's antenna workshop begins at nine thirty." },
    { startS: 9.1, endS: 12.64, text: 'Please bring your coax jumper, and meet at the north entrance.' },
    { startS: 13.12, endS: 14.66, text: "I'll repeat that information." },
  ],
};
