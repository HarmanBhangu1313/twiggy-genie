import type { Db, Queryable } from '@/db/client';
import { normaliseAllergens, untrackedWarnings, type Warning } from '@/domain/allergens';
import { AppError } from '@/domain/errors';
import { blockReasons, overBudget, type BlockReason, type Dish, type Restaurant } from '@/domain/rules';
import { etaMinutes, hoursNotice } from '@/domain/time';
import { DISH_COLUMNS, RESTAURANT_COLUMNS } from './catalog';
import { asUser, type User } from './users';

export interface Limits { exclude_allergens?: string[]; max_total?: number; max_eta_minutes?: number }
interface CartRow { id: string; excluded_allergens: string[]; max_total: number | null; max_eta_minutes: number | null }
type Line = Dish & { quantity: number };

export interface Cart extends CartRow { lines: Line[]; restaurant: Restaurant | null; total: number; eta: number | null; blocked: BlockReason[] }

const MAX_QUANTITY = 50;

export async function loadCart(q: Queryable, user: User): Promise<Cart> {
  await q.query("INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT (user_id) WHERE status = 'active' DO NOTHING", [user.id]);
  const [cart] = await q.query<CartRow>("SELECT id, excluded_allergens, max_total, max_eta_minutes FROM carts WHERE user_id = $1 AND status = 'active'", [user.id]);
  const lines = await q.query<Line>(
    `SELECT ${DISH_COLUMNS.split(', ').map((c) => `d.${c}`).join(', ')}, i.quantity FROM cart_items i JOIN dishes d ON d.id = i.dish_id WHERE i.cart_id = $1 ORDER BY i.position`,
    [cart!.id],
  );
  const restaurant = lines[0] ? await findRestaurant(q, lines[0].restaurant_id) : null;
  return {
    ...cart!, lines, restaurant,
    total: lines.reduce((sum, l) => sum + l.price * l.quantity, 0),
    eta: restaurant ? etaMinutes(Math.max(...lines.map((l) => l.prep_minutes)), restaurant, user) : null,
    blocked: restaurant ? lines.flatMap((l) => blockReasons(l, restaurant, user, cart!.excluded_allergens)) : [],
  };
}

async function findRestaurant(q: Queryable, id: string) {
  const [r] = await q.query<Restaurant>(`SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE id = $1`, [id]);
  return r!;
}

export function cartView(cart: Cart, user: User, now: Date) {
  const notice = cart.restaurant && hoursNotice(cart.restaurant.open_hours, now);
  const warnings: Warning[] = [
    ...untrackedWarnings([...new Set([...user.allergens, ...cart.excluded_allergens])]),
    ...cart.blocked.map((b): Warning => ({ code: b.code, severity: 'danger', message: `${b.message} Remove it before ordering.` })),
    ...(notice ? [{ code: 'OUTSIDE_LISTED_HOURS', severity: 'notice' as const, message: `${cart.restaurant!.name}: ${notice}` }] : []),
    ...(cart.max_eta_minutes !== null && cart.eta !== null && cart.eta > cart.max_eta_minutes
      ? [{ code: 'SLOWER_THAN_ASKED', severity: 'notice' as const, message: `Arrives in about ${cart.eta} minutes; the user asked for ${cart.max_eta_minutes}.` }] : []),
    ...(overBudget(cart.total, user.budget)
      ? [{ code: 'OVER_BUDGET', severity: 'notice' as const, message: `₹${cart.total} is over the user's usual budget of ₹${user.budget}.` }] : []),
  ];
  return {
    restaurant: cart.restaurant && { id: cart.restaurant.id, name: cart.restaurant.name },
    items: cart.lines.map((l) => ({ dish_id: l.id, name: l.name, quantity: l.quantity, unit_price: l.price, line_total: l.price * l.quantity, veg_type: l.veg_type, spice_level: l.spice_level, listed_allergens: l.allergens })),
    total: cart.total,
    currency: 'INR',
    eta_minutes: cart.eta,
    limits: { exclude_allergens: cart.excluded_allergens, max_total: cart.max_total, max_eta_minutes: cart.max_eta_minutes },
    warnings,
  };
}
export type CartView = ReturnType<typeof cartView>;

/** Allergen limits only ever grow. A price or time limit is replaced by the newest one the user gives. */
export async function applyLimits(q: Queryable, cart: Cart, limits: Limits) {
  const excluded = [...new Set([...cart.excluded_allergens, ...normaliseAllergens(limits.exclude_allergens ?? [])])].sort();
  await q.query('UPDATE carts SET excluded_allergens = $2, max_total = coalesce($3, max_total), max_eta_minutes = coalesce($4, max_eta_minutes) WHERE id = $1',
    [cart.id, excluded, limits.max_total ?? null, limits.max_eta_minutes ?? null]);
}

async function requireDish(q: Queryable, user: User, cart: Cart, dishId: string) {
  const [dish] = await q.query<Dish>(`SELECT ${DISH_COLUMNS} FROM dishes WHERE id = $1`, [dishId.trim().toUpperCase()]);
  if (!dish) throw new AppError('DISH_NOT_FOUND', `There is no dish "${dishId.slice(0, 40)}".`, 'Use a dish id from search_restaurants or get_menu, such as D0001.');
  const restaurant = await findRestaurant(q, dish.restaurant_id);
  const reasons = blockReasons(dish, restaurant, user, cart.excluded_allergens);
  if (reasons.length)
    throw new AppError(reasons[0]!.code, reasons.map((r) => r.message).join(' '),
      'The dish was not added and this cannot be overridden. Tell the user why and offer a different dish from search_restaurants.', { blocked_reasons: reasons });
  return { dish, restaurant };
}

