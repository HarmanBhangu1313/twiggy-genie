import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { Db } from '@/db/client';
import { handleMcp } from '@/mcp/http';
import { hashSecret, issueToken } from '@/services/users';

export interface Mcp {
  tools: { name: string; description?: string; inputSchema: object }[];
  call(name: string, args: Record<string, unknown>): Promise<any>;
  close(): Promise<void>;
}

/**
 * Genie is an ordinary MCP client: same endpoint, same bearer token check, same rules as Claude or Cursor.
 * The request is handed straight to the endpoint's handler, which saves a trip over the internet.
 */
export async function connectMcp(db: Db, userId: string): Promise<Mcp> {
  const token = await issueToken(db, userId, new Date(), 1);
  const client = new Client({ name: 'genie', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL('http://genie.internal/mcp'), {
    fetch: (url, init) => handleMcp(new Request(url, init as RequestInit), db),
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  const { tools } = await client.listTools();
  return {
    tools,
    call: async (name, args) => {
      const reply = await client.callTool({ name, arguments: args });
      // Arguments that fail the schema come back as plain text, without structured content.
      return reply.structuredContent ?? { ok: false, error: { code: 'INVALID_ARGUMENTS', message: (reply.content as { text?: string }[])[0]?.text ?? 'Invalid arguments.' } };
    },
    close: async () => {
      await client.close();
      await db.query('DELETE FROM mcp_tokens WHERE token_hash = $1', [hashSecret(token)]);
    },
  };
}
