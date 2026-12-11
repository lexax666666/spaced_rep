const LOCAL_URL = 'http://localhost:4000';

/**
 * The address clients reach this api at, which is also the sign-in server's
 * issuer and, with `/mcp`, the address MCP access tokens are issued for.
 *
 * Fly sets FLY_APP_NAME on every machine, so a preview, staging and production
 * each know their own `https://<app>.fly.dev` without a setting per pull
 * request. BETTER_AUTH_URL overrides it, for a custom domain or a test.
 */
export function resolvePublicUrl(env: NodeJS.ProcessEnv): string {
  const configured = env.BETTER_AUTH_URL?.trim();
  if (configured) {
    return new URL(configured).origin;
  }
  if (env.FLY_APP_NAME) {
    return `https://${env.FLY_APP_NAME}.fly.dev`;
  }
  return LOCAL_URL;
}

/** The MCP endpoint: tokens must be issued for exactly this address. */
export function mcpResourceUrl(publicUrl: string): string {
  return `${publicUrl}/mcp`;
}

const PREVIEW_APP = /-pr-\d+$/;

/**
 * Whether new accounts may be created through Better Auth here: on a pull
 * request's preview and locally, where every account is a throwaway, and
 * wherever BETTER_AUTH_OPEN_SIGN_UP is exactly "true" (set on staging, so MCP
 * can be tried there). Nothing verifies an email yet, so an open sign-up lets
 * anyone claim someone else's address, as POST /auth/register already does;
 * production keeps it closed until emails are verified.
 */
export function allowsBetterAuthSignUp(env: NodeJS.ProcessEnv): boolean {
  if (env.BETTER_AUTH_OPEN_SIGN_UP === 'true') {
    return true;
  }
  return !env.FLY_APP_NAME || PREVIEW_APP.test(env.FLY_APP_NAME);
}
