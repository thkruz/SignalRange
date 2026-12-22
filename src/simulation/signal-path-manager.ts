import { TapPoint } from '@app/equipment/rf-front-end/coupler-module/tap-points';
import { RFFrontEndCore } from '@app/equipment/rf-front-end/rf-front-end-core';
import { dB, dBm, Hertz } from '@app/types';
import { antennaNoiseAtLnaK, externalNoiseDbm, gainToTapDb, noiseAtTapDbm, type SignalPathState, systemNoiseK, thermalNoiseDbm, totalRxGainDb } from '@klgs/equipment';

/**
 * Gain and noise along the RF front end, worked out by klgs from the live
 * settings of the devices and the antenna.
 */
export class SignalPathManager {
  constructor(private readonly rfFrontEnd_: RFFrontEndCore) {}

  /** The chain as set now. The antenna is read live, so a reading between steps sees where it points. */
  private get path_(): SignalPathState {
    const { antenna, device } = this.rfFrontEnd_;
    return {
      ...device.pathState(),
      antenna: antenna && {
        isPowered: antenna.state.isPowered,
        noiseAtLnaK: antenna.systemNoise().antennaAtLnaK,
        fallbackReceiverNoiseFigureDb: antenna.config?.lnaNF_dB ?? 1.0,
      },
    };
  }

  /** System noise temperature at the LNA input, K */
  systemNoiseK(): number {
    return systemNoiseK(this.path_);
  }

  /** Antenna noise at the LNA input, K, with any fault loss ahead of the LNA included */
  antennaNoiseAtLnaK(): number {
    return antennaNoiseAtLnaK(this.path_);
  }

  /** Receive gain from the LNA input to the AGC output, dB */
  getTotalRxGain(): dB {
    return totalRxGainDb(this.path_) as dB;
  }

  /** Noise in the IF filter's bandwidth at the AGC output, dBm */
  getExternalNoise(): dBm {
    return externalNoiseDbm(this.path_) as dBm;
  }

  /** Noise in the IF filter's bandwidth referred to the LNA input, dBm */
  getNoiseFloorIfRx(): { isInternalNoiseGreater: boolean; noiseFloor: dBm } {
    const path = this.path_;
    return { isInternalNoiseGreater: false, noiseFloor: thermalNoiseDbm(systemNoiseK(path), path.filter.bandwidthMHz * 1e6) as dBm };
  }

  /** Noise at a tap over a bandwidth, before the gain up to the tap (add `getTotalGainTo`) */
  getNoiseFloorAt(tapPoint: TapPoint, bandwidth: Hertz): { noiseFloorNoGain: dBm; shouldApplyGain: boolean } {
    return { noiseFloorNoGain: noiseAtTapDbm(this.path_, tapPoint, bandwidth) as dBm, shouldApplyGain: true };
  }

  /** Gain from the LNA input (receive) or the modem (transmit) to a tap, dB */
  getTotalGainTo(tapPoint: TapPoint): dB {
    return gainToTapDb(this.path_, tapPoint) as dB;
  }
}
