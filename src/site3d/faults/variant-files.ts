/**
 * @file variant-files - Every variant in `layout/variants`, by the name of its file
 * @description Tests and scripts read the folder here. In the game, variant-files.bundle.ts takes the place of this file.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FOLDER = join(dirname(fileURLToPath(import.meta.url)), '../layout/variants');

export const VARIANT_FILES: Readonly<Record<string, unknown>> = Object.fromEntries(
  readdirSync(FOLDER)
    .flatMap((file) => /^([a-z0-9-]+)\.json$/u.exec(file)?.[1] ?? [])
    .sort()
    .map((id) => [id, JSON.parse(readFileSync(join(FOLDER, `${id}.json`), 'utf8'))])
);
