/**
 * @file station-files - Every station that has a `<id>-site.json` in the layout folder, with its layout, cables and light
 * @description Tests and scripts read the folder here. The game cannot: rspack.config.mts puts station-files.bundle.ts in
 * the place of this file, which finds the same files when the game is built. So a new station is new files and no code.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StationFiles } from './station-file-types';

const FOLDER = join(dirname(fileURLToPath(import.meta.url)), 'layout');
const read = <T>(name: string): T => JSON.parse(readFileSync(join(FOLDER, `${name}.json`), 'utf8')) as T;

export const STATION_FILES: Readonly<Record<string, StationFiles>> = Object.fromEntries(
  readdirSync(FOLDER)
    .flatMap((file) => /^([a-z0-9-]+)-site\.json$/u.exec(file)?.[1] ?? [])
    .sort()
    .map((id) => [
      id,
      {
        site: read(`${id}-site`),
        layout: read(id),
        cables: () => Promise.resolve(read(`${id}-cables`)),
        light: () => Promise.resolve(read(`${id}-light`)),
      } satisfies StationFiles,
    ])
);
