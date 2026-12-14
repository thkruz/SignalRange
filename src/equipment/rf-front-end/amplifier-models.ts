/**
 * Memoryless power-amplifier models (Phase 19.6).
 *
 * Two classic AM/AM (and AM/PM) characteristics, both parameterised by the
 * small-signal gain and the saturated output power:
 *
 * - **Rapp** (SSPA; C. Rapp, "Effects of HPA-nonlinearity on a 4-DPSK/OFDM
 *   signal", 1991): Pout = G·Pin / (1 + (G·Pin/Psat)^s)^(1/s), no AM/PM. The
 *   smoothness s sets how far P1dB sits below Psat (s = 2: 2.16 dB).
 * - **Saleh** (TWTA; A. A. M. Saleh, "Frequency-independent and
 *   frequency-dependent nonlinear models of TWT amplifiers", IEEE Trans.
 *   Commun. 29(11), 1981): A(r) = α r / (1 + β r²), Φ(r) = αφ r² / (1 + βφ r²)
 *   with the normalised αφ = π/3, βφ = 1. P1dB sits 4.12 dB below Psat and the
 *   output falls again past saturation (overdrive).
 *
 * Powers are in dBm (instantaneous envelope power = amplitude², mW). The
 * two-tone intermodulation ratio is computed numerically from the model (the
 * Fourier coefficients of the output envelope for two equal tones), so it is
 * exact for the model at any drive, and reduces to the textbook third-order
 * result in the small-signal limit (see test/reference/rf-modules.reference.test.ts).
 *
 * The curves, P1dB, closed-form inverse and two-tone integral come from rftk
 * (`@rftk`, amplifier/models.ts and amplifier/intermodulation.ts). This file
 * keeps SignalRange policy only: the default Saleh AM/PM shape (DEV-RF-07),
 * the 0.7 dB floor on a datasheet P1dB-to-Psat gap, null for an unreachable
 * target, and the SSPA OIP3 floor on C/IM3 (DEV-RF-07).
 */
import {
  carrierToIm3FromOip3Db,
  type AmplifierModel as RftkAmplifierModel,
  amplifierFromDatasheet as rftkAmplifierFromDatasheet,
  compressionDb as rftkCompressionDb,
  envelopeResponse as rftkEnvelopeResponse,
  inputForOutputDbm as rftkInputForOutputDbm,
  outputPowerDbm as rftkOutputPowerDbm,
  p1dbBelowPsatDb as rftkP1dbBelowPsatDb,
  p1dbDbm as rftkP1dbDbm,
  rappSmoothnessForGap as rftkRappSmoothnessForGap,
  twoToneResponse as rftkTwoToneResponse,
} from '@rftk';

export type AmplifierModelKind = 'rapp' | 'saleh';

export interface AmplifierModel {
  readonly kind: AmplifierModelKind;
  /** Small-signal power gain, dB */
  readonly gainDb: number;
  /** Saturated output power, dBm */
  readonly psatDbm: number;
  /** Rapp smoothness (ignored for Saleh) */
  readonly smoothness: number;
}

/**
 * Saleh AM/PM coefficients (normalised, radians): SignalRange's empirical
 * shape, not Saleh's fitted values (DEV-RF-07). rftk takes AM/PM explicitly.
 */
const SALEH_AM_PM = { alphaPhi: Math.PI / 3, betaPhi: 1 } as const;

/** The same model as rftk's, with SignalRange's AM/PM shape for a Saleh curve */
function toRftk(model: AmplifierModel): RftkAmplifierModel {
  return model.kind === 'saleh' ? { ...model, amPm: SALEH_AM_PM } : model;
}

/**
 * Output envelope amplitude (sqrt mW) and phase (rad) for an input envelope
 * amplitude r (sqrt mW). rftk `envelopeResponse`.
 */
export function envelopeResponse(model: AmplifierModel, r: number): { amplitude: number; phase: number } {
  if (!(r > 0)) {
    return { amplitude: 0, phase: 0 };
  }

  return rftkEnvelopeResponse(toRftk(model), r);
}

/** Single-carrier (CW) output power, dBm, for an input power, dBm. rftk `outputPowerDbm`. */
export function outputPowerDbm(model: AmplifierModel, inputDbm: number): number {
  if (!Number.isFinite(inputDbm)) {
    return Number.NEGATIVE_INFINITY;
  }

  return rftkOutputPowerDbm(toRftk(model), inputDbm);
}

/** Compression (small-signal gain minus actual gain) at an input power, dB. rftk `compressionDb`. */
export function compressionDb(model: AmplifierModel, inputDbm: number): number {
  return rftkCompressionDb(toRftk(model), inputDbm);
}

