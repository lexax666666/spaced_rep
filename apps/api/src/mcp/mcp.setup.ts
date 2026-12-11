import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { McpStrategy, StreamableHttpTransport } from '@rekog/mcp-nest';
import { toNodeHandler } from 'better-auth/node';
import {
  json,
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { rateLimit } from 'express-rate-limit';
import { AUTH_BASE_PATH, BETTER_AUTH, type BetterAuth } from './better-auth';
import { createMcpAuthMiddleware, type McpUser } from './mcp-auth.middleware';
import { MCP_INSTRUCTIONS } from './mcp-instructions';
import { PUBLIC_URL } from './mcp.module';

export const MCP_PATH = '/mcp';
const MCP_SERVER_NAME = 'spaced-rep';
const MCP_SERVER_VERSION = '0.1.0';

/** How many requests one signed-in user may send to /mcp in a minute. */
export const MCP_CALLS_PER_MINUTE = 120;
const ONE_MINUTE_MS = 60_000;
// A step type's code travels inside a tool call, or in the body of the
// step type routes: three columns of up to 100,000 characters each.
// Express's default of 100 kB would cut that off.
const STEP_CODE_BODY_LIMIT = '1mb';
const STEP_TYPES_PATH = '/step-types';

/**
 * Limits each signed-in user's requests to /mcp. Counted in this process's
 * memory, so with two machines a user gets up to twice the limit; a shared
 * store can come when traffic asks for it.
 */
function createMcpRateLimit() {
  return rateLimit({
    windowMs: ONE_MINUTE_MS,
    limit: MCP_CALLS_PER_MINUTE,
    // Mounted after the token check, which put the user on the request.
    keyGenerator: (req) => (req as Request & { user: McpUser }).user.sub,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Too many requests. Try again in a minute.' },
      id: null,
    },
    // The key is the user, never the address, so the proxy's
    // X-Forwarded-For header does not matter here.
    validate: { xForwardedForHeader: false },
  });
}

/**
 * The step type routes carry code too, so their bodies may be larger. On a
 * REST route the token is checked by a Nest guard, which runs after the body
 * is read, so the larger limit is given only to a POST whose token is valid:
 * anyone else falls through to the default parser and its small limit, and
 * to the guard's 401.
 */
function createStepCodeBodyParser(jwtService: JwtService) {
  const largeJson = json({ limit: STEP_CODE_BODY_LIMIT });

  return (req: Request, res: Response, next: NextFunction): void => {
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (req.method !== 'POST' || scheme !== 'Bearer' || !token) {
      next();
      return;
    }
    jwtService.verifyAsync(token).then(
      () => largeJson(req, res, next),
      () => next(),
    );
  };
}

// JSON-RPC's "invalid request".
const JSON_RPC_INVALID_REQUEST = -32600;

/**
 * Refuses a request that carries several JSON-RPC messages. The MCP SDK still
 * runs such a batch, an older form the current MCP spec dropped, and every
 * message in it could be a tool call while the rate limit counted one request.
 */
function refuseBatches(req: Request, res: Response, next: NextFunction): void {
  if (Array.isArray(req.body)) {
    res.status(400).json({
      jsonrpc: '2.0',
      error: { code: JSON_RPC_INVALID_REQUEST, message: 'Send one message per request.' },
      id: null,
    });
    return;
  }
  next();
}

/**
 * Mounts what lives outside Nest's routing, in this order:
 *
 * 1. Better Auth's handler, on its own routes and on the two OAuth metadata
 *    documents under /.well-known, which MCP clients look for at the root,
 *    before any body parser: it reads request bodies itself.
 * 2. On /mcp: the token check, then the rate limit per user, then a JSON body
 *    parser with a larger limit, then the refusal of batches. A request
 *    without a valid token is refused before its body is read.
 * 3. The JSON body parser for every other route (the app is created with
 *    `bodyParser: false` so step 1 sees raw bodies), with a larger limit on
 *    /step-types. It skips /mcp, whose body is already parsed.
 * 4. mcp-nest's MCP transport on /mcp.
 *
 * Called by main.ts and by the e2e tests, before `listen()` or `init()`.
 */
export async function setUpMcp(app: INestApplication): Promise<void> {
  const auth = app.get<BetterAuth>(BETTER_AUTH);
  const publicUrl = app.get<string>(PUBLIC_URL);
  const server = app.getHttpAdapter().getInstance() as Express;

  const authHandler = toNodeHandler(auth);
  server.all(`${AUTH_BASE_PATH}/*splat`, authHandler);
  server.get('/.well-known/oauth-authorization-server{/*splat}', authHandler);
  server.get('/.well-known/oauth-protected-resource{/*splat}', authHandler);

  server.use(MCP_PATH, createMcpAuthMiddleware(auth, publicUrl));
  server.use(MCP_PATH, createMcpRateLimit());
  server.use(MCP_PATH, json({ limit: STEP_CODE_BODY_LIMIT }));
  server.use(MCP_PATH, refuseBatches);

  server.use(
    STEP_TYPES_PATH,
    createStepCodeBodyParser(app.get(JwtService, { strict: false })),
  );
  server.use(json());

  const mcp = new McpStrategy({
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
    instructions: MCP_INSTRUCTIONS,
    transports: [
      new StreamableHttpTransport({
        endpoint: MCP_PATH,
        // Reject requests addressed to any other host (DNS rebinding).
        security: { allowedHosts: [new URL(publicUrl).hostname] },
      }),
    ],
  });
  mcp.setHttpAdapter(app.getHttpAdapter());
  app.connectMicroservice({ strategy: mcp });
  await app.startAllMicroservices();
}
