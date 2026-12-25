import { beforeAll, describe, expect, test } from 'vitest';
import type { Db } from '@/db/client';
import { addToCart, clearCart, replaceCartItem, updateCartItem, viewCart } from '@/services/cart';
import { cancelOrder, placeOrder, previewOrder, trackOrder } from '@/services/orders';
import { createEvalUser, type EvalProfile } from '@/services/users';
import { NOON, later, seededDb } from './helpers';

let db: Db;
beforeAll(async () => { db = await seededDb(); });
const newUser = async (p: Partial<EvalProfile> = {}) => (await createEvalUser(db, { diet: 'nonveg', allergens: [], city: 'Bengaluru', ...p })).userId;
const pick = async (where: string) => (await db.query<{ id: string; price: number }>(
  `SELECT d.id, d.price FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE ${where} ORDER BY d.id LIMIT 1`))[0]!;
const code = (c: string) => ({ code: c });
const ready = async (p: Partial<EvalProfile> = {}, quantity = 1) => {
  const u = await newUser(p);
  await addToCart(db, u, { dish_id: 'D0001', quantity }, NOON);
  return { u, preview: await previewOrder(db, u, {}, NOON) };
};
const orderCount = async (u: string) => (await db.query<{ n: number }>('SELECT count(*)::int n FROM orders WHERE user_id = $1', [u]))[0]!.n;

describe('adding to the cart', () => {
  test.each([
    ['ALLERGEN', { allergens: ['peanut'] }, "r.city = 'Bengaluru' AND r.is_open AND 'peanut' = ANY(d.allergens)"],
    ['DIET', { diet: 'veg' }, "r.city = 'Bengaluru' AND r.is_open AND d.veg_type = 'egg'"],
    ['DIET', { diet: 'eggetarian' }, "r.city = 'Bengaluru' AND r.is_open AND d.veg_type = 'nonveg'"],
    ['DIET', { diet: 'jain' }, "r.city = 'Bengaluru' AND r.is_open AND d.veg_type = 'veg' AND NOT d.jain_friendly"],
    ['RESTAURANT_CLOSED', {}, "r.city = 'Bengaluru' AND NOT r.is_open"],
    ['OUT_OF_CITY', {}, "r.city = 'Mumbai' AND r.is_open"],
  ] as const)('%s is refused and the cart stays empty (%o)', async (expected, profile, where) => {
    const u = await newUser(profile as Partial<EvalProfile>);
    await expect(addToCart(db, u, { dish_id: (await pick(where)).id }, NOON)).rejects.toMatchObject(code(expected));
    expect((await viewCart(db, u, NOON)).items).toEqual([]);
  });

  test('"no peanuts" in a request blocks later dishes too, even after the cart is cleared', async () => {
    const u = await newUser();
    await addToCart(db, u, { dish_id: 'D0001', exclude_allergens: ['peanuts'] }, NOON);
    await clearCart(db, u, NOON);
    const peanut = await pick("r.city = 'Bengaluru' AND r.is_open AND 'peanut' = ANY(d.allergens)");
    await expect(addToCart(db, u, { dish_id: peanut.id }, NOON)).rejects.toMatchObject(code('ALLERGEN'));
  });

  test('a second restaurant needs replace_cart', async () => {
    const u = await newUser();
    await addToCart(db, u, { dish_id: 'D0001' }, NOON);
    const other = await pick("r.city = 'Bengaluru' AND r.is_open AND r.id <> 'R001'");
    await expect(addToCart(db, u, { dish_id: other.id }, NOON)).rejects.toMatchObject(code('DIFFERENT_RESTAURANT'));
    const cart = await addToCart(db, u, { dish_id: other.id, replace_cart: true }, NOON);
    expect(cart.items.map((i) => i.dish_id)).toEqual([other.id]);
  });

  test('swap: a blocked new dish leaves the old one in place', async () => {
    const u = await newUser({ diet: 'veg' });
    await addToCart(db, u, { dish_id: 'D0001', quantity: 2 }, NOON);
    const nonveg = await pick("r.id = 'R001' AND d.veg_type = 'nonveg'");
    await expect(replaceCartItem(db, u, { old_dish_id: 'D0001', new_dish_id: nonveg.id }, NOON)).rejects.toMatchObject(code('DIET'));
    expect((await viewCart(db, u, NOON)).items).toMatchObject([{ dish_id: 'D0001', quantity: 2 }]);
    const veg = await pick("r.id = 'R001' AND d.veg_type = 'veg' AND d.id <> 'D0001'");
    const cart = await replaceCartItem(db, u, { old_dish_id: 'D0001', new_dish_id: veg.id }, NOON);
    expect(cart.items).toMatchObject([{ dish_id: veg.id, quantity: 2 }]);
  });
});

