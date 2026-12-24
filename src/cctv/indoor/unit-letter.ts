/** @file unit-letter - The A or B on the front of one of a pair, which the models do not have */
import { CanvasTexture, Mesh, MeshBasicMaterial, type Object3D, PlaneGeometry, SRGBColorSpace } from 'three';

/** Meters: a piece of label tape on the left ear of a rack unit */
const WIDTH = 0.02;
const HEIGHT = 0.026;
const AT_X = -0.226;
const PROUD = 0.0025;
/** The amplifiers are tall and their handles stand over the ears: a larger letter on the clear top right of the front */
const AMPLIFIER = { x: 0.15, y: 0.14, scale: 2.5 };

/** Puts the letter of `hpa.A`, `gpsdo.B` and the like on the unit's front. Other units get nothing. */
export function addUnitLetter(unit: Object3D & { key: string }): Mesh | null {
  const letter = /\.([AB])$/u.exec(unit.key)?.[1];
  if (!letter) return null;
  const canvas = Object.assign(document.createElement('canvas'), { width: 80, height: 104 });
  const pen = canvas.getContext('2d');
  if (pen) {
    pen.fillStyle = '#eef0ec';
    pen.fillRect(0, 0, 80, 104);
    pen.fillStyle = '#111315';
    pen.font = '700 88px "Roboto Condensed", "Arial Narrow", sans-serif';
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillText(letter, 40, 56);
  }
  const map = Object.assign(new CanvasTexture(canvas), { colorSpace: SRGBColorSpace, anisotropy: 8 });
  const label = new Mesh(new PlaneGeometry(WIDTH, HEIGHT), new MeshBasicMaterial({ map, color: '#c4c6c2' }));
  label.name = `Letter_${letter}`;
  if (unit.key.startsWith('hpa.')) {
    label.position.set(AMPLIFIER.x, AMPLIFIER.y, PROUD);
    label.scale.setScalar(AMPLIFIER.scale);
  } else label.position.set(AT_X, 0, PROUD);
  label.userData.isOverlay = true;
  unit.add(label);

  return label;
}
