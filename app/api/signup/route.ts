import { getDb } from '@/db/client';
import { handleSignUp } from '@/web/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = async (request: Request) => handleSignUp(request, await getDb());
