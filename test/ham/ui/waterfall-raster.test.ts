import { WaterfallRaster, waterfallLut } from '@app/ham/ui/sdr/waterfall-raster';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** A canvas stub that keeps the last full-frame putImageData so the pixels can be read back */
function stubCanvas(): { frames: Array<{ y: number; px: Uint32Array }> } {
  const frames: Array<{ y: number; px: Uint32Array }> = [];
  const g = {
    fillStyle: '',
    fillRect: () => undefined,
    clearRect: () => undefined,
    drawImage: () => undefined,
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (img: { data: Uint8ClampedArray }, _x: number, y: number) => frames.push({ y, px: new Uint32Array(img.data.slice().buffer) }),
  };
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) =>
    tag === 'canvas' ? { width: 0, height: 0, getContext: () => g } : document.createElementNS('http://www.w3.org/1999/xhtml', tag)) as never);

  return { frames };
}

describe('WaterfallRaster colour map', () => {
  afterEach(() => vi.restoreAllMocks());

  it('recolours rows already drawn from their stored levels', () => {
    const { frames } = stubCanvas();
    const r = new WaterfallRaster(4, 3);
    const row = new Float32Array([-100, -80, -60, -40]);
    r.push(row, -100, -40);
    r.push(row, -100, -40);
    const classic = waterfallLut();
    const inverted = new Uint32Array(256).map((_, i) => classic[255 - i]);

    r.setLut(inverted);
    const repaint = frames[frames.length - 1];
    expect(repaint.px.length).toBe(4 * 3);
    // Ring head is row 1 after two pushes into a 3-row ring: rows 1 and 2 hold data, row 0 is blank
    expect(repaint.px[1 * 4 + 0]).toBe(inverted[0]);
    expect(repaint.px[1 * 4 + 3]).toBe(inverted[255]);
    expect(repaint.px[2 * 4 + 3]).toBe(inverted[255]);
    expect(repaint.px[0]).toBe(0xff080000);
  });

  it('keeps stored levels through a pan and blanks the exposed columns', () => {
    const { frames } = stubCanvas();
    const r = new WaterfallRaster(4, 2);
    r.push(new Float32Array([-100, -80, -60, -40]), -100, -40);
    r.shift(1);
    r.setLut(new Uint32Array(256).fill(0xff112233));
    const px = frames[frames.length - 1].px;
    // Newest row sits at ring index 1; after a right shift column 0 is blank and column 1 holds the old column 0
    expect(px[1 * 4 + 0]).toBe(0xff080000);
    expect(px[1 * 4 + 1]).toBe(0xff112233);
  });
});
