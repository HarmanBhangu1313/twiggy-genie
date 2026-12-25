import { getDb } from '@/db/client';
import { handleNewChat } from '@/web/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = async (request: Request) => handleNewChat(request, await getDb());
