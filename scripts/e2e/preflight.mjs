/**
 * Checks that this checkout can run the tests, before a suite of them fails for the same reason: `pnpm run preflight`.
 * It names the command that repairs each finding and exits with 1 when there is one.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const has = (file) => existsSync(path.join(root, file));
const findings = [];

for (const name of ['lib/rftk', 'lib/klgs']) if (!has(`${name}/package.json`)) findings.push([`${name} is empty.`, `git submodule update --init ${name}`]);
if (has('src/private/app/package.json') && !has('src/private/app/node_modules/ts-morph'))
  findings.push(['The private app has no packages: its tests are skipped.', 'cd src/private/app && npm ci']);

if (!has('node_modules/@playwright/test')) findings.push(['The packages are not installed.', 'pnpm install']);
else {
  const { chromium } = await import('@playwright/test');
  try {
    // Only a start shows it: Playwright looks for the exact build that belongs to its version
    const browser = await chromium.launch();
    console.log(`Browser for the e2e tests: Chromium ${browser.version()}`);
    await browser.close();
  } catch (error) {
    const isMissing = /Executable doesn't exist at (?<file>\S+)/u.exec(error.message);
    findings.push([
      isMissing ? `Playwright needs a browser build that is not installed: ${isMissing.groups.file}` : `The browser does not start: ${error.message.split('\n')[0]}`,
      'pnpm exec playwright install chromium',
    ]);
  }
}

for (const [what, repair] of findings) console.error(`${what}\n  Run: ${repair}`);
if (!findings.length) console.log('Ready to test.');
process.exit(findings.length ? 1 : 0);
