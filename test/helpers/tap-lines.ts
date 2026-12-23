import type { AnalyzerLine } from '@klgs/equipment';

/** One line of an analyzer tap. Parts left out give a quiet line without a coupler loss or a notch. */
export const tapLine = (part: Partial<AnalyzerLine> = {}): AnalyzerLine => ({
  carriers: [],
  noiseDbm: () => Number.NEGATIVE_INFINITY,
  couplingLossDb: 0,
  notches: [],
  ...part,
});
