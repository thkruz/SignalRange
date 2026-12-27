/** Card manifest, asset audit, VO manifest hashes, the offline dry run and the LOS prompt rule. */

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { promptFor } from '../../scripts/vo-prompt-rules.mjs';

const root = mkdtempSync(join(tmpdir(), 'asset-scripts-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function put(path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

const run = (script: string, args: string[]) => spawnSync(process.execPath, [join('scripts', script), ...args], { encoding: 'utf8' });

put(
  'src/campaigns/demo/scenario1.ts',
  "export const a = {\n  imageUrl: 'demo/1/card.png',\n  audioUrl: getAssetUrl('/assets/campaigns/demo/1/intro.mp3'),\n  gone: '/assets/campaigns/demo/1/gone.mp3',\n};\n"
);
// biome-ignore lint/suspicious/noTemplateCurlyInString: the file content is a template
put('src/pages/figures.ts', 'export const figure = (name: string) => `figures/${name}-wide.webp`;\n');
put('public/assets/campaigns/demo/1/card.png', 'card');
put('public/assets/campaigns/demo/1/intro.mp3', 'played');
put('public/assets/campaigns/demo/1/old.mp3', 'unused');
put('public/assets/campaigns/demo/figures/horn-wide.webp', 'template');

describe('card manifest', () => {
  it('lists each card with size and hash', () => {
    const out = join(root, 'manifest.json');

    expect(run('card-manifest.mjs', ['--root', root, '--out', out]).status).toBe(0);
    expect(JSON.parse(readFileSync(out, 'utf8')).cards).toEqual([
      { path: 'demo/1/card.png', size: 4, sha256: createHash('sha256').update('card').digest('hex'), referenced: true },
    ]);
  });

  it('fails when a referenced card is missing', () => {
    put('src/campaigns/demo/scenario2.ts', "export const b = {\n  imageUrl: 'demo/2/card.png',\n};\n");
    const result = run('card-manifest.mjs', ['--root', root, '--check']);
    rmSync(join(root, 'src/campaigns/demo/scenario2.ts'));

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('demo/2/card.png');
  });
});

describe('asset audit', () => {
  it('reports missing clips and unused files and keeps the files', () => {
    const out = join(root, 'audit.md');
    expect(run('audit-asset-refs.mjs', ['--root', root, '--out', out]).status).toBe(0);
    const report = readFileSync(out, 'utf8');

    expect(report).toContain('- assets/campaigns/demo/1/gone.mp3');
    expect(report).toContain('- assets/campaigns/demo/1/old.mp3');
    expect(report).not.toContain('- assets/campaigns/demo/1/intro.mp3');
    expect(report).not.toContain('horn-wide.webp');
    expect(existsSync(join(root, 'public/assets/campaigns/demo/1/old.mp3'))).toBe(true);
  });
});

describe('vo-manifest recordings', () => {
  it('gives each recorded clip the hash of the file it plays', () => {
    const out = join(root, 'vo.json');
    execFileSync(process.execPath, ['scripts/vo-manifest.mjs', '--campaign', 'nats', '--out', out], { stdio: 'ignore' });
    const manifest = JSON.parse(readFileSync(out, 'utf8'));
    const clips: Array<{ file: string; sha1: string | null }> = manifest.scenarios.flatMap((s: { clips: unknown[] }) => s.clips);

    expect(Array.isArray(manifest.orphans)).toBe(true);
    for (const clip of clips) {
      const path = join('public', clip.file);
      expect(clip.sha1).toBe(existsSync(path) ? createHash('sha1').update(readFileSync(path)).digest('hex') : null);
      expect(manifest.orphans).not.toContain(clip.file);
    }
  }, 60_000);
});

describe('vo-generate --dry-run', () => {
  it('never calls the voice service and needs no key', () => {
    const out = join(root, 'clips.json');
    execFileSync(process.execPath, ['scripts/vo-manifest.mjs', '--campaign', 'nats', '--out', out], { stdio: 'ignore' });
    const clip = JSON.parse(readFileSync(out, 'utf8')).scenarios[0].clips[0];
    put('block-network.mjs', "globalThis.fetch = () => { console.error('NETWORK CALL'); process.exit(9); };\n");
    const env = { ...process.env };
    delete env.ELEVENLABS_API_KEY;
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        `file:///${join(root, 'block-network.mjs').replace(/\\/gu, '/').replace(/^\//u, '')}`,
        'scripts/vo-generate.mjs',
        '--path',
        clip.target,
        '--from-scenario',
        '--dry-run',
      ],
      { encoding: 'utf8', env }
    );

    expect(result.stderr).not.toContain('NETWORK CALL');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('not asked in a dry run');
  }, 60_000);
});

describe('LOS in voice prompts', () => {
  it('reads as loss of signal for the end of a pass', () => {
    expect(promptFor('Chain down at LOS.', 'nats-eu')).toContain('at loss of signal');
    expect(promptFor("There's no need to wait for LOS before you stow.", 'nats-eu')).toContain('wait for loss of signal');
    expect(promptFor('Keep an eye on the payload panel through LOS.', 'nats-eu')).toContain('through loss of signal');
  });

  it('reads as line of sight where the line is about geometry', () => {
    for (const line of ['You need a clear LOS.', 'There is no LOS over that ridge.', 'Check the LOS to the satellite.', 'The LOS is blocked by the hangar.']) {
      expect(promptFor(line, 'nats-eu')).toContain('line of sight');
    }
  });
});
