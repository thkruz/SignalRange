/**
 * @file variant-files.bundle - variant-files.ts for the game: the bundler finds the files when it builds
 */
const files = import.meta.webpackContext('../layout/variants', { recursive: false, regExp: /^\.\/[a-z0-9-]+\.json$/u });

export const VARIANT_FILES: Readonly<Record<string, unknown>> = Object.fromEntries(
  files
    .keys()
    .sort()
    .map((key) => [key.slice('./'.length, -'.json'.length), files(key)])
);