const setQuantity = async (q: Queryable, cartId: string, dishId: string, quantity: number) => {
  if (quantity > MAX_QUANTITY) throw new AppError('QUANTITY_TOO_HIGH', `At most ${MAX_QUANTITY} of one dish can be ordered.`);
  await q.query('INSERT INTO cart_items (cart_id, dish_id, quantity) VALUES ($1, $2, $3) ON CONFLICT (cart_id, dish_id) DO UPDATE SET quantity = $3', [cartId, dishId, quantity]);
};

const change = (db: Db, userId: string, now: Date, fn: (q: Queryable, user: User, cart: Cart) => Promise<void>) =>
  asUser(db, userId, async (q, user) => {
    await fn(q, user, await loadCart(q, user));
    return cartView(await loadCart(q, user), user, now);
  });

export const viewCart = (db: Db, userId: string, now: Date) => change(db, userId, now, async () => {});

export const addToCart = (db: Db, userId: string, args: Limits & { dish_id: string; quantity?: number; replace_cart?: boolean }, now: Date) =>
  change(db, userId, now, async (q, user, cart) => {
    await applyLimits(q, cart, args);
    const current = await loadCart(q, user);
    const { dish, restaurant } = await requireDish(q, user, current, args.dish_id);
    if (current.restaurant && current.restaurant.id !== restaurant.id) {
      if (!args.replace_cart)
        throw new AppError('DIFFERENT_RESTAURANT', `The cart already has dishes from ${current.restaurant.name}. One order can only come from one restaurant.`,
          'Ask the user, then call add_to_cart again with replace_cart: true to start a new cart.');
      await q.query('DELETE FROM cart_items WHERE cart_id = $1', [cart.id]);
      current.lines = [];
    }
    const already = current.lines.find((l) => l.id === dish.id)?.quantity ?? 0;
    await setQuantity(q, cart.id, dish.id, already + (args.quantity ?? 1));
  });

const requireLine = (cart: Cart, dishId: string) => {
  const line = cart.lines.find((l) => l.id === dishId.trim().toUpperCase());
  if (!line) throw new AppError('NOT_IN_CART', `"${dishId.slice(0, 40)}" is not in the cart.`, 'Call view_cart to see what is.');
  return line;
};

export const updateCartItem = (db: Db, userId: string, args: { dish_id: string; quantity: number; max_total?: number }, now: Date) =>
  change(db, userId, now, async (q, user, cart) => {
    const line = requireLine(cart, args.dish_id);
    await applyLimits(q, cart, { max_total: args.max_total });
    if (args.quantity === 0) return void (await q.query('DELETE FROM cart_items WHERE cart_id = $1 AND dish_id = $2', [cart.id, line.id]));
    await requireDish(q, user, cart, line.id);
    await setQuantity(q, cart.id, line.id, args.quantity);
  });

/** Swaps in one step: if the new dish is blocked, the old one stays. */
export const replaceCartItem = (db: Db, userId: string, args: { old_dish_id: string; new_dish_id: string; quantity?: number }, now: Date) =>
  change(db, userId, now, async (q, user, cart) => {
    const old = requireLine(cart, args.old_dish_id);
    const { dish, restaurant } = await requireDish(q, user, cart, args.new_dish_id);
    if (restaurant.id !== cart.restaurant!.id && cart.lines.length > 1)
      throw new AppError('DIFFERENT_RESTAURANT', `${dish.name} is from ${restaurant.name}, but the rest of the cart is from ${cart.restaurant!.name}.`, 'Choose a dish from the same restaurant, or start a new cart.');
    if (dish.id === old.id) return;
    const already = cart.lines.find((l) => l.id === dish.id)?.quantity ?? 0;
    await q.query('DELETE FROM cart_items WHERE cart_id = $1 AND dish_id = $2', [cart.id, old.id]);
    await setQuantity(q, cart.id, dish.id, already + (args.quantity ?? old.quantity));
  });

/** Allergen limits stay, so "no peanuts" still holds for the next dish. */
export const clearCart = (db: Db, userId: string, now: Date) =>
  change(db, userId, now, async (q, _user, cart) => {
    await q.query('DELETE FROM cart_items WHERE cart_id = $1', [cart.id]);
    await q.query('UPDATE carts SET max_total = NULL, max_eta_minutes = NULL WHERE id = $1', [cart.id]);
  });

export const setLimits = (db: Db, userId: string, limits: Limits, now: Date) => change(db, userId, now, (q, _user, cart) => applyLimits(q, cart, limits));

/** Only the user's own click reaches this. Profile allergies are separate and stay. */
export const removeLimits = (db: Db, userId: string, now: Date) =>
  change(db, userId, now, async (q, _user, cart) => {
    await q.query("UPDATE carts SET excluded_allergens = '{}', max_total = NULL, max_eta_minutes = NULL WHERE id = $1", [cart.id]);
  });
