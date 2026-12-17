/**
 * Legacy Butterworth band-pass and order-n notch power responses.
 *
 * Copied from rftk 8fc56ef (src/filters/butterworth.ts: butterworthBandpassPowerRatio, notchPowerRatio,
 * prepareButterworthBandpass, prepareNotch, plus the validation helpers they use). rftk is AGPL and shares this
 * project's owner. SignalRange keeps this module so its notch and band-pass behaviour stays exactly as it was while
 * the rftk pin moves; it is removed when the planned filter migration to rftk's current filter models is done.
 *
 * Do not edit the arithmetic. Band-pass: |H|^2 = 1 / (1 + |x|^(2n)), x = (f - f0) / (W / 2), linear-frequency
 * narrow-band mapping. Notch: |H|^2 = 1 - (1 - 10^(-D/10)) * B(f).
 */

class LegacyFilterDomainError extends RangeError {
  override name = 'RftkDomainError';
}

function requireFinite(name: string, value: number): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new LegacyFilterDomainError(`${name} must be a finite number, got ${value}`);
  }
}

function requirePositive(name: string, value: number, unit: string): void {
  requireFinite(name, value);
  if (!(value > 0)) {
    throw new LegacyFilterDomainError(`${name} = ${value} ${unit} must be > 0`);
  }
}

function requireNonNegative(name: string, value: number, unit: string): void {
  requireFinite(name, value);
  if (!(value >= 0)) {
    throw new LegacyFilterDomainError(`${name} = ${value} ${unit} must be >= 0`);
  }
}

function requireOrder(order: number): void {
  requireFinite('order', order);
  if (!Number.isInteger(order) || order < 1) {
    throw new LegacyFilterDomainError(`order = ${order} must be an integer >= 1`);
  }
}

export interface BandpassParams {
  /** Frequency at which the response is evaluated, Hz. */
  frequencyHz: number;
  /** Centre frequency f0, Hz. */
  centreHz: number;
  /** Full -3 dB bandwidth W, Hz. */
  bandwidthHz: number;
  /** Number of poles of the low-pass prototype (integer >= 1). */
  order: number;
}

export interface NotchParams extends BandpassParams {
  /** Depth at the notch centre, dB (>= 0; 0 is no notch). */
  depthDb: number;
}

/** Butterworth band-pass power transmission |H|^2 (linear, 1 at centre, 1/2 at f0 +/- W/2). */
export function butterworthBandpassPowerRatio(p: BandpassParams): number {
  requireFinite('frequencyHz', p.frequencyHz);
  requireFinite('centreHz', p.centreHz);
  requirePositive('bandwidthHz', p.bandwidthHz, 'Hz');
  requireOrder(p.order);
  const x = (p.frequencyHz - p.centreHz) / (p.bandwidthHz / 2);

  return 1 / (1 + Math.abs(x) ** (2 * p.order));
}

/**
 * Notch power transmission: the complement of the Butterworth shape,
 * |H|^2 = 1 - (1 - 10^(-D/10)) * B(f). Equals 10^(-D/10) at the centre and tends to 1 far away.
 */
export function notchPowerRatio(p: NotchParams): number {
  requireNonNegative('depthDb', p.depthDb, 'dB');
  const floor = 10 ** (-p.depthDb / 10);

  return 1 - (1 - floor) * butterworthBandpassPowerRatio(p);
}

/** Prepared band-pass: validates once and returns f -> |H(f)|^2, bit-identical to {@link butterworthBandpassPowerRatio}. */
export function prepareButterworthBandpass(p: Omit<BandpassParams, 'frequencyHz'>): (frequencyHz: number) => number {
  requireFinite('centreHz', p.centreHz);
  requirePositive('bandwidthHz', p.bandwidthHz, 'Hz');
  requireOrder(p.order);
  const { centreHz, order } = p;
  const halfWidthHz = p.bandwidthHz / 2;
  const twoN = 2 * order;

  return (frequencyHz: number): number => {
    if (!Number.isFinite(frequencyHz)) {
      requireFinite('frequencyHz', frequencyHz);
    }
    const x = (frequencyHz - centreHz) / halfWidthHz;

    return 1 / (1 + Math.abs(x) ** twoN);
  };
}

/** Prepared notch (see {@link prepareButterworthBandpass}); bit-identical to {@link notchPowerRatio}. */
export function prepareNotch(p: Omit<NotchParams, 'frequencyHz'>): (frequencyHz: number) => number {
  requireNonNegative('depthDb', p.depthDb, 'dB');
  const shape = prepareButterworthBandpass(p);
  const notchFraction = 1 - 10 ** (-p.depthDb / 10);

  return (frequencyHz: number): number => 1 - notchFraction * shape(frequencyHz);
}
