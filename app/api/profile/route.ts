import { getDb } from '@/db/client';
import { handleProfile } from '@/web/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = async (request: Request) => handleProfile(request, await getDb());
export const PUT = async (request: Request) => handleProfile(request, await getDb());
