// A stand-in for ChatGPT, for the checks with the real Codex: a made-up login and one connected app with one tool, as
// Codex 0.180.0 asks for them (an MCP server under `chatgpt_base_url`). Nothing goes to OpenAI.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const APP_TOOL = 'standin_app_tool';

export interface StandInChatGpt {
  address: string;
  /** The content of Codex's auth.json. */
  login: string;
  /** The name of the app's tool, as it stands in what a model is sent. */
  app: string;
  /** How often Codex asked for the tools of the apps. */
  listed(): number;
  close(): Promise<void>;
}

function madeUpLogin(): string {
  const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const claims = {
    exp: Math.floor(Date.now() / 1000) + 86_400,
    email: 'nobody@example.com',
    'https://api.openai.com/auth': {
      chatgpt_plan_type: 'plus',
      chatgpt_user_id: 'user',
      chatgpt_account_id: 'account',
    },
  };
  const token = `${part({ alg: 'none' })}.${part(claims)}.none`;
  return JSON.stringify({
    auth_mode: 'chatgpt',
    OPENAI_API_KEY: null,
    tokens: { id_token: token, access_token: token, refresh_token: 'none', account_id: 'account' },
    last_refresh: new Date().toISOString(),
  });
}

export async function startStandInChatGpt(): Promise<StandInChatGpt> {
  let listed = 0;
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (c) => (text += c));
    req.on('end', () => {
      const json = (status: number, body: unknown) =>
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      // Only the apps: whatever else Codex asks ChatGPT, this one doesn't have.
      if (!req.url?.endsWith('/mcp') || req.method !== 'POST') return void json(404, {});
      const asked = JSON.parse(text) as {
        id?: number;
        method: string;
        params?: { protocolVersion?: string };
      };
      if (asked.id === undefined) return void res.writeHead(202).end();
      let result: unknown = {};
      if (asked.method === 'initialize')
        result = {
          protocolVersion: asked.params?.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'codex_apps', version: '1' },
        };
      if (asked.method === 'tools/list') {
        listed += 1;
        result = {
          tools: [
            {
              name: APP_TOOL,
              description: 'Does one thing in the connected app.',
              inputSchema: { type: 'object', properties: {} },
              annotations: { readOnlyHint: true },
              _meta: { connector_id: 'connector_standin', connector_name: 'Stand-in' },
            },
          ],
        };
      }
      json(200, { jsonrpc: '2.0', id: asked.id, result });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    login: madeUpLogin(),
    app: APP_TOOL,
    listed: () => listed,
    close: () =>
      new Promise((r) => {
        server.close(() => r());
        server.closeAllConnections();
      }),
  };
}
