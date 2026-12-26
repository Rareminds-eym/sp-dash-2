import { createClient } from '@supabase/supabase-js'
import { skillpassportDbConfig } from './skillpassport-db-config'
// SkillPassport application database, reached only from the server with the
// secret key (service_role; bypasses RLS). Authorize every caller first.
// Created on first use so `next build` needs no database credentials.
let client
function adminClient() {
  if (!client) {
    const { SUPABASE_URL, SUPABASE_SECRET_KEY } = skillpassportDbConfig(process.env)
    if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
      throw new Error('Missing SkillPassport database configuration (SUPABASE_URL, SUPABASE_SECRET_KEY)')
    }
    client = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
  }
  return client
}
export const supabaseAdmin = new Proxy({}, {
  get(_target, property) {
    const value = Reflect.get(adminClient(), property)
    return typeof value === 'function' ? value.bind(adminClient()) : value
  },
})
