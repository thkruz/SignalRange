/**
 * Step 2: a model without tools sorts the envelope. The rows go in on stdin; a fixed schema comes out.
 *
 *   node scripts/feedback/triage.mjs --in <envelope.json> --out <triage.json> [--model haiku]
 *
 * It starts `claude -p` with no tools, no MCP server, no settings, hooks or memory, in an empty folder, and without the
 * database keys in its environment. A batch that fails stays without an answer, so file-issues.mjs holds its rows.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { option, TRIAGE_PROMPT, TRIAGE_SCHEMA } from './lib.mjs';

const BATCH = 10;
const args = [
  '-p',
  ...['--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence'],
  ...['--tools', '', '--output-format', 'json', '--model', option('model') ?? 'haiku'],
  ...['--json-schema', JSON.stringify(TRIAGE_SCHEMA), '--system-prompt', TRIAGE_PROMPT],
];

function askModel(rows, cwd) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/SUPABASE|GITHUB|GH_/iu.test(name)));
  const run = spawnSync('claude', args, { cwd, env, input: JSON.stringify({ untrusted_feedback: rows }), encoding: 'utf8', timeout: 180_000, windowsHide: true });
  if (run.status !== 0) throw new Error(`the model call ended with ${run.status ?? run.error?.message}`);

  return JSON.parse(run.stdout).structured_output;
}

const input = option('in');
const out = option('out');
if (!input || !out) throw new Error('--in <envelope.json> and --out <triage.json> are needed');
const { untrusted_feedback: rows } = JSON.parse(readFileSync(input, 'utf8'));
const answer = { rows: [] };
const cwd = mkdtempSync(path.join(tmpdir(), 'sr-triage-'));
try {
  for (let i = 0; i < rows.length; i += BATCH) {
    try {
      answer.rows.push(...(askModel(rows.slice(i, i + BATCH), cwd)?.rows ?? []));
    } catch (error) {
      console.error(`rows ${i + 1} to ${Math.min(i + BATCH, rows.length)} have no answer: ${error.message}`);
      process.exitCode = 1;
    }
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
writeFileSync(out, `${JSON.stringify(answer, null, 2)}\n`);
console.log(`${answer.rows.length} answers for ${rows.length} rows. Written to ${out}`);
