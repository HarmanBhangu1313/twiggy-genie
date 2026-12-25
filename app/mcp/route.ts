import { getDb } from '@/db/client';
import { handleMcp, mcpMethodNotAllowed, mcpPreflight } from '@/mcp/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const POST = async (request: Request) => handleMcp(request, await getDb());
export const OPTIONS = mcpPreflight;
export const GET = mcpMethodNotAllowed;
export const DELETE = mcpMethodNotAllowed;
