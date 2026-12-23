import { createClient } from '@supabase/supabase-js'
import { skillpassportDbConfig } from './skillpassport-db-config'
// SkillPassport application database, reached only from the server with the
// secret key (service_role; bypasses RLS). Authorize every caller first.
const { SUPABASE_URL, SUPABASE_SECRET_KEY } = skillpassportDbConfig(process.env)
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  throw new Error('Missing SkillPassport database configuration (SUPABASE_URL, SUPABASE_SECRET_KEY)')
}
export const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})
