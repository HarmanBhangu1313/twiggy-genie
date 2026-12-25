import { beforeAll, expect, test } from 'vitest';
import type { Db } from '@/db/client';
import { addToCart } from '@/services/cart';
import { handleCart, handleLogIn, handleLogOut, handleProfile, handleSignUp, handleState, handleTokens } from '@/web/api';
import { NOON, seededDb } from './helpers';

let db: Db;
beforeAll(async () => { db = await seededDb(); });

type Handler = (request: Request, db: Db) => Promise<Response>;
const send = async (handler: Handler, body?: object, cookie = '', method = 'POST') => {
  const response = await handler(new Request('https://t/api', { method, headers: { cookie, 'x-forwarded-for': '1.1.1.1' }, body: body && JSON.stringify(body) }), db);
  return { status: response.status, body: (await response.json()) as any, cookie: response.headers.get('set-cookie') ?? '' };
};
const person = (email: string, extra = {}) => ({ email, password: 'correct horse', city: 'Pune', address: '12 Test Lane', diet: 'veg', allergens: ['peanuts', 'fish'], budget: 500, ...extra });

test('sign up, see the profile, log out, log in', async () => {
  const joined = await send(handleSignUp, person('A@Example.com'));
  expect(joined.status).toBe(200);
  expect(joined.cookie).toMatch(/HttpOnly; SameSite=Lax; .*Secure/);
  const profile = await send(handleProfile, undefined, joined.cookie, 'GET');
  expect(profile.body).toEqual({ address: '12 Test Lane', city: 'Pune', diet: 'veg', allergens: ['fish', 'peanut'], budget: 500 });
  await send(handleLogOut, {}, joined.cookie);
  expect((await send(handleProfile, undefined, joined.cookie, 'GET')).status).toBe(401);
  expect((await send(handleLogIn, { email: 'a@example.com', password: 'correct horse' })).status).toBe(200);
  expect((await send(handleSignUp, person('a@example.com'))).body.error.code).toBe('EMAIL_TAKEN');
});

test('no password or token is stored in plain text', async () => {
  await send(handleSignUp, person('plain@example.com'));
  const rows = JSON.stringify([await db.query('SELECT * FROM users'), await db.query('SELECT * FROM sessions')]);
  expect(rows).not.toMatch(/correct horse|ses_/);
});

test.each([
  [{ email: 'nope' }, 'valid email'], [{ password: 'short' }, '8 characters'], [{ diet: 'keto' }, 'diet'], [{ address: '' }, 'address'], [{ budget: 5 }, '₹50'], [{ city: 'Paris' }, 'Paris'],
])('a bad sign-up explains itself: %o', async (extra, message) => {
  const reply = await send(handleSignUp, person('bad@example.com', extra));
  expect(reply.status).toBe(400);
  expect(reply.body.error.message).toContain(message);
});

test('password guessing is slowed down', async () => {
  await send(handleSignUp, person('guess@example.com'));
  const tries = [];
  for (let i = 0; i < 11; i++) tries.push((await send(handleLogIn, { email: 'guess@example.com', password: `wrong ${i}` })).status);
  expect(tries).toEqual([...Array(10).fill(401), 429]);
});

test('users only see their own cart, and signed-out visitors see nothing', async () => {
  const one = await send(handleSignUp, person('one@example.com', { city: 'Bengaluru' }));
  const two = await send(handleSignUp, person('two@example.com', { city: 'Bengaluru' }));
  const [user] = await db.query<{ id: string }>("SELECT id FROM users WHERE email = 'one@example.com'");
  await addToCart(db, user!.id, { dish_id: 'D0001' }, NOON);
  expect((await send(handleState, undefined, one.cookie, 'GET')).body.cart.total).toBe(343);
  expect((await send(handleState, undefined, two.cookie, 'GET')).body.cart.total).toBe(0);
  expect((await send(handleState, undefined, '', 'GET')).status).toBe(401);
  expect((await send(handleCart, { dish_id: 'D0001', quantity: 3 }, one.cookie)).body.total).toBe(1029);
});

test('a token made on the profile page can be revoked', async () => {
  const { cookie } = await send(handleSignUp, person('token@example.com'));
  const { token } = (await send(handleTokens, {}, cookie)).body;
  const use = () => handleState(new Request('https://t', { headers: { authorization: `Bearer ${token}` } }), db);
  expect((await use()).status).toBe(200);
  await send(handleTokens, undefined, cookie, 'DELETE');
  expect((await use()).status).toBe(401);
});
