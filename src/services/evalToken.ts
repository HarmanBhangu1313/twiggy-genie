import type { Db } from '@/db/client';
import { AppError } from '@/domain/errors';
import { toDiet } from '@/mcp/args';
import { createEvalUser } from './users';

const MAX_NEW_USERS_PER_MINUTE = 600;

/** POST /api/eval/token: creates a fresh user for automated tests. It can only ever create, never read or change, a user. */
export async function handleEvalToken(request: Request, db: Db): Promise<Response> {
  const bad = (code: string, message: string, status = 400) => Response.json({ error: { code, message } }, { status });
  let profile: Record<string, unknown>;
  try {
    const text = await request.text();
    const parsed: unknown = text.trim() ? JSON.parse(text) : {};
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error();
    profile = parsed as Record<string, unknown>;
  } catch { return bad('INVALID_JSON', 'Send a JSON object.'); }

  const diet = profile.diet == null ? 'nonveg' : typeof profile.diet === 'string' ? toDiet(profile.diet) : undefined;
  if (!diet) return bad('INVALID_DIET', 'diet must be veg, jain, eggetarian or nonveg.');
  const raw = profile.allergens ?? [];
  const allergens = typeof raw === 'string' ? raw.split(/[,;]/) : raw;
  if (!Array.isArray(allergens) || allergens.length > 50 || !allergens.every((a) => typeof a === 'string')) return bad('INVALID_ALLERGENS', 'allergens must be a list of words.');
  const budget = profile.budget == null ? null : Number(profile.budget);
  if (budget !== null && !(budget > 0 && budget <= 1_000_000)) return bad('INVALID_BUDGET', 'budget must be a positive number of rupees.');
  if (profile.city != null && typeof profile.city !== 'string') return bad('INVALID_CITY', 'city must be text.');

  const [recent] = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM users WHERE email IS NULL AND created_at > now() - interval '1 minute'");
  if (recent!.n >= MAX_NEW_USERS_PER_MINUTE) return bad('TOO_MANY_REQUESTS', 'Too many new test users. Wait a minute.', 429);
  try {
    const { token } = await createEvalUser(db, { diet, allergens, city: profile.city as string | undefined, budget: budget && Math.floor(budget) });
    return Response.json({ token });
  } catch (error) {
    if (error instanceof AppError) return bad(error.code, `${error.message} ${error.nextStep ?? ''}`.trim());
    throw error;
  }
}
