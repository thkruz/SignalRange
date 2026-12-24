/**
 * Guards NIST NICE annotations across all campaigns:
 *   - every `nice: [...]` code is in the checked-in catalog
 *     (scripts/nice-catalog.json) — this would have caught the off-catalog
 *     K0108 that shipped in the signal-hunter sandbox,
 *   - every code is well-formed (letter + 4 digits),
 *   - the product still claims a healthy distinct-code count.
 *
 * The catalog is regenerated from the nist-nice-reviewer skill reference files
 * by scripts/gen-nice-catalog.mjs; scripts/nice-coverage.mjs prints the full
 * coverage table. This test enforces the same off-catalog rule in CI.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { hamTechScenarios } from '@app/campaigns/ham-sdr/tech';
import { describe, expect, it } from 'vitest';

const repoRoot = process.cwd();
const campaignsDir = join(repoRoot, 'src', 'campaigns');
const catalog = JSON.parse(readFileSync(join(repoRoot, 'scripts', 'nice-catalog.json'), 'utf8')) as {
  count: number;
  roles: Record<string, number>;
  codes: string[];
  components: Record<string, { text: string; roles: string[] }>;
};
const validCodes = new Set(catalog.codes);

function walkTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkTs(full));
    else if (entry.endsWith('.ts')) out.push(full);
  }
  return out;
}

interface Claim {
  code: string;
  campaign: string;
  file: string;
  line: number;
}

function extractClaims(): Claim[] {
  const niceArray = /nice:\s*\[([^\]]*)\]/g;
  const codeRe = /['"]([A-Z]\d{4})['"]/g;
  const claims: Claim[] = [];
  for (const file of walkTs(campaignsDir)) {
    const rel = file.slice(repoRoot.length + 1).replace(/\\/g, '/');
    const campaign = rel.split('/')[2] ?? '(root)';
    const text = readFileSync(file, 'utf8');
    let arr: RegExpExecArray | null;
    while ((arr = niceArray.exec(text)) !== null) {
      const line = text.slice(0, arr.index).split('\n').length;
      let code: RegExpExecArray | null;
      codeRe.lastIndex = 0;
      while ((code = codeRe.exec(arr[1])) !== null) {
        claims.push({ code: code[1], campaign, file: rel, line });
      }
    }
  }
  return claims;
}

describe('NICE coverage', () => {
  const claims = extractClaims();

  it('provides readable descriptions for every task claimed by a campaign', () => {
    const { tasks } = JSON.parse(readFileSync(join(repoRoot, 'src', 'presentation', 'nice-task-descriptions.json'), 'utf8')) as { tasks: Record<string, string> };
    const missing = [...new Set(claims.filter((claim) => claim.code.startsWith('T')).map((claim) => claim.code))].filter((code) => !tasks[code]?.trim());
    expect(missing).toEqual([]);
  });

  it('maps every catalog code to its work roles', () => {
    expect(Object.keys(catalog.components)).toEqual(catalog.codes);
    for (const [role, total] of Object.entries(catalog.roles)) {
      expect(Object.values(catalog.components).filter((c) => c.text && c.roles.includes(role)).length, role).toBe(total);
    }
  });

  it('finds NICE annotations across campaigns', () => {
    expect(claims.length).toBeGreaterThan(100);
  });

  it('claims only in-catalog codes (would have caught K0108)', () => {
    const offCatalog = claims.filter((c) => !validCodes.has(c.code));
    const report = offCatalog.map((c) => `${c.code} @ ${c.file}:${c.line}`);
    expect(report, `off-catalog codes:\n${report.join('\n')}`).toEqual([]);
  });

  it('uses well-formed code ids (letter + 4 digits)', () => {
    const malformed = claims.filter((c) => !/^[KST]\d{4}$/.test(c.code));
    expect(malformed.map((c) => `${c.code} @ ${c.file}:${c.line}`)).toEqual([]);
  });

  it('maintains a healthy distinct in-catalog code count product-wide', () => {
    const distinct = new Set(claims.map((c) => c.code).filter((c) => validCodes.has(c)));
    // Campaign 1 alone claims ~45 distinct codes; this is a regression floor.
    expect(distinct.size).toBeGreaterThanOrEqual(40);
  });

  it('claims more than the brief-reading code in every Campaign 3 mission', () => {
    expect(hamTechScenarios.length).toBe(17);
    const bare = hamTechScenarios.filter((s) => !(s.objectives ?? []).some((o) => (o.nice ?? []).some((code) => code !== 'K0645'))).map((s) => s.id);
    expect(bare).toEqual([]);
  });

  it('meets the release targets per work role and campaign (docs/nice-role-targets.md)', () => {
    const targets = JSON.parse(readFileSync(join(repoRoot, 'scripts', 'nice-targets.json'), 'utf8')) as Record<'campaigns' | 'roles', Record<string, number>>;
    const tasksOf = (names: string[]) => new Set(claims.filter((c) => c.code.startsWith('T') && names.includes(c.campaign)).map((c) => c.code));
    for (const [campaign, minimum] of Object.entries(targets.campaigns)) expect(tasksOf([campaign]).size, campaign).toBeGreaterThanOrEqual(minimum);
    const claimed = tasksOf(Object.keys(targets.campaigns));
    for (const [role, share] of Object.entries(targets.roles)) {
      const tasks = catalog.codes.filter((code) => code.startsWith('T') && catalog.components[code].roles.includes(role));
      expect(tasks.filter((code) => claimed.has(code)).length, role).toBeGreaterThanOrEqual(Math.ceil(tasks.length * share));
    }
  });

  it('cites only catalog codes in the NICE guides', () => {
    const text = ['nice-framework-guide.md', 'nice-role-targets.md'].map((name) => readFileSync(join(repoRoot, 'docs', name), 'utf8')).join('\n');
    expect([...new Set(text.match(/\b[KST]\d{4}\b/gu))].filter((code) => !validCodes.has(code))).toEqual([]);
  });
});