/** How far P1dB sits below Psat for a model shape, dB (exact, 4.115145 dB for Saleh). rftk `p1dbBelowPsatDb`. */
export function p1dbBelowPsatDb(kind: AmplifierModelKind, smoothness = 2): number {
  return rftkP1dbBelowPsatDb(kind, smoothness);
}

/** The Rapp smoothness that puts P1dB `gapDb` below Psat (gap 0.6-15 dB; throws outside). rftk `rappSmoothnessForGap`. */
export function rappSmoothnessForGap(gapDb: number): number {
  return rftkRappSmoothnessForGap(gapDb);
}

/**
 * Build a model from P1dB (and optionally Psat), the way a datasheet states it.
 * Without a Psat a Rapp model takes smoothness 2 (P1dB 2.16 dB under Psat);
 * a stated gap below 0.7 dB is floored at 0.7 (SignalRange policy).
 */
export function amplifierFromDatasheet(kind: AmplifierModelKind, gainDb: number, p1dbDbm: number, psatDbm?: number): AmplifierModel {
  if (kind === 'saleh') {
    const { psatDbm: saleh } = rftkAmplifierFromDatasheet({ kind, gainDb, p1dbDbm });

    return { kind, gainDb, psatDbm: saleh, smoothness: 1 };
  }
  const gap = psatDbm === undefined ? p1dbBelowPsatDb('rapp', 2) : Math.max(0.7, psatDbm - p1dbDbm);
  const smoothness = psatDbm === undefined ? 2 : rappSmoothnessForGap(gap);

  return { kind, gainDb, psatDbm: p1dbDbm + gap, smoothness };
}

/** The model's own P1dB, dBm (output). rftk `p1dbDbm`. */
export function p1dbDbm(model: AmplifierModel): number {
  return rftkP1dbDbm(toRftk(model));
}

/**
 * Input power (dBm) that gives `targetOutputDbm` on the rising part of the
 * curve, or null if the target is above what the model can deliver. The
 * inverse itself is rftk's closed form `inputForOutputDbm`.
 */
export function inputForOutputDbm(model: AmplifierModel, targetOutputDbm: number): number | null {
  // The peak of the curve: Rapp approaches Psat; Saleh peaks at Psat exactly
  if (targetOutputDbm >= model.psatDbm - 1e-6) {
    return null;
  }

  return rftkInputForOutputDbm(toRftk(model), targetOutputDbm);
}

/**
 * Third-order intercept of a solid-state amplifier over its P1dB, dB: the
 * datasheet rule of thumb (a pure cubic gives 9.6 dB). The Rapp AM/AM curve
 * has no third-order term, so on its own it reads unrealistically clean IM3
 * well below compression (it rises 4 dB per dB, from fifth order); SSPA
 * datasheets quote IM3 from an OIP3 near P1dB + 10 dB (DEV-RF-07).
 */
export const SSPA_OIP3_OVER_P1DB_DB = 10;

/**
 * Two-tone C/IM3 (dB, positive) an amplifier shows at a composite drive: the
 * model's own two-tone result, and for a Rapp (SSPA) model never better than
 * the third-order intercept line 2 (OIP3 - Pout per tone) with
 * OIP3 = P1dB + 10 dB (rftk `carrierToIm3FromOip3Db`).
 */
export function carrierToIm3Db(model: AmplifierModel, totalInputDbm: number): number {
  const twoTone = twoToneResponse(model, totalInputDbm);
  if (model.kind !== 'rapp') {
    return twoTone.carrierToIm3Db;
  }
  const oip3Dbm = p1dbDbm(model) + SSPA_OIP3_OVER_P1DB_DB;

  return Math.min(twoTone.carrierToIm3Db, carrierToIm3FromOip3Db({ perToneOutputDbm: twoTone.perToneOutputDbm, oip3Dbm }));
}

/**
 * Two equal tones through the model, at a total (two-tone) input power
 * (rftk `twoToneResponse`: Fourier components of the output envelope over one
 * beat period).
 *
 * @returns per-tone output power (dBm), IM3 product power (dBm, each side) and
 *   C/IM3 (dB, positive)
 */
export function twoToneResponse(model: AmplifierModel, totalInputDbm: number): { perToneOutputDbm: number; im3Dbm: number; carrierToIm3Db: number } {
  if (totalInputDbm === Number.NEGATIVE_INFINITY) {
    return { perToneOutputDbm: Number.NEGATIVE_INFINITY, im3Dbm: Number.NEGATIVE_INFINITY, carrierToIm3Db: Number.POSITIVE_INFINITY };
  }

  return rftkTwoToneResponse(toRftk(model), totalInputDbm);
}
