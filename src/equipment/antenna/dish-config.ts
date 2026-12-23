import type { DishConfig } from '@klgs/equipment';
import type { AntennaConfig } from './antenna-configs';

/** Spillover noise temperature, K, when a config gives none: a wire antenna sees far more ground than a dish */
const DEFAULT_SPILLOVER_K = { parabolic: 5, fixed: 60 };

/**
 * An antenna config seen as a klgs dish config. A live view: it reads the
 * config on each access, so swapping or editing the config needs no rebuild.
 */
export function dishConfigView(config: () => AntennaConfig): Readonly<DishConfig> {
  return {
    get name() {
      return config().name;
    },
    get diameterM() {
      return config().diameter;
    },
    get efficiency() {
      return config().efficiency ?? 0.65;
    },
    get minRxHz() {
      return config().minRxFrequency;
    },
    get maxRxHz() {
      return config().maxRxFrequency;
    },
    get minTxHz() {
      return config().minTxFrequency;
    },
    get maxTxHz() {
      return config().maxTxFrequency;
    },
    get feedLossDb() {
      return config().feedLoss ?? 0;
    },
    get feedLossModel() {
      return config().feedLossModel;
    },
    get surfaceRmsM() {
      return config().surfaceRms_m;
    },
    get blockageFraction() {
      return config().blockageFraction;
    },
    get xpdDb() {
      return config().xpd_dB;
    },
    get polType() {
      return config().polType;
    },
    get circularCrossPolLossDb() {
      return config().circularCrossPolLoss_dB;
    },
    get kBeamDeg() {
      return config().kBeamConst;
    },
    get patternModel() {
      return config().patternModel;
    },
    get pointingSigmaDeg() {
      return config().pointingSigma_deg;
    },
    get spilloverK() {
      return config().spilloverK ?? DEFAULT_SPILLOVER_K[config().gainModel === 'fixed' ? 'fixed' : 'parabolic'];
    },
    get feedPhysicalK() {
      return config().rxPhysTemp_K;
    },
    get lnaNoiseFigureDb() {
      return config().lnaNF_dB;
    },
  };
}
