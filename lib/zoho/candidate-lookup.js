import { createClient } from '@supabase/supabase-js';
import { ZOHO_DEFAULTS } from './config';
import { skillpassportDbConfig } from '../skillpassport-db-config';
import { getConnectionAccessToken, recruitJson, RecruitFailure, ZOHO_HOSTS } from './oauth';
import { createConnectionQuota } from './source-quota';

const failure = (reason, retryAfterSeconds = 0) => ({ ok: false, reason, retryAfterSeconds });
const text = value => (value === null || value === undefined ? '' : String(value).trim());

/** Read one candidate and their job openings. The Zoho token never leaves this Worker. */
export async function lookupCandidate(env, candidateId,
  { database = createClient, getAccessToken = getConnectionAccessToken, fetcher = fetch } = {}) {
  if (typeof candidateId !== 'string' || !/^\d{1,40}$/.test(candidateId)) return failure('INVALID_CANDIDATE_ID');
  const config = skillpassportDbConfig(env);
  if (!config.SUPABASE_URL || !config.SUPABASE_SERVICE_ROLE_KEY) return failure('UNCONFIGURED');
  try {
    const db = database(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init = {}) => fetch(input, { ...init, signal: AbortSignal.timeout(ZOHO_DEFAULTS.dependencyTimeoutMs) }) },
    });
    const sources = await db.from('zoho_connections').select('id').eq('status', 'connected').limit(2);
    if (sources.error) return failure('UNAVAILABLE');
    // A candidate ID does not name its Recruit organization, so never guess between two.
    if (sources.data.length !== 1) return failure(sources.data.length ? 'AMBIGUOUS_CONNECTION' : 'NO_CONNECTION');

    const { connection, accessToken } = await getAccessToken(db, env, sources.data[0].id, { fetcher });
    const quota = createConnectionQuota(db, connection.id);
    const read = path => recruitJson(`${ZOHO_HOSTS[connection.region].api}/recruit/v2/Candidates/${candidateId}${path}`,
      { headers: { Authorization: `Zoho-oauthtoken ${accessToken}` } }, fetcher, quota);

    const record = (await read('')).data?.[0];
    if (!record) return failure('NOT_FOUND');
    const jobs = (await read('/associate')).data ?? [];
    return {
      ok: true,
      candidate: {
        id: candidateId,
        name: text(record.Full_Name),
        email: text(record.Email),
        status: text(record.Candidate_Status),
        expectedSalary: text(record.Expected_Salary),
        experienceYears: text(record.Experience_in_Years),
        currentJobTitle: text(record.Current_Job_Title),
      },
      // Recruit tracks the pipeline status per job; the candidate's own status is only one of them.
      jobs: jobs.map(job => ({ id: text(job.id), status: text(job.Candidate_Status) })).filter(job => job.id),
    };
  } catch (error) {
    const code = error instanceof RecruitFailure ? error.code : 'UNAVAILABLE';
    // Codes only: candidate details, tokens and provider bodies are never logged.
    console.error(JSON.stringify({ event: 'zoho_candidate_lookup_failed', code }));
    return failure(code, error instanceof RecruitFailure ? error.retryAfterSeconds : 0);
  }
}
