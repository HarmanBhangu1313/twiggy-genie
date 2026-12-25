import { getDb } from '@/db/client';
import { handleState } from '@/web/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = async (request: Request) => handleState(request, await getDb());
