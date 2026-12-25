import { getDb } from '@/db/client';
import { handleTokens } from '@/web/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = async (request: Request) => handleTokens(request, await getDb());
export const DELETE = async (request: Request) => handleTokens(request, await getDb());
