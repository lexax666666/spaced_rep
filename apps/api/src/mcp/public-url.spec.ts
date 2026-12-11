import {
  allowsBetterAuthSignUp,
  mcpResourceUrl,
  resolvePublicUrl,
} from './public-url';

describe('resolvePublicUrl', () => {
  it('should use BETTER_AUTH_URL when it is set, without a path or slash', () => {
    expect(
      resolvePublicUrl({
        BETTER_AUTH_URL: 'https://cards.example.com/ignored/',
        FLY_APP_NAME: 'spaced-rep-api',
      }),
    ).toBe('https://cards.example.com');
  });

  it("should use the Fly app's own address on Fly", () => {
    expect(resolvePublicUrl({ FLY_APP_NAME: 'spaced-rep-api-pr-18' })).toBe(
      'https://spaced-rep-api-pr-18.fly.dev',
    );
  });

  it('should fall back to the local port', () => {
    expect(resolvePublicUrl({})).toBe('http://localhost:4000');
  });

  it('should ignore a blank BETTER_AUTH_URL', () => {
    expect(resolvePublicUrl({ BETTER_AUTH_URL: '  ', FLY_APP_NAME: 'app' })).toBe(
      'https://app.fly.dev',
    );
  });
});

describe('mcpResourceUrl', () => {
  it('should be the /mcp endpoint of the public address', () => {
    expect(mcpResourceUrl('https://app.fly.dev')).toBe('https://app.fly.dev/mcp');
  });
});

describe('allowsBetterAuthSignUp', () => {
  it('should allow sign-up on a preview and locally', () => {
    expect(allowsBetterAuthSignUp({ FLY_APP_NAME: 'spaced-rep-api-pr-18' })).toBe(true);
    expect(allowsBetterAuthSignUp({})).toBe(true);
  });

  it('should not allow sign-up on staging or production', () => {
    expect(allowsBetterAuthSignUp({ FLY_APP_NAME: 'spaced-rep-api-staging' })).toBe(false);
    expect(allowsBetterAuthSignUp({ FLY_APP_NAME: 'spaced-rep-api' })).toBe(false);
  });

  it('should allow sign-up anywhere BETTER_AUTH_OPEN_SIGN_UP is true', () => {
    expect(
      allowsBetterAuthSignUp({
        FLY_APP_NAME: 'spaced-rep-api-staging',
        BETTER_AUTH_OPEN_SIGN_UP: 'true',
      }),
    ).toBe(true);
  });

  it('should keep sign-up closed for any other value of the flag', () => {
    for (const value of ['', 'false', 'TRUE', '1', 'yes']) {
      expect(
        allowsBetterAuthSignUp({
          FLY_APP_NAME: 'spaced-rep-api-staging',
          BETTER_AUTH_OPEN_SIGN_UP: value,
        }),
      ).toBe(false);
    }
  });
});
