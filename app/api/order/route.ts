import { getDb } from '@/db/client';
import { handleOrder } from '@/web/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = async (request: Request) => handleOrder(request, await getDb());
export const DELETE = async (request: Request) => handleOrder(request, await getDb());
