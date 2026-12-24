// Supabase Edge Function entry. Wires real dependencies into the pure handler. NOT DEPLOYED yet: see README.md.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import scenarioIds from '../feedback-submit/scenario-ids.json' with { type: 'json' };
import { type Deps, handleClientErrors, RATE_LIMITS } from './handler.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false, autoRefreshToken: false } });
const scenarios = new Set<string>(scenarioIds);

const deps: Deps = {
  isRegisteredScenario: (id) => scenarios.has(id),
  async submit(batch) {
    const { data, error } = await admin.rpc('client_errors_submit', {
      p_session: batch.session,
      p_version: batch.version,
      p_commit: batch.commit,
      p_reports: batch.reports,
      p_hour: RATE_LIMITS.perHour,
      p_day: RATE_LIMITS.perDay,
      p_global_hour: RATE_LIMITS.globalPerHour,
    });
    if (error || !data) throw new Error('submit failed');
    return data.allowed ? { allowed: true, stored: Number(data.stored) } : { allowed: false, scope: data.scope, retryAfterSec: Number(data.retry_after_sec) || 60 };
  },
  log: (event, detail) => console.log(JSON.stringify({ event, ...detail })),
  allowedOrigin: Deno.env.get('FEEDBACK_ALLOWED_ORIGIN') ?? '*',
};

Deno.serve((req) => handleClientErrors(req, deps));
