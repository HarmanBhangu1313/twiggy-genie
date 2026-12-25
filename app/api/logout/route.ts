import { getDb } from '@/db/client';
import { handleLogOut } from '@/web/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = async (request: Request) => handleLogOut(request, await getDb());
