import { ZOHO_DEFAULTS, readZohoConfig, zohoProfileName } from './config';
import {sourceOperationsRuntime} from './source-operations-runtime';
import { createClient } from '@supabase/supabase-js';
import { discoveryConsumer } from './discovery-consumer';
import { approvedConsumer } from './approved-consumer';
import { executeApprovedOperation } from './approved-execution';
import { jobDestination } from './job-destination';
import { stagingAuthority } from './discovery-authority';
import { skillpassportDbConfig } from '../skillpassport-db-config';
import { integrationFailure } from './diagnostics';

export const RECOVERY_CRON = ZOHO_DEFAULTS.recoveryCron;

export function queueNames(env) {
  const {environment}=readZohoConfig(env);
  if (!environment) return null;
  const suffix = environment === 'production' ? '' : `-${environment}`;
  return { discovery: `zoho-recruit-discovery${suffix}`, approved: `zoho-recruit-approved${suffix}` };
}
function enabled(env) {
  return readZohoConfig(env).background && Boolean(queueNames(env));
}
/**
 * Why the restricted reader cannot run, as a closed code, or null when it can.
 * Configuration guard only: PostgREST verifies the token signature and role at use.
 */
export function discoveryCredentialProblem(env) {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY } = skillpassportDbConfig(env);
  if (!SUPABASE_URL) return 'DATABASE_URL_MISSING';
  if (typeof SUPABASE_SECRET_KEY !== 'string' || !SUPABASE_SECRET_KEY.startsWith('sb_secret_')) return 'SECRET_KEY_INVALID';
  const token = env.ZOHO_DISCOVERY_DB_TOKEN;
  if (typeof token !== 'string' || !token) return 'READER_TOKEN_MISSING';
  let claims;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return 'READER_TOKEN_MALFORMED';
    claims = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
  } catch { return 'READER_TOKEN_MALFORMED'; }
  if (claims?.role !== 'zoho_discovery') return 'READER_TOKEN_ROLE';
  if (!Number.isSafeInteger(claims.exp) || claims.exp * 1000 <= Date.now() + 60000) return 'READER_TOKEN_EXPIRED';
  return null;
}
function unavailable(problem) {
  return Object.assign(new Error(`Restricted discovery database unavailable: ${problem}`), { code: problem });
}
export function discoveryDatabase(env) {
  const problem = discoveryCredentialProblem(env);
  if (problem) throw unavailable(problem);
  const { SUPABASE_URL, SUPABASE_SECRET_KEY } = skillpassportDbConfig(env);
  const token = env.ZOHO_DISCOVERY_DB_TOKEN;
  // The secret key only passes the API gateway; the reader JWT sets the database role.
  // Every request is re-checked and forced to carry that JWT, so none can run as service_role.
  return createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
    accessToken: async () => token,
    global: {
      fetch: (input, init = {}) => {
        const current = discoveryCredentialProblem(env);
        if (current) return Promise.reject(unavailable(current));
        const headers = new Headers(init.headers);
        headers.set('Authorization', `Bearer ${token}`);
        return fetch(input, { ...init, headers, signal: AbortSignal.timeout(ZOHO_DEFAULTS.requestTimeoutMs) });
      },
    },
  });
}

/** Local capabilities, not public HTTP routes or additional service deployments.
 * The hosting runtime is trusted and already holds database credentials. Passing
 * these narrow objects to modules does not sandbox the hosting runtime itself.
 */
