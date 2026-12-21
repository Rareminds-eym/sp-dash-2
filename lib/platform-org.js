const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PlatformOrgConfigError extends Error {
  constructor() {
    super('PLATFORM_ORG_ID is not configured');
    this.name = 'PlatformOrgConfigError';
  }
}

/**
 * The SSO platform organization id, read from validated configuration
 * (`PLATFORM_ORG_ID`, set per environment in wrangler.toml and local env files).
 * There is no default: a missing or malformed value throws PlatformOrgConfigError.
 */
export function platformOrgId() {
  const value = process.env.PLATFORM_ORG_ID?.trim();
  if (!value || !UUID.test(value)) throw new PlatformOrgConfigError();
  return value.toLowerCase();
}
