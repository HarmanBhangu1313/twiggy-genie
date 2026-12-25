import { createMcpHandler, isLegacyRequest, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import type { Db } from '@/db/client';
import { userIdForToken } from '@/services/users';
import { cleanArgs } from './args';
import { buildServer, IGNORED, REFUSED } from './tools';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, Mcp-Method, Mcp-Name, Last-Event-ID',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id, MCP-Protocol-Version',
};

const withCors = (response: Response) => {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS)) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
};
const rpcError = (status: number, code: number, message: string, headers: Record<string, string> = {}) =>
  withCors(Response.json({ jsonrpc: '2.0', id: null, error: { code, message } }, { status, headers }));

export const mcpPreflight = () => new Response(null, { status: 204, headers: CORS });
export const mcpMethodNotAllowed = () => rpcError(405, -32000, 'Send JSON-RPC requests with POST.', { Allow: 'POST, OPTIONS' });

function cleanMessage(message: unknown): unknown {
  const m = message as { method?: string; params?: { name?: string; arguments?: unknown } } | null;
  if (m?.method !== 'tools/call' || typeof m.params?.name !== 'string') return message;
  const { args, ignored, refused } = cleanArgs(m.params.name, m.params.arguments);
  return { ...m, params: { ...m.params, arguments: { ...args, ...(ignored.length ? { [IGNORED]: ignored } : {}), ...(refused.length ? { [REFUSED]: refused } : {}) } } };
}

/**
 * One stateless endpoint for both generations of the MCP protocol. The request is tidied first,
 * because the SDK alone turns away callers that do not send its exact Accept header.
 */
export async function handleMcp(request: Request, db: Db): Promise<Response> {
  const token = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const userId = token ? await userIdForToken(db, token) : null;
  if (!token || !userId)
    return rpcError(401, -32001, 'Send a valid token as "Authorization: Bearer <token>".', { 'WWW-Authenticate': token ? 'Bearer error="invalid_token"' : 'Bearer' });

  let body = await request.text();
  try {
    const parsed: unknown = JSON.parse(body);
    body = JSON.stringify(Array.isArray(parsed) ? parsed.map(cleanMessage) : cleanMessage(parsed));
  } catch { /* the SDK answers malformed JSON with a proper protocol error */ }

  const headers = new Headers(request.headers);
  headers.set('accept', 'application/json, text/event-stream');
  headers.set('content-type', 'application/json');
  headers.delete('content-length');
  const tidy = new Request(request.url, { method: 'POST', headers, body });

  if (await isLegacyRequest(tidy.clone())) {
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await buildServer(db, userId).connect(transport);
    return withCors(await transport.handleRequest(tidy));
  }
  return withCors(await createMcpHandler(() => buildServer(db, userId), { legacy: 'reject', responseMode: 'json' }).fetch(tidy));
}
