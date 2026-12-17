import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlatformOrgConfigError, platformOrgId } from '../platform-org';

afterEach(() => { vi.unstubAllEnvs(); });

describe('platformOrgId', () => {
  it('returns the configured platform organization id, normalized', () => {
    vi.stubEnv('PLATFORM_ORG_ID', ' 0000000A-0000-0000-0000-000000000001 ');
    expect(platformOrgId()).toBe('0000000a-0000-0000-0000-000000000001');
  });

  it.each([[''], ['   '], ['platform'], ['00000000-0000-0000-0000-00000000000']])(
    'throws for a missing or malformed value %j (no default)', (value) => {
      vi.stubEnv('PLATFORM_ORG_ID', value);
      expect(() => platformOrgId()).toThrow(PlatformOrgConfigError);
    });

  it('throws when the variable is absent', () => {
    vi.stubEnv('PLATFORM_ORG_ID', undefined as unknown as string);
    expect(() => platformOrgId()).toThrow(PlatformOrgConfigError);
  });
});
