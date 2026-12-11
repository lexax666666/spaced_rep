import { isTrustedClientMetadataUrl, resolveBetterAuthSecret } from './better-auth';

describe('resolveBetterAuthSecret', () => {
  it('should use BETTER_AUTH_SECRET when it is set', () => {
    expect(resolveBetterAuthSecret('a-dedicated-secret', 'jwt')).toBe('a-dedicated-secret');
  });

  it('should derive a long secret from JWT_SECRET that is not JWT_SECRET', () => {
    const derived = resolveBetterAuthSecret(undefined, 'short');
    expect(derived.length).toBeGreaterThanOrEqual(32);
    expect(derived).not.toContain('short');
    expect(resolveBetterAuthSecret(undefined, 'short')).toBe(derived);
    expect(resolveBetterAuthSecret(undefined, 'other')).not.toBe(derived);
  });
});

describe('isTrustedClientMetadataUrl', () => {
  it.each([
    'https://claude.ai/oauth/mcp-client-metadata',
    'https://api.anthropic.com/client.json',
    'https://chatgpt.com/client.json',
  ])('should trust %s', (url) => {
    expect(isTrustedClientMetadataUrl(url)).toBe(true);
  });

  it.each([
    'https://evil.example.com/client.json',
    'https://claude.ai.evil.example.com/client.json',
    'https://notclaude.ai/client.json',
    'not a url',
  ])('should not trust %s', (url) => {
    expect(isTrustedClientMetadataUrl(url)).toBe(false);
  });
});
