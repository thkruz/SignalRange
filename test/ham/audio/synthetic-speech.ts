/**
 * Deterministic speech-like test signal: a voiced harmonic series with a
 * wandering pitch and formant weighting, syllable envelopes, short fricative
 * noise bursts and pauses. Enough spectral and level structure for the FM
 * chain to behave as it does on a real recording.
 */
export function syntheticSpeech(seconds: number, sampleRate = 24000): Float32Array {
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  let phase = 0;
  let seed = 12345;
  const rand = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;

    return seed / 0x7fffffff - 0.5;
  };
  const formants = [600, 1200, 2500];
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const f0 = 130 + 25 * Math.sin(2 * Math.PI * 0.7 * t) + 10 * Math.sin(2 * Math.PI * 3.1 * t);
    phase += (2 * Math.PI * f0) / sampleRate;
    let voiced = 0;
    for (let h = 1; h * f0 < 3400; h++) {
      const f = h * f0;
      let g = 0;
      for (const fm of formants) {
        g += 1 / (1 + ((f - fm) / 150) ** 2);
      }
      voiced += (g / h ** 0.3) * Math.sin(h * phase);
    }
    // Syllables at ~4 Hz, grouped into 1.6 s phrases with 0.4 s pauses.
    const inPhrase = t % 2 < 1.6;
    const syll = Math.max(0, Math.sin(2 * Math.PI * 4 * t)) ** 0.6;
    const fric = (t * 4) % 1 > 0.82 ? rand() * 0.8 : 0;
    out[i] = inPhrase ? 0.25 * (voiced * syll + fric) : 0;
  }

  return out;
}
