import type { Db } from '@/db/client';
import { AppError } from '@/domain/errors';
import { endSession, logIn, revokeTokens, SESSION_DAYS, signUp, updateProfile, userIdForSession } from '@/services/auth';
import { clearCart, removeLimits, updateCartItem, viewCart } from '@/services/cart';
import { cancelOrder, trackOrder } from '@/services/orders';
import { getUser, issueToken, userIdForToken } from '@/services/users';

const COOKIE = 'twiggy_session';

const cookie = (request: Request, value: string, maxAge: number) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;
const sessionToken = (request: Request) => new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(request.headers.get('cookie') ?? '')?.[1];
const clientIp = (request: Request) => request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';

async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(await request.text());
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* fall through */ }
  throw new AppError('INVALID_JSON', 'Send a JSON object.');
}

const STATUS: Record<string, number> = { NOT_SIGNED_IN: 401, WRONG_LOGIN: 401, TOO_MANY_ATTEMPTS: 429, DAILY_LIMIT: 429, GENIE_OFF: 503 };
export function errorResponse(error: unknown): Response {
  if (error instanceof AppError) return Response.json({ error: { code: error.code, message: error.message } }, { status: STATUS[error.code] ?? 400 });
  console.error('Request failed', error);
  return Response.json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side. Try again.' } }, { status: 500 });
}
export const guarded = async (fn: () => Promise<Response>) => { try { return await fn(); } catch (error) { return errorResponse(error); } };

/** The website uses its session cookie. Test scripts can use an MCP token instead. */
export async function requireUserId(request: Request, db: Db) {
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const session = sessionToken(request);
  const id = bearer ? await userIdForToken(db, bearer) : session ? await userIdForSession(db, session) : null;
  if (!id) throw new AppError('NOT_SIGNED_IN', 'Log in first.');
  return id;
}

const signedIn = (request: Request, token: string) => Response.json({ ok: true }, { headers: { 'Set-Cookie': cookie(request, token, SESSION_DAYS * 86_400) } });

export const handleSignUp = (request: Request, db: Db) => guarded(async () => signedIn(request, await signUp(db, await body(request), clientIp(request))));
export const handleLogIn = (request: Request, db: Db) => guarded(async () => signedIn(request, await logIn(db, await body(request), clientIp(request))));
export const handleLogOut = (request: Request, db: Db) => guarded(async () => {
  const token = sessionToken(request);
  if (token) await endSession(db, token);
  return Response.json({ ok: true }, { headers: { 'Set-Cookie': cookie(request, '', 0) } });
});

export const handleProfile = (request: Request, db: Db) => guarded(async () => {
  const userId = await requireUserId(request, db);
  if (request.method === 'PUT') await updateProfile(db, userId, await body(request));
  const { address, city, diet, allergens, budget } = await getUser(db, userId);
  return Response.json({ address, city, diet, allergens, budget });
});

export const handleTokens = (request: Request, db: Db) => guarded(async () => {
  const userId = await requireUserId(request, db);
  if (request.method === 'POST') return Response.json({ token: await issueToken(db, userId, new Date()) });
  await revokeTokens(db, userId);
  return Response.json({ ok: true });
});

const latestOrder = (db: Db, userId: string) => trackOrder(db, userId, {}, new Date()).catch((error) => {
  if (error instanceof AppError) return null;
  throw error;
});

/** Everything the chat page shows. */
export const handleState = (request: Request, db: Db) => guarded(async () => {
  const userId = await requireUserId(request, db);
  const [user, cart, order, messages] = await Promise.all([
    getUser(db, userId), viewCart(db, userId, new Date()), latestOrder(db, userId),
    db.query<{ id: string; role: string; text: string; data: object }>('SELECT * FROM (SELECT id, role, text, data FROM messages WHERE user_id = $1 AND NOT hidden ORDER BY id DESC LIMIT 60) m ORDER BY id', [userId]),
  ]);
  return Response.json({ profile: { city: user.city, address: user.address, diet: user.diet, allergens: user.allergens, budget: user.budget }, cart, order, messages });
});

/** Direct clicks in the cart panel. They go through the same services, and so the same rules, as the AI. */
export const handleCart = (request: Request, db: Db) => guarded(async () => {
  const userId = await requireUserId(request, db);
  const input = await body(request);
  if (input.action === 'remove_limits') return Response.json(await removeLimits(db, userId, new Date()));
  if (typeof input.dish_id !== 'string' || !Number.isInteger(input.quantity) || (input.quantity as number) < 0) throw new AppError('INVALID_INPUT', 'Send a dish_id and a quantity.');
  return Response.json(await updateCartItem(db, userId, { dish_id: input.dish_id, quantity: input.quantity as number }, new Date()));
});

export const handleOrder = (request: Request, db: Db) => guarded(async () => {
  const userId = await requireUserId(request, db);
  if (request.method === 'GET') return Response.json({ order: await latestOrder(db, userId) });
  const { order_id } = await body(request);
  if (typeof order_id !== 'string') throw new AppError('INVALID_INPUT', 'Send the order_id to cancel.');
  return Response.json({ order: await cancelOrder(db, userId, { order_id }, new Date()) });
});

export const handleNewChat = (request: Request, db: Db) => guarded(async () => {
  const userId = await requireUserId(request, db);
  await db.query('UPDATE messages SET hidden = true WHERE user_id = $1', [userId]);
  await db.query('DELETE FROM genie_state WHERE user_id = $1', [userId]);
  await clearCart(db, userId, new Date());
  return Response.json(await removeLimits(db, userId, new Date()));
});
