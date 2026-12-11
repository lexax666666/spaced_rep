import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { createServer } from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { CARDS_VIEW_URI, MCP_APP_MIME_TYPE } from '@repo/mcp-ui/contract';
import { AppModule } from './../src/app.module';
import { PG_POOL } from './../src/db/database.module';
import { BETTER_AUTH, type BetterAuth } from './../src/mcp/better-auth';
import { setUpMcp } from './../src/mcp/mcp.setup';

/*
 * The MCP sign-in, end to end, the way an MCP client walks it: discover the
 * sign-in server from /mcp's 401, sign in, approve, trade the code for a token
 * issued for /mcp, then call the tools as that user. Runs on a real port,
 * because tokens are issued for an exact address.
 */

const REDIRECT_URI = 'http://127.0.0.1:9/callback';
const PASSWORD = 'correct-horse-battery';

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, () => {
      const address = server.address();
      server.close(() =>
        typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port')),
      );
    });
  });
}

// What Better Auth's oauthProviderClient() plugin, and the sign-in pages,
// send back as `oauth_query`.
function signedOAuthQuery(pageUrl: string): string {
  const params = new URL(pageUrl).searchParams;
  const names = new Set(params.getAll('ba_param'));
  const signed = new URLSearchParams();
  for (const [key, value] of params.entries()) {
    if (key === 'sig' || key === 'ba_param' || names.has(key)) signed.append(key, value);
  }
  return signed.toString();
}

// A browser opening the authorize link gets a 302. Node's fetch marks every
// request `sec-fetch-mode: cors`, so Better Auth answers it as a page's
// fetch() instead: 200 with { redirect: true, url }. Either way, the next stop.
async function nextLocation(response: Response): Promise<string> {
  if (response.status === 302) return response.headers.get('location')!;
  expect(response.status).toBe(200);
  const body = (await response.json()) as { redirect?: boolean; url?: string };
  expect(body.redirect).toBe(true);
  return body.url!;
}

function cookiesFrom(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
}

