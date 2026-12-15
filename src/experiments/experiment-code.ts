/**
 * @file experiment-code - Normalise and validate five-character experiment codes
 * @description Codes use a 25-symbol alphabet with no look-alike characters (no B, I, L, O, S, Z,
 * 0, 1, 2, 5 or 8), are case-insensitive, and may be pasted with spaces or separators.
 */

export const EXPERIMENT_CODE_ALPHABET = 'ACDEFGHJKMNPQRTUVWXY34679';
export const EXPERIMENT_CODE_LENGTH = 5;

/** Whitespace and the separators people paste or type between groups */
const SEPARATORS_RE = /[\s\-‐-―−_.,:;/\\|·•'"`]/gu;
const VALID_CODE_RE = /^[ACDEFGHJKMNPQRTUVWXY34679]{5}$/u;

export type NormalizedCode = { ok: true; code: string } | { ok: false; reason: 'empty' | 'length' | 'characters'; message: string; invalidChars?: string[] };

/** True when `code` is already in normalised form and well formed. */
export function isWellFormedExperimentCode(code: string): boolean {
  return VALID_CODE_RE.test(code);
}

export function normalizeExperimentCode(raw: string): NormalizedCode {
  const compact = (raw ?? '').normalize('NFKC').replace(SEPARATORS_RE, '').toUpperCase();

  if (compact.length === 0) {
    return { ok: false, reason: 'empty', message: 'Type the five-character experiment code.' };
  }

  const invalidChars = [...new Set([...compact].filter((ch) => !EXPERIMENT_CODE_ALPHABET.includes(ch)))];

  if (invalidChars.length > 0) {
    return {
      ok: false,
      reason: 'characters',
      invalidChars,
      message: `Experiment codes never use ${invalidChars.map((c) => `"${c}"`).join(', ')}. They contain no B, I, L, O, S or Z and no 0, 1, 2, 5 or 8. Check the code against the companion app.`,
    };
  }

  if (compact.length !== EXPERIMENT_CODE_LENGTH) {
    return {
      ok: false,
      reason: 'length',
      message: `Experiment codes have ${EXPERIMENT_CODE_LENGTH} characters; this one has ${compact.length}. Check the code against the companion app.`,
    };
  }

  return { ok: true, code: compact };
}