export function integrationRuntime(env, dependencies = {}) {
  const active = enabled(env);
  const policyProfile=active?zohoProfileName(env):'blocked';
  const sourceOperations=sourceOperationsRuntime({...env,ENVIRONMENT:policyProfile},dependencies.sourceOperations);
  let db;
  const storage = () => (db ??= dependencies.database ? dependencies.database() : discoveryDatabase(env));
  const config = skillpassportDbConfig(env);
  const authority = {
    async fetch(request) {
      // Re-evaluated per request: the reader token expires while the runtime lives.
      const problem = active ? discoveryCredentialProblem(env) : 'DISCOVERY_DISABLED';
      if (request.method === 'GET' && new URL(request.url).pathname === '/readiness')
        return Response.json({ version: 1, ready: problem === null, ...(problem ? { reason: problem } : {}),
          stagingOnly: true, emailPolicy: 'forbidden' });
      if (problem) {
        if (problem !== 'DISCOVERY_DISABLED') integrationFailure('zoho_discovery_unavailable', { code: problem });
        return Response.json({ error: 'Unavailable', reason: problem }, { status: 503 });
      }
      return stagingAuthority(request, storage());
    },
  };
  // Enumerate capabilities rather than spreading the host's mail/SSO/environment.
  const discoveryEnv = {
    ENVIRONMENT: policyProfile,
    ZOHO_CLIENT_ID: env.ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET: env.ZOHO_CLIENT_SECRET,
    ZOHO_TOKEN_ENCRYPTION_KEY: env.ZOHO_TOKEN_ENCRYPTION_KEY,
    ZOHO_TOKEN_ENCRYPTION_KEYS:env.ZOHO_TOKEN_ENCRYPTION_KEYS,ZOHO_TOKEN_ENCRYPTION_ACTIVE_KEY_ID:env.ZOHO_TOKEN_ENCRYPTION_ACTIVE_KEY_ID,
    ZOHO_DISCOVERY_QUEUE: env.ZOHO_DISCOVERY_QUEUE, ZOHO_DISCOVERY_AUTHORITY: authority,
  };
  const executionEnv = {
    ENVIRONMENT: policyProfile,
    ...config,
    recoveryEnabled: active,
    ZOHO_APPROVED_QUEUE: env.ZOHO_APPROVED_QUEUE,
    ZOHO_APPROVER_AUTHORITY: env.ZOHO_APPROVER_AUTHORITY,
    ZOHO_CANDIDATE_DESTINATION: env.ZOHO_CANDIDATE_DESTINATION,
    ZOHO_JOB_DESTINATION: env.ZOHO_JOB_DESTINATION ?? jobDestination({
      JOB_INDEX_SERVICE: env.JOB_INDEX_SERVICE,
      ENVIRONMENT: policyProfile,
      ...config,
      ZOHO_APPROVER_AUTHORITY: env.ZOHO_APPROVER_AUTHORITY,
    }, dependencies.jobDestination),
  };
  return {
    discovery: { fetch: request => discoveryConsumer.fetch(request, discoveryEnv) },
    executor: { fetch: request => approvedConsumer.fetch(request, executionEnv) },
    async reconcileReceipt(operationId, database) {
      if (!active) throw new Error('Receipt recovery disabled');
      return executeApprovedOperation(database, { operationId, mode: 'reconcile' }, executionEnv);
    },
    async queue(batch) {
      const names = queueNames(env);
      if (names && batch.queue === names.discovery) {
        for(const message of batch.messages) {
          if(sourceOperations.recognizes(message.body)) await sourceOperations.message(message);
          else await discoveryConsumer.queue({...batch,messages:[message]},discoveryEnv);
        }
        return true;
      }
      if (names && batch.queue === names.approved) { await approvedConsumer.queue(batch, executionEnv, { database: dependencies.executionDatabase }); return true; }
      return false;
    },
    async scheduled(controller) {
      if (!active || controller.cron !== RECOVERY_CRON) return;
      // One unavailable destination must not stop unrelated source recovery.
      const results = await Promise.allSettled([
        readZohoConfig(env).privacyCleanup ? (async () => {
          const problem = discoveryCredentialProblem(env);
          if (problem) throw unavailable(problem);
          const { error } = await storage().rpc('zoho_cleanup_source_payloads', {});
          if (error) throw new Error('Source privacy cleanup unavailable');
        })() : Promise.resolve(),
        sourceOperations.scheduled(),
        discoveryConsumer.scheduled(controller, discoveryEnv), approvedConsumer.scheduled(controller, executionEnv, { database: dependencies.executionDatabase }),
        readZohoConfig(env).projectionDelivery ? (async () => {
          if (typeof env.ZOHO_CANDIDATE_DESTINATION?.recoverProjections !== 'function') throw new Error('Projection recovery unavailable');
          await env.ZOHO_CANDIDATE_DESTINATION.recoverProjections();
        })() : Promise.resolve(),
      ]);
      if (results.some(result => result.status === 'rejected')) {
        const components = ['source_privacy', 'source_operations', 'discovery', 'approved_execution', 'projection_delivery'];
        console.error(JSON.stringify({event:'zoho_recovery_incomplete', components:results.flatMap((result,index)=>result.status==='rejected'?[components[index]]:[])}));
        throw new Error('Integration recovery incomplete');
      }
    },
  };
}