describe('MCP (e2e)', () => {
  let app: INestApplication;
  let pool: Pool;
  let baseUrl: string;
  let mcpUrl: string;
  let clientId: string;

  beforeAll(async () => {
    const port = await freePort();
    baseUrl = `http://localhost:${port}`;
    mcpUrl = `${baseUrl}/mcp`;
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.JWT_SECRET = 'test-secret';
    process.env.BETTER_AUTH_SECRET = 'test-better-auth-secret-of-32-characters';
    process.env.BETTER_AUTH_URL = baseUrl;

    pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PG_POOL)
      .useValue(pool)
      .compile();

    app = moduleFixture.createNestApplication({ bodyParser: false });
    await setUpMcp(app);
    await app.listen(port, '127.0.0.1');

    await pool.query('TRUNCATE TABLE users, oauth_client, oauth_resource, jwks CASCADE');
    await pool.query(`INSERT INTO step_types (name) VALUES ('FLASH_CARD_GENERAL')`);
    await pool.query(
      `INSERT INTO step_type_versions (step_type_id, version)
       SELECT id, 1 FROM step_types WHERE name = 'FLASH_CARD_GENERAL'`,
    );

    // Claude registers itself with a Client ID Metadata Document, which this
    // server fetches over HTTPS; a test cannot host one, so a signed-in user
    // registers a public client the way an admin would.
    const owner = await signUp(`client-owner-${Date.now()}@example.com`);
    const auth = app.get<BetterAuth>(BETTER_AUTH);
    const client = await auth.api.adminCreateOAuthClient({
      headers: new Headers({ cookie: owner.cookie }),
      body: {
        client_name: 'MCP e2e',
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: 'none',
        // A loopback redirect, as Claude Code uses, is for native clients.
        application_type: 'native',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      },
    });
    clientId = client.client_id;
  });

  afterAll(async () => {
    delete process.env.BETTER_AUTH_URL;
    await app?.close();
  });

  /** Signs up through Better Auth; returns the user id and session cookie. */
  async function signUp(email: string): Promise<{ userId: string; cookie: string }> {
    const response = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: baseUrl },
      body: JSON.stringify({ name: 'MCP user', email, password: PASSWORD }),
    });
    expect(response.status).toBe(200);
    const userId = ((await response.json()) as { user: { id: string } }).user.id;
    return { userId, cookie: cookiesFrom(response) };
  }

  /** Signs up, approves and returns an access token issued for /mcp. */
  async function signInThroughOAuth(email: string): Promise<{ token: string; userId: string }> {
    const { userId, cookie } = await signUp(email);

    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authorizeUrl = new URL(`${baseUrl}/api/auth/oauth2/authorize`);
    authorizeUrl.search = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      state: 'state-1',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: mcpUrl,
    }).toString();
    const authorize = await fetch(authorizeUrl, { headers: { cookie }, redirect: 'manual' });
    const consentPage = new URL(await nextLocation(authorize), baseUrl).toString();
    expect(new URL(consentPage).pathname).toBe('/consent');

    const consent = await fetch(`${baseUrl}/api/auth/oauth2/consent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin: baseUrl },
      body: JSON.stringify({ accept: true, oauth_query: signedOAuthQuery(consentPage) }),
    });
    expect(consent.status).toBe(200);
    const callback = new URL(((await consent.json()) as { url: string }).url);
    expect(`${callback.origin}${callback.pathname}`).toBe(REDIRECT_URI);
    expect(callback.searchParams.get('state')).toBe('state-1');
    const code = callback.searchParams.get('code');
    expect(code).toBeTruthy();

    const tokenResponse = await fetch(`${baseUrl}/api/auth/oauth2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: code!,
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        code_verifier: verifier,
        resource: mcpUrl,
      }),
    });
    expect(tokenResponse.status).toBe(200);
    const { access_token } = (await tokenResponse.json()) as { access_token: string };
    return { token: access_token, userId };
  }

  async function connect(token: string): Promise<Client> {
    const client = new Client({ name: 'mcp-e2e', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(mcpUrl), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    return client;
  }

  function toolJson<T>(result: { content: unknown; isError?: boolean }): T {
    expect(result.isError).toBeFalsy();
    const [block] = result.content as { type: string; text: string }[];
    return JSON.parse(block.text) as T;
  }

  describe('Discovery', () => {
    it('should answer /mcp without a token with 401 pointing at the metadata', async () => {
      const response = await fetch(mcpUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      expect(response.status).toBe(401);
      const challenge = response.headers.get('www-authenticate') ?? '';
      expect(challenge).toContain('resource_metadata=');
    });

    it('should publish protected resource metadata naming /mcp and the sign-in server', async () => {
      const response = await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp`);
      expect(response.status).toBe(200);
      const metadata = (await response.json()) as { resource: string; authorization_servers: string[] };
      expect(metadata.resource).toBe(mcpUrl);
      expect(metadata.authorization_servers).toEqual([`${baseUrl}/api/auth`]);
    });

    it('should publish authorization server metadata at the root', async () => {
      const response = await fetch(`${baseUrl}/.well-known/oauth-authorization-server/api/auth`);
      expect(response.status).toBe(200);
      const metadata = (await response.json()) as Record<string, unknown>;
      expect(metadata.issuer).toBe(`${baseUrl}/api/auth`);
      expect(metadata.client_id_metadata_document_supported).toBe(true);
      expect(metadata.code_challenge_methods_supported).toEqual(['S256']);
    });

    it('should serve the sign-in and consent pages, unframeable and script-locked', async () => {
      for (const path of ['/sign-in', '/consent']) {
        const response = await fetch(`${baseUrl}${path}`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('text/html');
        const csp = response.headers.get('content-security-policy') ?? '';
        expect(csp).toContain("frame-ancestors 'none'");
        expect(csp).toMatch(/script-src 'sha256-[A-Za-z0-9+/=]+'/);
        expect(response.headers.get('referrer-policy')).toBe('no-referrer');
      }
    });
  });

  describe('Tools', () => {
    let client: Client;
    let userId: string;

    beforeAll(async () => {
      const signedIn = await signInThroughOAuth(`mcp-${Date.now()}@example.com`);
      userId = signedIn.userId;
      client = await connect(signedIn.token);
    });

    afterAll(async () => {
      await client?.close();
    });

    it('should keep Better Auth users in the users table with v7 ids', async () => {
      const { rows } = await pool.query<{ id: string }>('SELECT id FROM users WHERE id = $1', [userId]);
      expect(rows).toHaveLength(1);
      expect(rows[0].id[14]).toBe('7');
    });

    it('should list the four tools with titles and hints', async () => {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        'create_deck',
        'create_flashcard',
        'list_cards',
        'list_decks',
      ]);
      for (const tool of tools) {
        expect(tool.title).toBeTruthy();
        expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
      }
    });

    it('should create a deck, list it and add a flashcard as the signed-in user', async () => {
      const deck = toolJson<{ id: string; name: string }>(
        await client.callTool({ name: 'create_deck', arguments: { name: 'Spanish' } }),
      );
      expect(deck.name).toBe('Spanish');

      const decks = toolJson<{ id: string }[]>(
        await client.callTool({ name: 'list_decks', arguments: {} }),
      );
      expect(decks.map((item) => item.id)).toEqual([deck.id]);

      const card = toolJson<{ id: string; deckId: string; steps: number }>(
        await client.callTool({
          name: 'create_flashcard',
          arguments: { deckId: deck.id, front: 'el perro', back: 'the dog' },
        }),
      );
      expect(card).toMatchObject({ deckId: deck.id, steps: 1 });

      const { rows } = await pool.query<{ user_id: string; data: unknown }>(
        `SELECT c.user_id, s.data FROM cards c JOIN steps s ON s.card_id = c.id WHERE c.id = $1`,
        [card.id],
      );
      expect(rows).toEqual([{ user_id: userId, data: { front: 'el perro', back: 'the dog' } }]);
    });

    it("should refuse to add a card to another user's deck", async () => {
      const other = await pool.query<{ id: string }>(
        `INSERT INTO users (email) VALUES ('other-${Date.now()}@example.com') RETURNING id`,
      );
      const deck = await pool.query<{ id: string }>(
        `INSERT INTO decks (user_id, name, new_cards_per_day, review_cards_per_day)
         VALUES ($1, 'Not yours', 20, 200) RETURNING id`,
        [other.rows[0].id],
      );
      const result = await client.callTool({
        name: 'create_flashcard',
        arguments: { deckId: deck.rows[0].id, front: 'a', back: 'b' },
      });
      expect(result.isError).toBe(true);
    });

    it('should point list_cards at the cards view and describe its output', async () => {
      const { tools } = await client.listTools();
      const listCards = tools.find((tool) => tool.name === 'list_cards');
      expect(listCards?._meta).toMatchObject({
        ui: { resourceUri: CARDS_VIEW_URI },
        'ui/resourceUri': CARDS_VIEW_URI,
      });
      expect(listCards?.outputSchema?.properties).toHaveProperty('cards');
      expect(listCards?.annotations?.readOnlyHint).toBe(true);
    });

    it('should serve the cards view as one self-contained MCP App page', async () => {
      const { resources } = await client.listResources();
      expect(resources).toContainEqual(
        expect.objectContaining({ uri: CARDS_VIEW_URI, mimeType: MCP_APP_MIME_TYPE }),
      );

      const { contents } = await client.readResource({ uri: CARDS_VIEW_URI });
      expect(contents).toHaveLength(1);
      const [page] = contents as { uri: string; mimeType: string; text: string }[];
      expect(page.uri).toBe(CARDS_VIEW_URI);
      expect(page.mimeType).toBe(MCP_APP_MIME_TYPE);
      expect(page.text).toContain('<script type="module"');
      // Everything is inlined: the page loads nothing from anywhere.
      expect(page.text).not.toMatch(/<script[^>]+src=|<link[^>]+href=/);
    });

    it("should list a deck's cards as structured content for the view", async () => {
      const deck = toolJson<{ id: string }>(
        await client.callTool({ name: 'create_deck', arguments: { name: 'French' } }),
      );
      for (const [front, back] of [['le chien', 'the dog'], ['le chat', 'the cat']]) {
        await client.callTool({ name: 'create_flashcard', arguments: { deckId: deck.id, front, back } });
      }

      const result = await client.callTool({ name: 'list_cards', arguments: { deckId: deck.id } });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toEqual({
        deck: { id: deck.id, name: 'French' },
        // Newest first, the order the api's card list uses.
        cards: [
          { id: expect.any(String), steps: [{ label: 'Flashcard', front: 'le chat', back: 'the cat' }] },
          { id: expect.any(String), steps: [{ label: 'Flashcard', front: 'le chien', back: 'the dog' }] },
        ],
        total: 2,
      });
      // Hosts that show no view still get the cards as text.
      const [block] = result.content as { type: string; text: string }[];
      expect(block.text).toContain('le chien');

      const first = await client.callTool({ name: 'list_cards', arguments: { deckId: deck.id, limit: 1 } });
      expect(first.structuredContent).toMatchObject({ cards: [{ steps: [{ front: 'le chat' }] }], total: 2 });
      expect((first.structuredContent as { cards: unknown[] }).cards).toHaveLength(1);

      const tooMany = await client.callTool({ name: 'list_cards', arguments: { deckId: deck.id, limit: 201 } });
      expect(tooMany.isError).toBe(true);
    });

    it("should refuse to list another user's deck", async () => {
      const other = await pool.query<{ id: string }>(
        `INSERT INTO users (email) VALUES ('other-list-${Date.now()}@example.com') RETURNING id`,
      );
      const deck = await pool.query<{ id: string }>(
        `INSERT INTO decks (user_id, name, new_cards_per_day, review_cards_per_day)
         VALUES ($1, 'Not yours', 20, 200) RETURNING id`,
        [other.rows[0].id],
      );
      const result = await client.callTool({ name: 'list_cards', arguments: { deckId: deck.rows[0].id } });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
    });

    it("should not let a Better Auth user sign in to the api's own routes", async () => {
      const { rows } = await pool.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [userId]);
      const response = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: rows[0].email, password: PASSWORD }),
      });
      expect(response.status).toBe(401);
    });

    it('should reject a token that is not a valid access token', async () => {
      await expect(connect('not-a-token')).rejects.toThrow();
    });
  });
});
