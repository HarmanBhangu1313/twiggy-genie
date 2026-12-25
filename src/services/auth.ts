import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { Db, Queryable } from '@/db/client';
import { normaliseAllergens } from '@/domain/allergens';
import { AppError } from '@/domain/errors';
import { DIETS } from '@/domain/rules';
import { addMinutes } from '@/domain/time';
import { cityCentre, hashSecret, newSecret } from './users';

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
export const SESSION_DAYS = 30;

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt, 32)).toString('hex')}`;
}

async function passwordMatches(password: string, stored: string) {
  const [salt, hash] = stored.split(':') as [string, string];
  return timingSafeEqual(await derive(password, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
}
const decoy = hashPassword('no such user');

export const profileSchema = z.object({
  city: z.string().trim().min(1, 'Choose a city.').max(40),
  address: z.string().trim().min(5, 'Enter your delivery address.').max(200, 'Keep the address under 200 characters.'),
  diet: z.enum(DIETS, 'Choose a diet.'),
  allergens: z.array(z.string().max(40)).max(20).default([]),
  budget: z.number('Enter the budget as a number.').int('Use whole rupees.').min(50, 'The budget must be at least ₹50.').max(1_000_000, 'That budget is too high.').nullable().default(null),
});
const credentials = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')),
  password: z.string().min(8, 'Use at least 8 characters for the password.').max(200),
});

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new AppError('INVALID_INPUT', result.error.issues[0]?.message ?? 'Check the form.');
  return result.data;
}

/** Slows down password guessing and mass sign-ups. */
async function limitAttempts(db: Queryable, key: string, max: number, minutes: number) {
  const hashed = hashSecret(key);
  await db.query("DELETE FROM auth_attempts WHERE created_at < now() - interval '1 day'");
  const [row] = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM auth_attempts WHERE key = $1 AND created_at > now() - make_interval(mins => $2)', [hashed, minutes]);
  if (row!.n >= max) throw new AppError('TOO_MANY_ATTEMPTS', 'Too many attempts. Wait a few minutes and try again.');
  await db.query('INSERT INTO auth_attempts (key) VALUES ($1)', [hashed]);
}

async function startSession(db: Queryable, userId: string, now: Date) {
  const token = newSecret('ses');
  await db.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [hashSecret(token), userId, addMinutes(now, SESSION_DAYS * 1440)]);
  return token;
}

export async function signUp(db: Db, input: unknown, ip: string, now = new Date()) {
  const { email, password } = parse(credentials, input);
  const profile = parse(profileSchema, input);
  await limitAttempts(db, `signup:${ip}`, 30, 60);
  const passwordHash = await hashPassword(password);
  return db.tx(async (q) => {
    const centre = await cityCentre(q, profile.city);
    const [user] = await q.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, address, city, lat, lng, diet, allergens, budget)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (email) DO NOTHING RETURNING id`,
      [email, passwordHash, profile.address, centre.city, centre.lat, centre.lng, profile.diet, normaliseAllergens(profile.allergens), profile.budget]);
    if (!user) throw new AppError('EMAIL_TAKEN', 'An account with this email already exists. Log in instead.');
    return startSession(q, user.id, now);
  });
}

export async function logIn(db: Db, input: unknown, ip: string, now = new Date()) {
  const { email, password } = parse(credentials.extend({ password: z.string().min(1, 'Enter your password.').max(200) }), input);
  await limitAttempts(db, `login:${email}`, 10, 15);
  await limitAttempts(db, `login-ip:${ip}`, 60, 15);
  const [user] = await db.query<{ id: string; password_hash: string }>('SELECT id, password_hash FROM users WHERE email = $1', [email]);
  // An unknown email takes as long as a wrong password, so timing does not reveal who has an account.
  const ok = await passwordMatches(password, user?.password_hash ?? (await decoy));
  if (!user || !ok) throw new AppError('WRONG_LOGIN', 'The email or password is not right.');
  return startSession(db, user.id, now);
}

export async function userIdForSession(db: Queryable, token: string, now = new Date()) {
  const [row] = await db.query<{ user_id: string }>('SELECT user_id FROM sessions WHERE token_hash = $1 AND expires_at > $2', [hashSecret(token), now]);
  return row?.user_id ?? null;
}
export const endSession = (db: Queryable, token: string) => db.query('DELETE FROM sessions WHERE token_hash = $1', [hashSecret(token)]);

/** The only place where a user's allergies or diet can change. No MCP tool and no chat message reaches it. */
export async function updateProfile(db: Db, userId: string, input: unknown) {
  const profile = parse(profileSchema, input);
  const centre = await cityCentre(db, profile.city);
  await db.query('UPDATE users SET address = $2, city = $3, lat = $4, lng = $5, diet = $6, allergens = $7, budget = $8 WHERE id = $1',
    [userId, profile.address, centre.city, centre.lat, centre.lng, profile.diet, normaliseAllergens(profile.allergens), profile.budget]);
}

export const revokeTokens = (db: Queryable, userId: string) => db.query('DELETE FROM mcp_tokens WHERE user_id = $1', [userId]);
