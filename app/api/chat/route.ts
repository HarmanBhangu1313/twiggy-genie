import { getDb } from '@/db/client';
import { handleChat } from '@/web/chat';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const POST = async (request: Request) => handleChat(request, await getDb());
