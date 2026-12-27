/**
 * Step 1: read new feedback through the read-only view and write the envelope to a file. It prints counts, never text.
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/feedback/export.mjs --out <file> [--limit 50]
 *   node scripts/feedback/export.mjs --from <rows.json> --out <file>      rows that were saved before
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { envelope, option } from './lib.mjs';

const out = option('out');
if (!out) throw new Error('--out <file> is missing');

async function fetchRows() {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set');
  const res = await fetch(`${url}/rest/v1/rpc/feedback_triage_rows`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify({ p_limit: Number(option('limit') ?? 50) }),
  });
  if (!res.ok) throw new Error(`the export failed: HTTP ${res.status}`);

  return res.json();
}

const from = option('from');
const file = envelope(from ? JSON.parse(readFileSync(from, 'utf8')) : await fetchRows());
writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`);
console.log(`${file.untrusted_feedback.length} rows, ${file.untrusted_feedback.filter((r) => r.risk_flags.length).length} flagged. Written to ${out}`);
