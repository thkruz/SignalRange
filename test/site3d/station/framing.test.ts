import { SPOTS } from '@app/cctv/indoor/spots';
import { Walk } from '@app/cctv/indoor/walk';
import { CLOSE_SPOTS, tagsFrom } from '@app/site3d/station/tags';
import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';

/** The buttons beside the picture: 220 px wide, 16 px from the right edge, and a gap */
const COLUMN_PX = 248;

describe.each([
  [1280, 720],
  [1600, 900],
  [1920, 1080],
])('the close views at %i x %i', (width, height) => {
  it.each(CLOSE_SPOTS)('show the whole 19 inch unit of %s beside the buttons', (id) => {
    const walk = new Walk();
    walk.go(id, true);
    const camera = new PerspectiveCamera(50, width / height, 0.05, 100);
    walk.apply(camera);
    const y = SPOTS.find((s) => s.id === id)!.look[1];
    const [left, right] = [1.37, 1.83].map((x) => ((new Vector3(x, y, 0.311).project(camera).x + 1) / 2) * width);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(width - COLUMN_PX);
  });

  it('hangs no way back over the units', () => {
    for (const spot of SPOTS.filter((s) => CLOSE_SPOTS.includes(s.id))) expect(tagsFrom(spot).map((t) => t.text)).not.toContain('Step back');
  });
});
