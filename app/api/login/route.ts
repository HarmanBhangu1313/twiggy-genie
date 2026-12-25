import { getDb } from '@/db/client';
import { handleLogIn } from '@/web/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = async (request: Request) => handleLogIn(request, await getDb());
