import { getDb } from '@/db/client';
import { handleEvalToken } from '@/services/evalToken';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = async (request: Request) => handleEvalToken(request, await getDb());
