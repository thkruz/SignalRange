/**
 * Characterization of the LNA + mixer Friis cascade in LNBModuleCore.updateNoiseTemperature_ (S2 rftk adoption).
 * Expected values were captured from the pre-swap code and must not move when the local formula becomes cascadeNoise.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LNBModuleCore } from '../../../../src/equipment/rf-front-end/lnb-module/lnb-module-core';
import { RFFrontEndCore } from '../../../../src/equipment/rf-front-end/rf-front-end-core';
import { createRFFrontEnd } from '../../../../src/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '../../../../src/events/event-bus';
import { Events } from '../../../../src/events/events';

const lnaNfs = [0, 0.1, 0.6, 1, 3, 10, 40, 100, -1, Number.NaN, Number.POSITIVE_INFINITY];
const mixerNfs = [0, 1, 6, 16, 30, 80, 150, -3, Number.NaN];
const cases: Array<[number, number]> = [];
for (const l of lnaNfs) {
  for (const m of mixerNfs) {
    cases.push([l, m]);
  }
}
const EXPECTED: number[] = [
  0,
  0.000037544184710058824,
  0.0004322553973025056,
  0.005627553973025556,
  0.14485500000000015,
  289999.99710000004,
  2899999999999.997,
  -0.00007232785112408213,
  NaN,
  0.03377483880709344,
  0.0338123829918035,
  0.034207094204395945,
  0.039402392780119,
  0.17862983880709357,
  290000.67259677616,
  2900000000000.673,
  0.033702510955969524,
  NaN,
  0.21482275117048008,
  0.21486029535519016,
  0.2152550065677826,
  0.22045030514350564,
  0.35967775117048023,
  290004.29355502344,
  2900000000004.2935,
  0.2147504233193562,
  NaN,
  0.37544184710154255,
  0.37547939128625263,
  0.37587410249884506,
  0.38106940107456816,
  10.405936942030856,
  290007.50593694206,
  2900000000007.506,
  0.3753695192504186,
  NaN,
  28.862607134097505,
  28.863358017791708,
  28.871252242043557,
  28.975158213558018,
  31.75970713409751,
  290028.85970713414,
  2900000000028.86,
  28.861160577075026,
  NaN,
  261,
  261.00075088369425,
  261.0086451079461,
  261.11255107946056,
  263.8971,
  290260.99710000004,
  2900000000260.997,
  260.9985534429775,
  NaN,
  289971,
  289971.00075088366,
  289971.0086451079,
  289971.1125510795,
  289973.8971,
  579970.9971000002,
  2900000289970.997,
  289970.99855344294,
  NaN,
  289999999971,
  289999999971.0008,
  289999999971.00867,
  289999999971.11255,
  289999999973.8971,
  290000289970.99713,
  3189999999970.997,
  289999999970.9986,
  NaN,
  -0.2982240596497918,
  -0.2981865154650816,
  -0.29779180425248936,
  -0.29259650567676615,
  -0.15336905964979186,
  289994.03261880705,
  2899999999994.0327,
  -0.2982963875009159,
  NaN,
  NaN,
  NaN,
  NaN,
  NaN,
  NaN,
  NaN,
  NaN,
  NaN,
  NaN,
  Infinity,
  Infinity,
  Infinity,
  Infinity,
  Infinity,
  Infinity,
  Infinity,
  Infinity,
  NaN,
];
const relDiff = (a: number, b: number): number => (a === b || (Number.isNaN(a) && Number.isNaN(b)) ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b)));

describe('LNBModuleCore noise cascade characterization (S2)', () => {
  let rfFrontEnd: RFFrontEndCore;
  let lnb: LNBModuleCore;

  beforeEach(() => {
    document.body.innerHTML = '<div id="test-root"></div>';
    EventBus.getInstance().clear(Events.UPDATE);
    EventBus.getInstance().clear(Events.SYNC);
    rfFrontEnd = createRFFrontEnd('test-root');
    lnb = rfFrontEnd.lnbModule;
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('first update step toward the Friis target, over LNA and mixer noise figures (powered)', () => {
    const actual = cases.map(([l, m]) => {
      (lnb as unknown as { powerOnTimestamp_: number | null }).powerOnTimestamp_ = null; // no warm-up doubling
      lnb.state.lnaNoiseFigure = l;
      lnb.state.mixerNoiseFigure = m;
      lnb.state.noiseTemperature = 0;
      (lnb as unknown as { updateNoiseTemperature_(): void }).updateNoiseTemperature_();
      return lnb.state.noiseTemperature;
    });
    expect(actual).toHaveLength(EXPECTED.length);
    actual.forEach((v, i) => expect(relDiff(v, EXPECTED[i])).toBeLessThan(1e-9));
  });

  it('powered off reads ambient 290 K', () => {
    lnb.state.isPowered = false;
    (lnb as unknown as { updateNoiseTemperature_(): void }).updateNoiseTemperature_();
    expect(lnb.state.noiseTemperature).toBe(290);
  });
});