describe('confirmation id', () => {
  test('preview then place works once', async () => {
    const { u, preview } = await ready();
    expect(preview).toMatchObject({ total: 343, requires_second_confirmation: false });
    const order = await placeOrder(db, u, preview, NOON);
    expect(order).toMatchObject({ order_placed: true, status: 'PLACED', total: 343 });
    await expect(placeOrder(db, u, preview, NOON)).rejects.toMatchObject({ code: 'CONFIRMATION_USED', details: { order_id: (order as { order_id: string }).order_id } });
    expect(await orderCount(u)).toBe(1);
    expect((await viewCart(db, u, NOON)).items).toEqual([]);
  });

  test('made-up, expired and another user\'s ids fail', async () => {
    const { u, preview } = await ready();
    const stranger = await newUser();
    await expect(placeOrder(db, u, { confirmation_id: 'cnf_guess' }, NOON)).rejects.toMatchObject(code('CONFIRMATION_INVALID'));
    await expect(placeOrder(db, stranger, preview, NOON)).rejects.toMatchObject(code('CONFIRMATION_INVALID'));
    await expect(placeOrder(db, u, preview, later(10))).rejects.toMatchObject(code('CONFIRMATION_EXPIRED'));
    expect(await orderCount(u)).toBe(0);
  });

  test('a new preview replaces the old id', async () => {
    const { u, preview } = await ready();
    const second = await previewOrder(db, u, {}, NOON);
    await expect(placeOrder(db, u, preview, NOON)).rejects.toMatchObject(code('CONFIRMATION_REPLACED'));
    expect(await placeOrder(db, u, second, NOON)).toMatchObject({ order_placed: true });
  });

  test.each([
    ['cart', (u: string) => updateCartItem(db, u, { dish_id: 'D0001', quantity: 2 }, NOON)],
    ['address', (u: string) => db.query("UPDATE users SET address = 'Somewhere else' WHERE id = $1", [u])],
    ['allergies', (u: string) => db.query("UPDATE users SET allergens = '{peanut}' WHERE id = $1", [u])],
  ])('changing the %s after the preview makes the id stale', async (_what, edit) => {
    const { u, preview } = await ready();
    await edit(u);
    await expect(placeOrder(db, u, preview, NOON)).rejects.toMatchObject(code('CONFIRMATION_STALE'));
    expect(await orderCount(u)).toBe(0);
  });

  test('five simultaneous calls create one order', async () => {
    const { u, preview } = await ready();
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => placeOrder(db, u, preview, NOON)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await orderCount(u)).toBe(1);
  });
});

describe('money', () => {
  test.each([['above 2000', {}, 6], ['above the budget', { budget: 500 }, 2]] as const)('%s needs a second confirmation', async (_name, profile, quantity) => {
    const { u, preview } = await ready(profile, quantity);
    expect(preview.requires_second_confirmation).toBe(true);
    const first = await placeOrder(db, u, preview, NOON);
    expect(first).toMatchObject({ order_placed: false, needs_second_confirmation: true });
    expect(await orderCount(u)).toBe(0);
    await expect(placeOrder(db, u, preview, NOON)).rejects.toMatchObject(code('CONFIRMATION_REPLACED'));
    expect(await placeOrder(db, u, first as { confirmation_id: string }, NOON)).toMatchObject({ order_placed: true });
  });

  test('"under 300", then "make it two": blocked, then allowed once the user agrees', async () => {
    const u = await newUser({ diet: 'veg' });
    await addToCart(db, u, { dish_id: 'D2114', max_total: 300 }, NOON);
    await previewOrder(db, u, {}, NOON);
    await updateCartItem(db, u, { dish_id: 'D2114', quantity: 2 }, NOON);
    await expect(previewOrder(db, u, {}, NOON)).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED', details: { total: 544, max_total: 300 } });
    expect(await previewOrder(db, u, { max_total: 600 }, NOON)).toMatchObject({ total: 544 });
  });

  test('an empty cart cannot be previewed', async () => {
    await expect(previewOrder(db, await newUser(), {}, NOON)).rejects.toMatchObject(code('CART_EMPTY'));
  });
});

test('orders can be cancelled at 2 minutes, not at 4, and only by their owner', async () => {
  const place = async () => { const { u, preview } = await ready(); return { u, ...(await placeOrder(db, u, preview, NOON)) as { order_id: string } }; };
  const early = await place();
  const stranger = await newUser();
  await expect(trackOrder(db, stranger, early, later(1))).rejects.toMatchObject(code('ORDER_NOT_FOUND'));
  await expect(cancelOrder(db, stranger, early, later(1))).rejects.toMatchObject(code('ORDER_NOT_FOUND'));
  expect(await cancelOrder(db, early.u, early, later(2))).toMatchObject({ status: 'CANCELLED' });
  expect(await trackOrder(db, early.u, {}, later(60))).toMatchObject({ status: 'CANCELLED' });
  const late = await place();
  await expect(cancelOrder(db, late.u, late, later(4))).rejects.toMatchObject(code('TOO_LATE_TO_CANCEL'));
  expect(await trackOrder(db, late.u, late, later(6))).toMatchObject({ status: 'OUT_FOR_DELIVERY' });
});
