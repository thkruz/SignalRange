/**
 * Card asset manifest: every campaign card with its size and SHA-256.
 *
 *   node scripts/card-manifest.mjs              -> writes card-manifest.json (gitignored)
 *   node scripts/card-manifest.mjs --check      -> writes nothing
 *   [--out <file>] [--root <dir>]
 *
 * Exit code 1 when a campaign names a card that has no file. A card is every
 * card.png under public/assets/campaigns plus every `imageUrl` in src/campaigns.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cardReferences, KNOWN_MISSING_CARDS, listFiles, toPosix } from './lib/asset-refs.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const root = resolve(opt('--root', join(dirname(fileURLToPath(import.meta.url)), '..')));
const cardsDir = join(root, 'public', 'assets', 'campaigns');

const referenced = cardReferences(root);
const onDisk = listFiles(cardsDir)
  .filter((file) => basename(file) === 'card.png')
  .map((file) => toPosix(cardsDir, file));
const cards = [...new Set([...onDisk, ...referenced.keys()])]
  .sort()
  .filter((card) => existsSync(join(cardsDir, card)))
  .map((card) => {
    const bytes = readFileSync(join(cardsDir, card));
    return { path: card, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), referenced: referenced.has(card) };
  });
const missing = [...referenced].filter(([card]) => !existsSync(join(cardsDir, card)));
const failures = missing.filter(([card]) => !KNOWN_MISSING_CARDS.includes(card));

if (!args.includes('--check')) {
  const out = opt('--out', join(root, 'card-manifest.json'));
  writeFileSync(out, `${JSON.stringify({ cards, missing: missing.map(([card]) => card) }, null, 2)}\n`);
}
console.log(`${cards.length} cards, ${missing.length} referenced and missing (${missing.length - failures.length} known)`);
for (const [card, where] of failures) console.error(`missing: ${card} (${where})`);
process.exit(failures.length ? 1 : 0);
