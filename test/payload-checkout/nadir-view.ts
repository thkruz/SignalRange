import type { PayloadCameraView } from '@app/payload-checkout/payload-session-api';
import { bundledProfile, Craft, toFixed } from '@klsat/craft';

type Vec3 = [number, number, number];

const clock = { monoMs: () => 0, utcMs: () => 0 };
// The orbit is private to the craft; a test may read it
const { orbit } = new Craft(bundledProfile('klsat-2') as never, clock, () => 0, {} as never) as unknown as { orbit: { at(utcMs: number): { r: Vec3 } } };
const positionAt = (utcMs: number): Vec3 => [...toFixed(orbit.at(utcMs).r, utcMs)] as Vec3;
const unit = (a: Vec3): Vec3 => a.map((v) => v / Math.hypot(...a)) as Vec3;

/** What REED-1's camera would see if it looked exactly straight down, with the flight direction up. */
export function nadirView(utcMs: number): PayloadCameraView {
  const positionKm = positionAt(utcMs);
  const next = positionAt(utcMs + 1000);
  const look = unit(positionKm.map((v) => -v) as Vec3);
  const along = next.map((v, i) => v - positionKm[i]) as Vec3;
  const down = along.reduce((sum, v, i) => sum + v * look[i], 0);
  return { utcMs, positionKm, look, up: unit(along.map((v, i) => v - down * look[i]) as Vec3), fovDeg: 37, widthPx: 1280, heightPx: 720 };
}
