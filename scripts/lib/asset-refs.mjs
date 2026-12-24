/**
 * What the source code says about files under public/: shared by the card
 * manifest, the asset audit and the VO manifest. Text matching only, no dependencies.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export const AUDIO_FILE = /\.(?:mp3|ogg|wav|m4a)$/iu;
export const PICTURE_FILE = /\.(?:png|jpe?g|webp|svg|gif|avif)$/iu;

/**
 * Cards a campaign names that nobody has drawn yet (they 404 on the asset host, 2026-12-24).
 * Range Watch is a sandbox campaign for v2.1.0.
 */
export const KNOWN_MISSING_CARDS = [
  'range-watch/range-watch.png',
  'range-watch/geo-belt-survey/card.png',
  'range-watch/starlink-interference/card.png',
];

export function listFiles(dir, skip = () => false) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (skip(entry.name)) return [];
    // A linked directory reports as neither file nor directory
    return entry.isDirectory() || (entry.isSymbolicLink() && !/\.[a-z0-9]+$/iu.test(entry.name)) ? listFiles(full, skip) : [full];
  });
}

export const toPosix = (root, file) => relative(root, file).split(sep).join('/');

/** Code and styles that can name an asset. Of src/private only the app code: its notes list files nothing plays. */
export function sourceFiles(root) {
  const code = /\.(?:ts|tsx|mjs|js|css|scss|html|json|webmanifest)$/u;
  const src = join(root, 'src');
  return [
    ...listFiles(src, (name) => name === 'private' || name === 'node_modules'),
    ...listFiles(join(src, 'private', 'app')),
    ...listFiles(join(root, 'public'), (name) => name === 'assets'),
    join(root, 'index.html'),
  ].filter((file) => code.test(file) && existsSync(file));
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/**
 * Every file name written in the sources, as a path or the tail of one. `${...}` in a
 * template matches one path segment or part of it.
 */
export function assetReferences(root) {
  const exact = new Set();
  const patterns = [];
  // `-${variant}.png` added to another file's name, as for the character portraits
  const variants = new Set();
  const token = /(?:\$\{[^}]*\}|[\w@.\-/])+\.(?:mp3|ogg|wav|m4a|png|jpe?g|webp|svg|gif|avif)(?![\w-])/giu;
  for (const file of sourceFiles(root)) {
    for (const [found] of readFileSync(file, 'utf8').matchAll(token)) {
      const path = found.replace(/^(?:\.{0,2}\/)+/u, '');
      if (!path.includes('${')) {
        exact.add(path);
        continue;
      }
      const variant = /^-\$\{[^}]*\}\.(\w+)$/u.exec(path);
      if (variant) variants.add(variant[1]);
      const source = path.split(/\$\{[^}]*\}/u).map(escape).join('[^/]*');
      // A bare `${name}.png` would claim every picture
      if (path.replace(/\$\{[^}]*\}|\.\w+$/gu, '').replace(/\//gu, '').length >= 3) patterns.push(new RegExp(`(?:^|/)${source}$`, 'u'));
    }
  }
  return { exact, patterns, variants };
}

/** 'used' when the sources name the path, 'name-only' when only the bare file name appears, else 'unused'. */
export function referenceState(publicPath, references) {
  const { exact, patterns, variants } = references;
  const [, stem, extension] = /^(.*)-[a-z]+\.(\w+)$/u.exec(publicPath) ?? [];
  if (variants.has(extension) && referenceState(`${stem}.${extension}`, references) === 'used') return 'used';
  const parts = publicPath.split('/');
  for (let i = 0; i < parts.length - 1; i++) {
    if (exact.has(parts.slice(i).join('/'))) return 'used';
  }
  if (patterns.some((pattern) => pattern.test(publicPath))) return 'used';
  return exact.has(parts.at(-1)) ? 'name-only' : 'unused';
}

/** Campaign card paths (relative to public/assets/campaigns) written after `imageUrl:` in src/campaigns. */
export function cardReferences(root) {
  const cards = new Map();
  for (const file of listFiles(join(root, 'src', 'campaigns'))) {
    if (!file.endsWith('.ts')) continue;
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        const value = /^\s*imageUrl\s*:(.*)$/u.exec(line)?.[1];
        for (const [, card] of value?.matchAll(/'([^'$]+\.(?:png|jpe?g|webp))'/giu) ?? []) {
          if (!cards.has(card)) cards.set(card, `${toPosix(root, file)}:${i + 1}`);
        }
      });
  }
  return cards;
}
