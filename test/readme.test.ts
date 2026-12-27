import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import catalog from '../src/campaigns/campaign-catalog.json';

it('README names every public campaign with its number of missions', () => {
  const rows = readFileSync('README.md', 'utf8')
    .split('\n')
    .filter((line) => /^\| \d /u.test(line));
  const cells = rows.map((row) =>
    row
      .split('|')
      .slice(2, 4)
      .map((cell) => cell.trim())
  );
  const campaigns = catalog
    .map((c) => [c.title, String(c.scenarios.filter((s) => !s.id.includes('sandbox') && !('followUpFor' in s)).length)] as const)
    .filter(([title]) => !/developers only|Range Watch/u.test(title));
  expect(cells).toEqual(campaigns);
});
