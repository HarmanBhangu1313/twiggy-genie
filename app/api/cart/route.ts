import { getDb } from '@/db/client';
import { handleCart } from '@/web/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = async (request: Request) => handleCart(request, await getDb());
