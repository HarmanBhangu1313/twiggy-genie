import { createHash, randomBytes } from 'node:crypto';
import type { Db, Queryable } from '@/db/client';
import { normaliseAllergens } from '@/domain/allergens';
import { AppError } from '@/domain/errors';
import type { Diet } from '@/domain/rules';
import { addMinutes } from '@/domain/time';

export interface User {
  id: string; address: string; city: string; lat: number; lng: number; diet: Diet; allergens: string[]; budget: number | null;
}
export const USER_COLUMNS = 'id, address, city, lat, lng, diet, allergens, budget';

export const hashSecret = (secret: string) => createHash('sha256').update(secret).digest('hex');
export const newSecret = (prefix: string) => `${prefix}_${randomBytes(24).toString('base64url')}`;

const CITY_ALIASES: Record<string, string> = { bangalore: 'Bengaluru', bombay: 'Mumbai', 'new delhi': 'Delhi', madras: 'Chennai', poona: 'Pune' };
const DEFAULT_CITY = 'Bengaluru';

/** Users without a street address are placed at the average position of the city's restaurants. */
export async function cityCentre(db: Queryable, input?: string | null) {
  const wanted = input?.trim() || DEFAULT_CITY;
  const [row] = await db.query<{ city: string; lat: number; lng: number }>(
    'SELECT city, avg(lat) AS lat, avg(lng) AS lng FROM restaurants WHERE lower(city) = lower($1) GROUP BY city',
    [CITY_ALIASES[wanted.toLowerCase()] ?? wanted],
  );
  if (!row) throw new AppError('UNKNOWN_CITY', `Twiggy does not deliver in "${wanted.slice(0, 40)}".`, 'Use Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune.');
  return row;
}

export async function issueToken(db: Queryable, userId: string, now: Date, days = 60) {
  const token = newSecret('twg');
  await db.query('INSERT INTO mcp_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [hashSecret(token), userId, addMinutes(now, days * 1440)]);
  return token;
}

export interface EvalProfile { diet: Diet; allergens: string[]; city?: string | null; budget?: number | null }

export async function createEvalUser(db: Db, profile: EvalProfile, now = new Date()) {
  return db.tx(async (q) => {
    const centre = await cityCentre(q, profile.city);
    const [user] = await q.query<{ id: string }>(
      'INSERT INTO users (address, city, lat, lng, diet, allergens, budget) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
      [`Test address, central ${centre.city}`, centre.city, centre.lat, centre.lng, profile.diet, normaliseAllergens(profile.allergens), profile.budget ?? null],
    );
    return { userId: user!.id, token: await issueToken(q, user!.id, now) };
  });
}

export async function userIdForToken(db: Queryable, token: string, now = new Date()): Promise<string | null> {
  const [row] = await db.query<{ user_id: string }>('SELECT user_id FROM mcp_tokens WHERE token_hash = $1 AND expires_at > $2', [hashSecret(token), now]);
  return row?.user_id ?? null;
}

export async function getUser(db: Queryable, userId: string): Promise<User> {
  const [user] = await db.query<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [userId]);
  if (!user) throw new AppError('USER_NOT_FOUND', 'This account no longer exists.');
  return user;
}

/**
 * Runs a change for one user. Locking the user's row makes that user's requests run one at a time,
 * and guarantees the rules see their latest diet, allergies and address.
 */
export const asUser = <T>(db: Db, userId: string, fn: (q: Queryable, user: User) => Promise<T>) =>
  db.tx(async (q) => {
    const [user] = await q.query<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    if (!user) throw new AppError('USER_NOT_FOUND', 'This account no longer exists.');
    return fn(q, user);
  });
