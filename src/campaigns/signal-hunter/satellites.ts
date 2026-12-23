import { OrbitalObserver, OrbitalSatellite } from '@app/equipment/satellite/orbital-satellite';
import { TransponderConfig } from '@app/equipment/satellite/satellite';
import type { TransponderPhysics } from '@app/equipment/satellite/transponder-model';
import { SignalOrigin } from '@app/signal-origin';
import type { dBi, dBm, FECType, Hertz, ModulationType, RfFrequency } from '@app/types';
import type { Degrees, Kilometers, TleLine1, TleLine2 } from 'ootk';

/** C-band transponder physics for the SENTRY birds (phase 19.3) */
const SENTRY_C_BAND_TRANSPONDER: Partial<TransponderPhysics> = { sfdDbwM2: -87, gOverTDbK: 0, satEirpDbw: 34, amplifier: 'twta', gainMode: 'fgm' };

/**
 * Campaign 5 (Signal Hunter) satellite roster.
 *
 * Two SGP4-propagated GEO birds (real az/el/range from TLEs, same physics as
 * Campaign 2's LEO fleet - not the faked figure-8 GEO of Campaign 1). Both are
 * inclined (3.0 / 4.5 deg) so their subpoints trace sizeable daily figure-8s.
 * That N-S velocity is deliberate: it rotates the FDOA gradient off the TDOA
 * gradient so the emitter's LATITUDE is observable (a near-equatorial pair
 * leaves the N-S fix ambiguous), and it makes successive FDOA measurements
 * rotate the line of position so the fix tightens over the collection.
 *
 * TLEs authored by scripts/author-tle-signal-hunter.mjs against the
 * 2027-09-01 06:00:00 UTC scenario epoch (see that script for geometry +
 * TDOA/FDOA observability validation):
 * - SENTRY-7 (victim): slot 100.2W, el 47.1 deg / az 172.5 from the station
 * - SENTRY-9 (adjacent collector): slot 98.1W, el 48.1 deg / az 168.7
 *
 * Frequency plan (C-band):
 * - Allied service carrier: downlink 3785 MHz, H-pol
 * - Hostile uplinks (interferenceEvents, authored per scenario): V-pol up (TP-1 reverses it, so H down), inside the
 *   SENTRY-7 TP-1 passband (5990-6030 MHz), translated down by 2225 MHz. Scenario 1:
 *   6021 MHz -> 3796 MHz downlink -> 1354 MHz IF
 * - Station LNB LO 5150 MHz: 3785 MHz -> 1365 MHz IF; hostile IFs fall at 1354-1374 MHz
 */

/** Peterson Annex ground station observer (Colorado) used for relative telemetry */
export const petersonObserver: OrbitalObserver = {
  name: 'Peterson Annex',
  lat: 38.82 as Degrees,
  lon: -104.7 as Degrees,
  alt: 1.9 as Kilometers,
};

/** Victim satellite whose transponder is being jammed. */
export const sentry7Satellite = new OrbitalSatellite(
  'SENTRY-7',
  71001,
  [], // No interactive uplink traffic; the jammer is injected via interferenceEvents
  [], // Downlink carrier defined as a transponder beacon below
  {
    tle1: '1 71001U 27200A   27244.25000000  .00000010  00000-0  00000-0 0  9997' as TleLine1,
    tle2: '2 71001   3.0000 288.0000 0001000  90.0000 312.0000  1.00273791123453' as TleLine2,
    observer: petersonObserver,
    isDopplerEnabled: false, // GEO: negligible Doppler; keep the carrier stationary on the SA
  },
  {
    rotation: 0 as Degrees,
    ephemerisErrorAz: 0.02 as Degrees,
    ephemerisErrorEl: 0.02 as Degrees,
    transponderConfigs: [
      {
        id: 'TP-1',
        uplinkCenterFrequency: 6010e6 as RfFrequency, // passband 5990-6030 MHz
        physics: SENTRY_C_BAND_TRANSPONDER,
        bandwidth: 40e6 as Hertz,
        frequencyOffset: 2.225e9 as Hertz, // uplink 6021 -> downlink 3796 (scenario 1 interferer)
        polarization: 'H',
        // Allied service carrier (direct downlink, modeled as a transponder beacon)
        beacon: {
          frequency: 3785e6 as RfFrequency,
          signalId: 'SENTRY-7-SERVICE',
          serverId: 1,
          noradId: 71001,
          // Service-carrier EIRP. 20 dBm put it 15.6 dB under the 9 m dish's noise, below the antenna's -10 dB C/N floor, so it
          // never reached the analyzer (phase 47 N3); 50 dBm is about 14 dB C/N at PA-22's 9 m dish.
          power: 50 as dBm,
          bandwidth: 8e6 as Hertz,
          modulation: 'QPSK' as ModulationType,
          fec: '3/4' as FECType,
          polarization: 'H',
          feed: '',
          isDegraded: false,
          origin: SignalOrigin.TRANSMITTER,
          noiseFloor: null,
          gainInPath: 0 as dBi,
        },
      } as TransponderConfig,
      {
        // Same passband as TP-1, opposite polarization: takes V uplinks and reverses them to H, the polarization PA-22's
        // OMT receives. A hostile uplink authored H is accepted by TP-1 and comes down V, 29 dB under the analyzer
        // (phase 47 P33 B1), so every relayed uplink in this campaign is authored V and rides this transponder.
        id: 'TP-1V',
        uplinkCenterFrequency: 6010e6 as RfFrequency,
        physics: SENTRY_C_BAND_TRANSPONDER,
        bandwidth: 40e6 as Hertz,
        frequencyOffset: 2.225e9 as Hertz,
        polarization: 'V',
      } as TransponderConfig,
    ],
  }
);

/** Adjacent satellite used as the sidelobe collector for the correlation pair. */
export const sentry9Satellite = new OrbitalSatellite(
  'SENTRY-9',
  71002,
  [],
  [],
  {
    tle1: '1 71002U 27200A   27244.25000000  .00000010  00000-0  00000-0 0  9998' as TleLine1,
    tle2: '2 71002   4.5000 198.0000 0001000  90.0000  44.0000  1.00273791123452' as TleLine2,
    observer: petersonObserver,
    isDopplerEnabled: false,
  },
  {
    rotation: 0 as Degrees,
    ephemerisErrorAz: 0.02 as Degrees,
    ephemerisErrorEl: 0.02 as Degrees,
    transponderConfigs: [
      {
        id: 'TP-1',
        uplinkCenterFrequency: 6250e6 as RfFrequency,
        physics: SENTRY_C_BAND_TRANSPONDER,
        bandwidth: 36e6 as Hertz,
        frequencyOffset: 2.225e9 as Hertz,
        polarization: 'H',
        beacon: {
          frequency: 4005e6 as RfFrequency,
          signalId: 'SENTRY-9-BEACON',
          serverId: 1,
          noradId: 71002,
          // 0 dBm gave 3 dB C/N on the 9 m dish, too weak to read as a beacon; 10 dBm gives about 13 dB
          power: 10 as dBm,
          bandwidth: 1e3 as Hertz,
          modulation: 'CW' as ModulationType,
          fec: 'null' as FECType,
          polarization: 'H',
          feed: '',
          isDegraded: false,
          origin: SignalOrigin.TRANSMITTER,
          noiseFloor: null,
          gainInPath: 0 as dBi,
        },
      } as TransponderConfig,
    ],
  }
);
