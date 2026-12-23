import { Degrees } from 'ootk';
import { SignalOrigin } from './signal-origin';

/**
 * Represents a distinct type.
 *
 * This type is used to create new types based on existing ones, but with a
 * unique identifier. This can be useful for creating types that are
 * semantically different but structurally the same.
 * @template T The base type from which the distinct type is created.
 * @template DistinctName A unique identifier for the distinct type.
 * __TYPE__ A property that holds the unique identifier for the
 * distinct type.
 */
type Distinct<T, DistinctName> = T & { __TYPE__: DistinctName };

/** Frequency in Hz */
export type Hertz = Distinct<number, 'Hertz'>;
/** Frequency in Mhz */
export type MHz = Distinct<number, 'MHz'>;
/** Decibels */
export type dB = Distinct<number, 'dB'>;
/** Decibels Watts */
export type dBW = Distinct<number, 'dBW'>;
/** Decibels Milliwatts */
export type dBm = Distinct<number, 'dBm'>;
/** Decibel-isotropic gain */
export type dBi = Distinct<number, 'dBi'>;
/** Decibels Full Scale (relative to ADC clipping point) */
export type dBFS = Distinct<number, 'dBFS'>;
/** Angular velocity in degrees per second */
export type DegreesPerSecond = Distinct<number, 'DegreesPerSecond'>;
/** Radio Frequency in Hz */
export type RfFrequency = Distinct<Hertz, 'RfFrequency'>;
/** Intermediate Frequency in Hz */
export type IfFrequency = Distinct<Hertz, 'IfFrequency'>;

export interface BaseSignal {
  /** Signal ID */
  signalId: string;
  /** Server ID */
  serverId: number;
  /** Target satellite ID */
  noradId: number;
  /** Signal power in dBm */
  power: dBm;
  /** Bandwidth in Hz */
  bandwidth: Hertz;
  /**
   * Bandwidth the carrier was transmitted with, Hz, kept when a filter clips `bandwidth` to its passband.
   * The symbol rate follows from this, not from the clipped width. Undefined: never clipped (equal to `bandwidth`).
   */
  occupiedBandwidth?: Hertz;
  /** Modulation type */
  modulation: ModulationType;
  /** Forward Error Correction type */
  fec: FECType;
  /** Signal polarization */
  polarization: null | 'H' | 'V' | 'LHCP' | 'RHCP';
  /** Signal rotation degrees, this represents the satellites or antenna orientation off of 0 degrees */
  rotation?: Degrees;
  /** url of the video feed */
  feed: string;
  /** whether the signal is degraded */
  isDegraded: boolean;
  /**
   * Phase-noise plateau the carrier has picked up from the LOs it went
   * through, dBc/Hz (power sum; Phase 19.6). Undefined: clean.
   */
  phaseNoiseDbcHz?: number;
  /**
   * C/N0 a relayed carrier picked up before it left the satellite (uplink
   * thermal noise and transponder intermodulation), dB-Hz (Phase 19.3). The
   * receiver adds it to its own noise. Undefined: nothing upstream (a beacon,
   * a carrier the satellite generates itself).
   */
  upstreamCn0DbHz?: number;
  /** An amplifier intermodulation product or regrowth shoulder, not a carrier (Phase 19.6) */
  isDistortion?: boolean;
  /** Power a notch took off this carrier, dB (the analyzer draws the slice, not a lower carrier) */
  notchLossDb?: number;
  /** whether the signal is an image instead of a video */
  isImage?: boolean;
  /** whether the signal is from an external source */
  isExternal?: boolean;
  /** This is the last device in the signal chain */
  origin: SignalOrigin;
  /** Noise floor in dBm */
  noiseFloor: dBm;
  /** Culmative gain in dBi being applied so far in path
   * This is both the loss from path and gain from devices
   * This is used to apply culmulative gain in spectrum visualization
   */
  gainInPath: dBi;
}

export interface RfSignal extends BaseSignal {
  /** RF frequency */
  frequency: RfFrequency;
  /** Where a third-party uplink is radiated from, when the scenario gives a position (degrees; never rendered) */
  emitterSite?: { latitude: number; longitude: number };
}

export interface IfSignal extends BaseSignal {
  /** IF frequency */
  frequency: IfFrequency;
  /** Downconverted with the LO above RF: the IF spectrum is mirrored (phase 51 AMP-LNB-01) */
  isSpectrumInverted?: boolean;
}

export interface Satellite {
  /** NORAD Satellite Catalog Id */
  noradId: number;
  /** Satellite  Name */
  name: string;
  /** Frequency offset */
  offset: number; // Hz
}

export interface Team {
  id: number;
  name: string;
}

export interface Server {
  id: number;
  name: string;
}

export type ModulationType = 'BPSK' | 'QPSK' | '8QAM' | '16QAM' | 'null';
export type FECType = '1/2' | '2/3' | '3/4' | '5/6' | '7/8' | 'null';

export interface User {
  id: number;
  team_id: number;
  server_id: number;
  username?: string;
}
