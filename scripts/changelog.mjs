/**
 * Write the section of one version into CHANGELOG.md: node scripts/changelog.mjs <version> <from> <to> [--file <path>]
 * For example `node scripts/changelog.mjs 2.0.0 v1.1.0 HEAD`. A second run for the same version replaces its section.
 *
 * The first part is the text of src/release-notes/whats-new.json, which the game shows too. The rest comes from the commit
 * subjects between the two commits: every feature, and the number of fixes and faster parts.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const TITLE = '# Changelog\n';

export function section({ version, date, note, subjects }) {
  const lines = [`## ${version} (${date})`, ''];
  if (note) lines.push(note.intro, '', ...note.items.map((item) => `- **${item.title}:** ${item.text}`), '');
  const commits = subjects.map((s) => /^(?<type>[a-z]+)(?:\((?<scope>[^)]+)\))?!?:\s*(?::[a-z0-9_+-]+:|\p{Extended_Pictographic}\uFE0F?)?\s*(?<text>.+)$/u.exec(s)?.groups).filter(Boolean);
  const features = new Map();
  for (const { type, scope, text } of commits) {
    if (type !== 'feat') continue;
    const key = scope ?? 'general';
    features.set(key, [...(features.get(key) ?? []), text[0].toUpperCase() + text.slice(1)]);
  }
  if (features.size) lines.push('### Features', '');
  for (const [scope, texts] of [...features].sort(([a], [b]) => a.localeCompare(b))) lines.push(`- **${scope}**`, ...[...new Set(texts)].map((t) => `  - ${t}`));
  const count = (type) => commits.filter((c) => c.type === type).length;
  lines.push(...(features.size ? [''] : []), `Also ${count('fix')} fixes and ${count('perf')} performance changes.`, '');

  return lines.join('\n');
}

/** Newest version first; the section of the same version is replaced */
export function insert(changelog, version, text) {
  const parts = changelog.split(/^(?=## )/mu);
  const rest = parts.slice(1).filter((part) => !part.startsWith(`## ${version} `));

  return [parts[0] || `${TITLE}\n`, `${text.trimEnd()}\n${rest.length ? '\n' : ''}`, ...rest].join('');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const file = args.includes('--file') ? args.splice(args.indexOf('--file'), 2)[1] : 'CHANGELOG.md';
  const [version, from, to] = args;
  if (!/^\d+\.\d+\.\d+$/u.test(version ?? '') || !from || !to || !file) {
    console.error('Usage: node scripts/changelog.mjs <version> <from> <to> [--file <path>]');
    process.exit(2);
  }
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 2 ** 26 }).trim();
  const note = JSON.parse(readFileSync(new URL('../src/release-notes/whats-new.json', import.meta.url), 'utf8')).find((n) => n.version === version);
  if (note?.draft) console.warn(`The text for ${version} in whats-new.json is still a draft.`);
  const text = section({
    version,
    date: git('log', '-1', '--format=%cs', to),
    note,
    subjects: git('log', '--no-merges', '--format=%s', `${from}..${to}`).split('\n'),
  });
  writeFileSync(file, insert(existsSync(file) ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : `${TITLE}\n`, version, text));
  console.log(`${file}: ${version}, ${text.split('\n').length} lines`);
}
