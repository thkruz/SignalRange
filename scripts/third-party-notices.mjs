/**
 * Third-party license texts, generated from pnpm-lock.yaml.
 *
 *   node scripts/third-party-notices.mjs           -> writes public/third-party-licenses.txt
 *   node scripts/third-party-notices.mjs --check   -> exit code 1 when that file is out of date
 *   [--root <dir>]
 *
 * It covers every package that `dependencies` in package.json pulls in (type-only packages excepted), with the
 * license text that the installed package carries. It stops when a package is not installed at the locked version
 * or carries no license text: such a package needs an entry in NO_LICENSE_FILE, checked by a person.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const OUTPUT = 'public/third-party-licenses.txt';

const mit = (copyright) => `MIT License

${copyright}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

/**
 * Packages whose npm archive has no license file. A person read the grant at the address; the key holds the version,
 * so an update asks for a new look. Read on 2026-12-24.
 */
const supabase = mit('Copyright (c) 2020 Supabase'); // github.com/supabase/supabase-js, tag v2.81.1, LICENSE
const NO_LICENSE_FILE = {
  '@supabase/functions-js@2.81.1': supabase,
  '@supabase/postgrest-js@2.81.1': supabase,
  '@supabase/realtime-js@2.81.1': supabase,
  '@supabase/storage-js@2.81.1': supabase,
  '@supabase/supabase-js@2.81.1': supabase,
  '@tabler/core@1.4.0': mit('Copyright (c) 2018-2025 The Tabler Authors'), // github.com/tabler/tabler, tag @tabler/core@1.4.0, LICENSE
  'draggabilly@3.0.0': mit('Copyright (c) David DeSandro'), // its README points to desandro.mit-license.org
};

const isTypesOnly = (name) => name.startsWith('@types/') || name === 'undici-types';
const unquote = (text) => text.replace(/^'(.*)'$/u, '$1');
/** `react-dom@19.0.0(react@19.0.0)` -> name and version */
const splitKey = (key) => {
  const plain = key.replace(/\(.*$/u, '');
  const at = plain.lastIndexOf('@');
  return { name: plain.slice(0, at), version: plain.slice(at + 1) };
};

/** Every package that the root project's `dependencies` lead to, from the text of a version 9 pnpm lock file. */
export function productionPackages(lockText) {
  const direct = [];
  const graph = new Map();
  let section = '';
  let importer = '';
  let group = '';
  let current = '';
  for (const line of lockText.split(/\r?\n/u)) {
    const match = /^( *)(.+?):(?: (.*))?$/u.exec(line);
    if (!match) continue;
    const [, indent, rawKey, value = ''] = match;
    const key = unquote(rawKey);
    const depth = indent.length;
    if (depth === 0) section = key;
    else if (section === 'importers') {
      if (depth === 2) importer = key;
      else if (depth === 4) group = key;
      else if (depth === 6) current = key;
      else if (depth === 8 && key === 'version' && importer === '.' && group === 'dependencies') direct.push(`${current}@${unquote(value)}`);
    } else if (section === 'snapshots') {
      if (depth === 2) {
        current = key;
        graph.set(current, []);
      } else if (depth === 4) group = key;
      else if (depth === 6 && (group === 'dependencies' || group === 'optionalDependencies')) graph.get(current).push(`${key}@${unquote(value)}`);
    }
  }
  const seen = new Set();
  const queue = [...direct];
  while (queue.length > 0) {
    const key = queue.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    const next = graph.get(key);
    if (!next) throw new Error(`${key} is not in the snapshots of the lock file`);
    queue.push(...next);
  }
  return [...new Set([...seen].map((key) => JSON.stringify(splitKey(key))))]
    .map((entry) => JSON.parse(entry))
    .filter((entry) => !isTypesOnly(entry.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function describe(root, { name, version }) {
  const dir = join(root, 'node_modules', name);
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  if (manifest.version !== version) throw new Error(`${name}: ${manifest.version} is installed, the lock file says ${version}. Run pnpm install.`);
  const files = readdirSync(dir).filter((file) => /^(?:licen[cs]e|copying|notice)/iu.test(file));
  const text = files.map((file) => readFileSync(join(dir, file), 'utf8').replace(/\r\n/gu, '\n').trim()).join('\n\n') || NO_LICENSE_FILE[`${name}@${version}`];
  if (!text) throw new Error(`${name}@${version} (${manifest.license}) carries no license text. Read its terms and add it to NO_LICENSE_FILE.`);
  const repository = typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url;
  const source = (repository ?? manifest.homepage ?? '').replace(/^git\+/u, '').replace(/\.git$/u, '');
  return { name, version, license: manifest.license, source, text };
}

export function buildNotices(root) {
  const packages = productionPackages(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')).map((entry) => describe(root, entry));
  const rule = '-'.repeat(78);
  const byText = new Map();
  for (const entry of packages) byText.set(entry.text, [...(byText.get(entry.text) ?? []), entry]);
  const blocks = [...byText.values()].map((group) => {
    const heads = group.map((entry) => [`${entry.name} ${entry.version}`, `License: ${entry.license}`, ...(entry.source ? [`Source: ${entry.source}`] : [])].join('\n'));
    return `${rule}\n${heads.join('\n\n')}\n${rule}\n\n${group[0].text}\n`;
  });
  const rftk = readFileSync(join(root, 'lib', 'rftk', 'NOTICE'), 'utf8').replace(/\r\n/gu, '\n').trim();
  return [
    'Third-party software in SignalRange',
    '',
    'Generated by scripts/third-party-notices.mjs from pnpm-lock.yaml. Do not edit by hand.',
    `${packages.length} packages. Fonts, sounds and pictures are in credits.txt.`,
    '',
    ...blocks,
    `${rule}\nrftk (part of SignalRange)\n${rule}\n\n${rftk}\n`,
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const root = resolve(args.includes('--root') ? args[args.indexOf('--root') + 1] : join(dirname(fileURLToPath(import.meta.url)), '..'));
  const file = join(root, OUTPUT);
  const text = buildNotices(root);
  if (!args.includes('--check')) {
    writeFileSync(file, text);
    console.log(`wrote ${OUTPUT}`);
  } else if (!existsSync(file) || readFileSync(file, 'utf8').replace(/\r\n/gu, '\n') !== text) {
    console.error(`${OUTPUT} is out of date. Run: node scripts/third-party-notices.mjs`);
    process.exitCode = 1;
  }
}
