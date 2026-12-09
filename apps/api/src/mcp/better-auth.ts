import { createHmac } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { jwt } from 'better-auth/plugins';
import { mcp } from '@better-auth/mcp';
import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  account,
  jwks,
  oauthAccessToken,
  oauthClient,
  oauthClientAssertion,
  oauthClientResource,
  oauthConsent,
  oauthRefreshToken,
  oauthResource,
  session,
  users,
  verification,
} from '@repo/db';
import { mcpResourceUrl } from './public-url';

export const BETTER_AUTH = 'BETTER_AUTH';

// Where the sign-in server's own routes live, and its two pages.
export const AUTH_BASE_PATH = '/api/auth';
export const SIGN_IN_PATH = '/sign-in';
export const CONSENT_PATH = '/consent';

const MIN_SECRET_LENGTH = 32;
// Separates the derived key from the api's own use of JWT_SECRET.
const DERIVED_SECRET_LABEL = 'spaced-rep better-auth secret v1';

/**
 * BETTER_AUTH_SECRET when it is set. Otherwise a key derived from JWT_SECRET,
 * which every environment already has (proof of concept): always long enough
 * and never the JWT key itself, but rotating JWT_SECRET then signs everyone out
 * of MCP. A dedicated BETTER_AUTH_SECRET comes before staging.
 */
export function resolveBetterAuthSecret(
  betterAuthSecret: string | undefined,
  jwtSecret: string,
): string {
  if (betterAuthSecret) {
    return betterAuthSecret;
  }
  return createHmac('sha256', jwtSecret)
    .update(DERIVED_SECRET_LABEL)
    .digest('base64url');
}

// Hosts allowed to serve a Client ID Metadata Document, the way Claude and
// ChatGPT register themselves. Any HTTPS address would otherwise do, and a
// look-alike client could be one click from a person's decks.
export const TRUSTED_CLIENT_HOSTS = [
  'claude.ai',
  'claude.com',
  'anthropic.com',
  'chatgpt.com',
  'openai.com',
];

export function isTrustedClientMetadataUrl(clientIdUrl: string): boolean {
  let host: string;
  try {
    host = new URL(clientIdUrl).hostname;
  } catch {
    return false;
  }
  return TRUSTED_CLIENT_HOSTS.some(
    (trusted) => host === trusted || host.endsWith(`.${trusted}`),
  );
}

export interface BetterAuthSettings {
  db: NodePgDatabase;
  publicUrl: string;
  secret: string;
  /** Whether new accounts may be created here (allowsBetterAuthSignUp). */
  allowSignUp: boolean;
}

/**
 * The sign-in server MCP clients use (proof of concept). Users are rows in the
 * app's own `users` table, so `sub` in an access token is a `users.id`.
 * Ids come from the database's uuid_generate_v7() default.
 *
 * Only MCP sign-in goes through it for now: the api's own routes still use
 * POST /auth/register, POST /auth/login and their JWTs.
 */
export function createBetterAuth({
  db,
  publicUrl,
  secret,
  allowSignUp,
}: BetterAuthSettings) {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `The Better Auth secret must be at least ${MIN_SECRET_LENGTH} characters`,
    );
  }

  return betterAuth({
    baseURL: publicUrl,
    basePath: AUTH_BASE_PATH,
    secret,
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: users,
        session,
        account,
        verification,
        jwks,
        oauthClient,
        oauthResource,
        oauthClientResource,
        oauthRefreshToken,
        oauthAccessToken,
        oauthConsent,
        oauthClientAssertion,
      },
    }),
    emailAndPassword: { enabled: true, disableSignUp: !allowSignUp },
    advanced: {
      database: { generateId: 'uuid' },
      // Fly's proxy sets Fly-Client-IP; X-Forwarded-For can be supplied by
      // the caller. Rate limits on sign-in key off this address.
      ipAddress: { ipAddressHeaders: ['fly-client-ip'] },
    },
    // The MCP plugin's token endpoint replaces Better Auth's own /token.
    disabledPaths: ['/token'],
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        resource: mcpResourceUrl(publicUrl),
        loginPage: SIGN_IN_PATH,
        consentPage: CONSENT_PATH,
      }),
      cimd({
        fetchClientMetadataResource,
        metadataProfile: 'mcp-2026-07-28',
        isMetadataDocumentUrlAllowed: isTrustedClientMetadataUrl,
      }),
    ],
  });
}

export type BetterAuth = ReturnType<typeof createBetterAuth>;
