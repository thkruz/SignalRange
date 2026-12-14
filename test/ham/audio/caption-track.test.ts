import { alignPhrasesToSilences, CaptionTrack, splitSentences } from '@app/ham/audio/caption-track';
import { describe, expect, it } from 'vitest';

describe('caption track', () => {
  it('splits sentences', () => {
    expect(splitSentences('Good evening. This is a test!  Over?')).toEqual(['Good evening.', 'This is a test!', 'Over?']);
  });

  it('aligns phrases to the longest pauses', () => {
    const fs = 8000;
    const buf = new Float32Array(fs * 5);
    // Tone bursts: 0.2-1.4 s, 1.5-1.9 s (short gap inside phrase 1), 2.6-3.4 s, 4.0-4.8 s
    const bursts: [number, number][] = [
      [0.2, 1.4],
      [1.5, 1.9],
      [2.6, 3.4],
      [4.0, 4.8],
    ];
    for (const [a, b] of bursts) {
      for (let i = Math.round(a * fs); i < Math.round(b * fs); i++) {
        buf[i] = 0.5 * Math.sin(i * 0.3);
      }
    }
    const copy = Float32Array.from(buf);
    const cues = alignPhrasesToSilences(buf, fs, ['One.', 'Two.', 'Three.']);
    expect(buf).toEqual(copy);
    expect(cues.map((c) => c.text)).toEqual(['One.', 'Two.', 'Three.']);
    expect(cues[0].startS).toBeCloseTo(0.2, 1);
    expect(cues[0].endS).toBeCloseTo(1.9, 1);
    expect(cues[1].startS).toBeCloseTo(2.6, 1);
    expect(cues[2].endS).toBeCloseTo(4.8, 1);

    const track = new CaptionTrack(cues);
    expect(track.cueAt(1.0)?.text).toBe('One.');
    expect(track.cueAt(2.2)).toBeNull();
    expect(track.cueAt(4.5)?.text).toBe('Three.');
    expect(track.indexAt(3.0)).toBe(1);
    expect(track.cueAt(6)).toBeNull();
  });
});
