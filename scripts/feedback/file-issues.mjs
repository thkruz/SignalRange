/**
 * Step 3: file issues from checked fields. No model takes part. Without --apply it only prints what it would do.
 *
 *   node scripts/feedback/file-issues.mjs --in <envelope.json> --triage <triage.json> --repo <owner/name> [--approve <id,id>] [--apply]
 *
 * A flagged row, a row that the model suspects and a row without a valid answer are held until the owner names their id
 * in --approve. The repository must be private and have the label `player-feedback`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { checkTriage, holdReasons, issueFor, LABEL, marker, option } from './lib.mjs';

const gh = (args, input) => execFileSync('gh', args, { input, encoding: 'utf8', windowsHide: true });
const repo = option('repo');
const apply = process.argv.includes('--apply');
if (!option('in') || !option('triage')) throw new Error('--in and --triage are needed');
if (apply && !repo) throw new Error('--apply needs --repo');

const { untrusted_feedback: rows } = JSON.parse(readFileSync(option('in'), 'utf8'));
const triage = checkTriage(JSON.parse(readFileSync(option('triage'), 'utf8')), rows);
const approved = new Set((option('approve') ?? '').split(',').filter(Boolean));

let filed = '';
if (apply) {
  if (gh(['repo', 'view', repo, '--json', 'visibility', '--jq', '.visibility']).trim() !== 'PRIVATE') throw new Error('player feedback goes to a private repository only');
  filed = gh(['issue', 'list', '--repo', repo, '--label', LABEL, '--state', 'all', '--limit', '5000', '--json', 'body']);
}

for (const row of rows) {
  const answer = triage.get(row.id);
  const reasons = holdReasons(row, answer);
  if (!answer || (reasons.length > 0 && !approved.has(row.id))) {
    console.log(`HELD  ${row.id}  ${reasons.join(', ')}`);
  } else if (filed.includes(marker(row.id))) {
    console.log(`KNOWN ${row.id}`);
  } else {
    const issue = issueFor(row, answer, reasons);
    if (apply) console.log(`FILED ${row.id}  ${gh(['issue', 'create', '--repo', repo, '--label', LABEL, '--title', issue.title, '--body-file', '-'], issue.body).trim()}`);
    else console.log(`WOULD FILE ${row.id}  ${issue.title}`);
  }
}
