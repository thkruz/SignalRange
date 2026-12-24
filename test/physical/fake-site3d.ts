/**
 * A stand-in for the 3D view of the site in jsdom, which cannot draw. The site is only shown in 3D, so without this
 * there is nothing to click. Every object is "in front": each target gets its own small box on the picture.
 */
import { vi } from 'vitest';
import { Site3dStage } from '../../src/campaigns/frontline/site3d/site3d-stage';
import type { StageClient } from '../../src/site3d/interaction/stage';

const pose = { from: [0, 1.6, 4], to: [0, 1, 0], fov: 50 } as never;

export function fakeSite3d(): void {
  const stage = Site3dStage.getInstance();
  const boxes = new Map<string, { outline: [number, number][]; anchor: [number, number]; size: [number, number] }>();
  const area = (key: string) => {
    let box = boxes.get(key);
    if (!box) {
      const [x, y] = [0.05 + (boxes.size % 9) * 0.1, 0.05 + (Math.floor(boxes.size / 9) % 9) * 0.1];
      box = {
        outline: [
          [x, y],
          [x + 0.05, y],
          [x + 0.05, y + 0.05],
          [x, y + 0.05],
        ],
        anchor: [x + 0.025, y + 0.025],
        size: [40, 40],
      };
      boxes.set(key, box);
    }

    return box;
  };
  const sight = { pose, areas: (keys: readonly string[]) => new Map(keys.map((key) => [key, area(key)])) };
  const parts = Object.assign(() => [[0, 1, 0]] as [number, number, number][], { sight: () => sight });

  vi.spyOn(stage, 'isReady').mockReturnValue(true);
  vi.spyOn(stage, 'load').mockImplementation(() => undefined);
  vi.spyOn(stage, 'setState').mockImplementation(() => undefined);
  vi.spyOn(stage, 'highlight').mockImplementation(() => undefined);
  vi.spyOn(stage, 'goTo').mockImplementation(() => undefined);
  vi.spyOn(stage, 'recenter').mockImplementation(() => undefined);
  vi.spyOn(stage, 'detach').mockImplementation(() => undefined);
  vi.spyOn(stage, 'isFront').mockReturnValue(true);
  vi.spyOn(stage, 'isWalking').mockReturnValue(false);
  vi.spyOn(stage, 'pose').mockReturnValue(pose);
  Object.defineProperty(stage, 'parts', { value: parts, configurable: true, writable: true });
  vi.spyOn(stage, 'attach').mockImplementation((client: StageClient) => client.moved());
}
