import { INestApplication } from '@nestjs/common';
import { McpStrategy, StreamableHttpTransport } from '@rekog/mcp-nest';
import { toNodeHandler } from 'better-auth/node';
import { json, type Express } from 'express';
import { AUTH_BASE_PATH, BETTER_AUTH, type BetterAuth } from './better-auth';
import { createMcpAuthMiddleware } from './mcp-auth.middleware';
import { PUBLIC_URL } from './mcp.module';

export const MCP_PATH = '/mcp';
const MCP_SERVER_NAME = 'spaced-rep';
const MCP_SERVER_VERSION = '0.1.0';

/**
 * Mounts what lives outside Nest's routing, in this order:
 *
 * 1. Better Auth's handler, on its own routes and on the two OAuth metadata
 *    documents under /.well-known, which MCP clients look for at the root,
 *    before any body parser: it reads request bodies itself.
 * 2. The JSON body parser for every other route (the app is created with
 *    `bodyParser: false` so step 1 sees raw bodies).
 * 3. The token check on /mcp, then mcp-nest's MCP transport there.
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
  server.use(json());

  server.use(MCP_PATH, createMcpAuthMiddleware(auth, publicUrl));

  const mcp = new McpStrategy({
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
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
