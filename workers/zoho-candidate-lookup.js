import { WorkerEntrypoint } from 'cloudflare:workers';
import { lookupCandidate } from '../lib/zoho/candidate-lookup';

/** Private RPC for SkillPassport's service binding; no public HTTP route. */
export class ZohoCandidateLookup extends WorkerEntrypoint {
  async lookupCandidate(candidateId) { return lookupCandidate(this.env, candidateId); }
  async fetch() { return new Response('Not found', { status: 404 }); }
}
