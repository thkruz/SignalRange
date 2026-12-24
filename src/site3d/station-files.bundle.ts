/**
 * @file station-files.bundle - station-files.ts for the game: the bundler finds the files when it builds
 * @description The rooms have to be known before anything of them is loaded, so sites and layouts are part of the page.
 * Cables and light are chunks of their own.
 */
import type { StationFiles } from './station-file-types';

interface Found<T> {
  (key: string): T;
  keys(): string[];
}
declare global {
  interface ImportMeta {
    webpackContext(folder: string, options: { recursive: false; regExp: RegExp; mode?: 'lazy' }): Found<unknown>;
  }
}

const sites = import.meta.webpackContext('./layout', { recursive: false, regExp: /-site\.json$/u }) as Found<StationFiles['site']>;
const layouts = import.meta.webpackContext('./layout', { recursive: false, regExp: /^\.\/[a-z]+-\d+\.json$/u }) as Found<StationFiles['layout']>;
const cables = import.meta.webpackContext('./layout', { recursive: false, regExp: /-cables\.json$/u, mode: 'lazy' }) as Found<
  Promise<{ default: Awaited<ReturnType<StationFiles['cables']>> }>
>;
const lights = import.meta.webpackContext('./layout', { recursive: false, regExp: /-light\.json$/u, mode: 'lazy' }) as Found<
  Promise<{ default: Awaited<ReturnType<StationFiles['light']>> }>
>;

export const STATION_FILES: Readonly<Record<string, StationFiles>> = Object.fromEntries(
  sites
    .keys()
    .map((key) => key.slice('./'.length, -'-site.json'.length))
    .sort()
    .map((id) => [
      id,
      {
        site: sites(`./${id}-site.json`),
        layout: layouts(`./${id}.json`),
        cables: async () => (await cables(`./${id}-cables.json`)).default,
        light: async () => (await lights(`./${id}-light.json`)).default,
      } satisfies StationFiles,
    ])
);
