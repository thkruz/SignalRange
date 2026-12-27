import { CanvasTexture, type Material, MeshStandardMaterial, SRGBColorSpace } from 'three';
import type { P } from './path';
import type { RoutedRun } from './route-cables';
import { frame, Shape } from './shapes';

/** Writing for paper flags: one material for all, and where on its picture a text is */
export interface FlagText {
  readonly material: Material;
  /** Corners [u0, v0, u1, v1] of the text on the picture */
  place(text: string): readonly [number, number, number, number];
}

const HIGH = 13;
const wide = (text: string): number => 8 + 5.4 * text.length;
/** Pixels per millimeter */
const SHARP = 6;
const [WIDTH, HEIGHT] = [1024, 1024];

const hash = (s: string): number => [...s].reduce((n, c) => (n * 31 + (c.codePointAt(0) ?? 0)) % 9973, 7);

/** Writes flags by hand on one shared picture, each text once */
export function createFlagText(font = 'cursive'): FlagText {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const g = canvas.getContext('2d');
  if (!g) {
    throw new Error('No 2D canvas for the cable flags');
  }
  g.fillStyle = '#e2e3e0';
  g.fillRect(0, 0, WIDTH, HEIGHT);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  const places = new Map<string, readonly [number, number, number, number]>();
  let [x, y] = [0, 0];

  return {
    material: new MeshStandardMaterial({ name: 'CableFlags', map: texture, roughness: 0.6 }),
    place(text) {
      const known = places.get(text);
      if (known) {
        return known;
      }
      const [w, h] = [Math.ceil(wide(text) * SHARP), HIGH * SHARP];
      if (x + w > WIDTH) {
        [x, y] = [0, y + h];
      }
      // A full picture has more texts than a site has cables: start again at the top
      if (y + h > HEIGHT) {
        [x, y] = [0, 0];
        places.clear();
        g.fillStyle = '#e2e3e0';
        g.fillRect(0, 0, WIDTH, HEIGHT);
      }
      g.save();
      g.translate(x + w / 2, y + h / 2);
      g.rotate((((hash(text) % 5) - 2) * Math.PI) / 180);
      g.fillStyle = '#26324a';
      g.font = `${7.4 * SHARP}px ${font}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, 1.5 * SHARP, 0, w - 4 * SHARP);
      g.restore();
      texture.needsUpdate = true;
      const place = [x / WIDTH, 1 - (y + h) / HEIGHT, (x + w) / WIDTH, 1 - y / HEIGHT] as const;
      places.set(text, place);
      x += w;

      return place;
    },
  };
}

/** A piece of paper folded around a hanging cable, readable from both sides */
export function flagShape({ at, text }: NonNullable<RoutedRun['flag']>, writing: FlagText): Shape {
  const shape = new Shape();
  const turn = Math.PI + (((hash(text + at[0].toFixed(3)) % 50) - 25) * Math.PI) / 180;
  const f = frame([at[0] * 1000, at[1] * 1000, at[2] * 1000], [Math.sin(turn), 0, Math.cos(turn)]);
  const [w, h, uv] = [wide(text), HIGH / 2, writing.place(text)];
  const c = (x: number, y: number, z: number): P => f.at(x, y, z);
  shape.face([c(-3, -h, 0.3), c(w - 3, -h, 0.3), c(w - 3, h, 0.3), c(-3, h, 0.3)], uv);
  shape.face([c(w - 3, -h, -0.3), c(-3, -h, -0.3), c(-3, h, -0.3), c(w - 3, h, -0.3)], uv);

  return shape;
}
