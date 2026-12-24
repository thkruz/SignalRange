// Supabase Edge Function entry for the feedback count alert. NOT DEPLOYED yet: see README.md.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { type AlertDeps, DEFAULT_LIMITS, handleAlert, limitFrom } from './alert.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false, autoRefreshToken: false } });

const deps: AlertDeps = {
  async counts() {
    const { data, error } = await admin.rpc('feedback_day_counts');
    const total = Number(data?.total);
    const topAccount = Number(data?.top_account);
    if (error || !Number.isInteger(total) || !Number.isInteger(topAccount)) throw new Error('count failed');
    return { total, topAccount };
  },
  async notify(content) {
    // An unset webhook makes fetch throw, so the run fails instead of dropping the alert.
    const res = await fetch(Deno.env.get('FEEDBACK_ALERT_WEBHOOK') ?? '', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error('webhook failed');
  },
  limits: {
    total: limitFrom(Deno.env.get('FEEDBACK_ALERT_TOTAL'), DEFAULT_LIMITS.total),
    topAccount: limitFrom(Deno.env.get('FEEDBACK_ALERT_TOP_ACCOUNT'), DEFAULT_LIMITS.topAccount),
  },
};

Deno.serve((req) => handleAlert(req, deps, Deno.env.get('FEEDBACK_ALERT_SECRET') ?? ''));
