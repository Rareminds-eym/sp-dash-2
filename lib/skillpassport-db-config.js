/** The only application-database credentials: server-side SUPABASE_URL and SUPABASE_SECRET_KEY. */
export function skillpassportDbConfig(env) {
  return { SUPABASE_URL: env.SUPABASE_URL, SUPABASE_SECRET_KEY: env.SUPABASE_SECRET_KEY };
}
