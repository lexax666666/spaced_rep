import { Logger } from '@nestjs/common';
import { requireMcpAuth } from '@better-auth/mcp';
import type { NextFunction, Request, Response } from 'express';
import type { BetterAuth } from './better-auth';
import { mcpResourceUrl } from './public-url';

/** What the MCP tools read from `ctx.getUser()`. */
export interface McpUser {
  /** The caller's users.id. */
  sub: string;
  scope?: string;
}

const logger = new Logger('McpAuth');

// Copies a Fetch Response (the 401 or 403 Better Auth built) onto Express.
async function sendFetchResponse(res: Response, response: globalThis.Response) {
  res.status(response.status);
  response.headers.forEach((value, name) => {
    if (name !== 'content-length' && name !== 'set-cookie') {
      res.setHeader(name, value);
    }
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) {
    res.setHeader('set-cookie', cookies);
  }
  res.send(Buffer.from(await response.arrayBuffer()));
}

function toFetchHeaders(req: Request): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      value.forEach((item) => headers.append(name, item));
    } else if (value !== undefined) {
      headers.set(name, value);
    }
  }
  return headers;
}

/**
 * Guards /mcp before the MCP transport reads the request. A request without a
 * valid access token issued for this server's /mcp gets the 401 whose
 * `WWW-Authenticate` header tells the client where to sign in. A valid one
 * puts the caller on `req.user`, where mcp-nest's `ctx.getUser()` finds it.
 *
 * This runs as Express middleware, not a Nest guard: mcp-nest's tools are
 * microservice handlers, which run after the HTTP response is already theirs.
 */
export function createMcpAuthMiddleware(auth: BetterAuth, publicUrl: string) {
  const resource = mcpResourceUrl(publicUrl);

  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Built per request, so two requests in flight never share a user.
      const verified: { user?: McpUser } = {};
      const check = requireMcpAuth(
        auth,
        (_request, claims) => {
          if (typeof claims.sub === 'string') {
            const scope =
              typeof claims.scope === 'string' ? claims.scope : undefined;
            verified.user = { sub: claims.sub, scope };
          }
          return new globalThis.Response(null, { status: 204 });
        },
        { resource },
      );
      // The token check needs the method, the address and the headers. The
      // body is left alone for the MCP transport to read.
      const request = new globalThis.Request(
        new URL(req.originalUrl, publicUrl),
        { method: req.method, headers: toFetchHeaders(req) },
      );
      const response = await check(request);
      if (response.status !== 204) {
        await sendFetchResponse(res, response);
        return;
      }
      const { user } = verified;
      if (!user) {
        // A verified token with no subject is a machine credential, not a user.
        res.status(401).json({ error: 'invalid_token' });
        return;
      }
      (req as Request & { user?: McpUser }).user = user;
      next();
    } catch (error) {
      logger.error('MCP token check failed', error as Error);
      next(error);
    }
  };
}
