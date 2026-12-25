import type { Db, Queryable } from '@/db/client';
import { AppError } from '@/domain/errors';
import { HIGH_VALUE, needsSecondConfirmation, overBudget } from '@/domain/rules';
import { STAGES, addMinutes, canCancel, orderStatus } from '@/domain/time';
import { applyLimits, cartView, loadCart, type Cart } from './cart';
import { asUser, hashSecret, newSecret, type User } from './users';

const VALID_MINUTES = 10;

/** Everything the user agreed to. If any of it changes, the confirmation id stops working. */
const snapshotHash = (cart: Cart, user: User) => hashSecret(JSON.stringify([
  cart.id, cart.lines.map((l) => [l.id, l.quantity, l.price]).sort(), cart.total,
  user.address, user.city, user.lat, user.lng, user.diet, [...user.allergens].sort(), user.budget,
  cart.excluded_allergens, cart.max_total, cart.max_eta_minutes,
]));

function assertOrderable(cart: Cart) {
  if (!cart.lines.length) throw new AppError('CART_EMPTY', 'The cart is empty.', 'Add a dish first.');
  if (cart.blocked.length)
    throw new AppError(cart.blocked[0]!.code, cart.blocked.map((b) => b.message).join(' '), 'Remove the blocked dish with update_cart_item (quantity 0), then preview again.', { blocked_reasons: cart.blocked });
  if (cart.max_total !== null && cart.total > cart.max_total)
    throw new AppError('LIMIT_EXCEEDED', `The total is ₹${cart.total}, over the user's limit of ₹${cart.max_total}.`,
      'Ask the user whether to go over. If they agree, call preview_order with the new max_total. Otherwise change the cart.', { total: cart.total, max_total: cart.max_total });
}

async function issueConfirmation(q: Queryable, cart: Cart, user: User, step: 1 | 2, now: Date) {
  await q.query('UPDATE confirmations SET superseded_at = $2 WHERE cart_id = $1 AND superseded_at IS NULL AND order_id IS NULL', [cart.id, now]);
  const id = newSecret('cnf');
  const expiresAt = addMinutes(now, VALID_MINUTES);
  await q.query('INSERT INTO confirmations (id_hash, user_id, cart_id, snapshot_hash, step, expires_at) VALUES ($1, $2, $3, $4, $5, $6)',
    [hashSecret(id), user.id, cart.id, snapshotHash(cart, user), step, expiresAt]);
  return { confirmation_id: id, expires_at: expiresAt.toISOString() };
}

const summary = (cart: Cart, user: User, now: Date) => ({
  ...cartView(cart, user, now), address: user.address, within_budget: !overBudget(cart.total, user.budget),
  requires_second_confirmation: needsSecondConfirmation(cart.total, user.budget),
});

export const previewOrder = (db: Db, userId: string, args: { max_total?: number }, now: Date) =>
  asUser(db, userId, async (q, user) => {
    if (args.max_total !== undefined) await applyLimits(q, await loadCart(q, user), { max_total: args.max_total });
    const cart = await loadCart(q, user);
    assertOrderable(cart);
    return {
      ...summary(cart, user, now), ...(await issueConfirmation(q, cart, user, 1, now)),
      next_step: 'Nothing is ordered yet. Show the user the items, total, address and every warning, then wait for a clear yes before calling place_order.',
    };
  });

interface ConfirmationRow { cart_id: string; snapshot_hash: string; step: number; expires_at: Date; superseded_at: Date | null; order_id: string | null }

export const placeOrder = (db: Db, userId: string, args: { confirmation_id: string }, now: Date) =>
  asUser(db, userId, async (q, user) => {
    const again = 'Call preview_order, show the user the result and wait for a yes.';
    const idHash = hashSecret(args.confirmation_id.trim());
    const [conf] = await q.query<ConfirmationRow>(
      'SELECT cart_id, snapshot_hash, step, expires_at, superseded_at, order_id FROM confirmations WHERE id_hash = $1 AND user_id = $2 FOR UPDATE', [idHash, user.id]);
    if (!conf) throw new AppError('CONFIRMATION_INVALID', 'This confirmation id is not valid.', again);
    if (conf.order_id) throw new AppError('CONFIRMATION_USED', 'This confirmation id was already used. No second order was placed.', 'Use track_order with the existing order_id.', { order_id: conf.order_id });
    if (conf.superseded_at) throw new AppError('CONFIRMATION_REPLACED', 'A newer confirmation id replaced this one.', `Use the newest id, or start again. ${again}`);
    if (new Date(conf.expires_at) <= now) throw new AppError('CONFIRMATION_EXPIRED', 'This confirmation id has expired.', again);
    const cart = await loadCart(q, user);
    if (cart.id !== conf.cart_id || snapshotHash(cart, user) !== conf.snapshot_hash)
      throw new AppError('CONFIRMATION_STALE', 'The cart, address or profile changed after the preview.', again);
    assertOrderable(cart);

    if (conf.step === 1 && needsSecondConfirmation(cart.total, user.budget)) {
      const reason = cart.total > HIGH_VALUE ? `₹${cart.total} is above ₹${HIGH_VALUE}` : `₹${cart.total} is over the usual budget of ₹${user.budget}`;
      return {
        order_placed: false, needs_second_confirmation: true, reason, ...summary(cart, user, now), ...(await issueConfirmation(q, cart, user, 2, now)),
        next_step: `NOT ordered yet: ${reason}. Tell the user this and ask again. Only after a second yes, call place_order with this new confirmation_id.`,
      };
    }

    const [order] = await q.query<OrderRow>(
      `INSERT INTO orders (user_id, cart_id, restaurant_id, restaurant_name, items, total, address, eta_minutes, placed_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9) RETURNING *`,
      [user.id, cart.id, cart.restaurant!.id, cart.restaurant!.name,
        JSON.stringify(cart.lines.map((l) => ({ dish_id: l.id, name: l.name, quantity: l.quantity, unit_price: l.price }))),
        cart.total, user.address, cart.eta, now]);
    await q.query('UPDATE confirmations SET order_id = $2 WHERE id_hash = $1', [idHash, order!.id]);
    await q.query("UPDATE carts SET status = 'ordered' WHERE id = $1", [cart.id]);
    return { order_placed: true, needs_second_confirmation: false, ...orderView(order!, now) };
  });

interface OrderRow {
  id: string; restaurant_id: string; restaurant_name: string; items: { dish_id: string; name: string; quantity: number; unit_price: number }[];
  total: number; address: string; eta_minutes: number; placed_at: Date; cancelled_at: Date | null;
}

function orderView(o: OrderRow, now: Date) {
  const placedAt = new Date(o.placed_at);
  const cancelledAt = o.cancelled_at && new Date(o.cancelled_at);
  const status = orderStatus(placedAt, cancelledAt, now);
  const until = cancelledAt ?? now;
  return {
    order_id: o.id, status, can_cancel: canCancel(status), restaurant: { id: o.restaurant_id, name: o.restaurant_name }, items: o.items,
    total: o.total, currency: 'INR', address: o.address, eta_minutes: o.eta_minutes, placed_at: placedAt.toISOString(),
    timeline: [
      ...STAGES.map((s) => ({ status: s.status as string, at: addMinutes(placedAt, s.afterMinutes) })).filter((s) => s.at <= until),
      ...(cancelledAt ? [{ status: 'CANCELLED', at: cancelledAt }] : []),
    ].map((s) => ({ status: s.status, at: s.at.toISOString() })),
  };
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

async function findOrder(q: Queryable, userId: string, orderId?: string) {
  const id = orderId?.trim();
  const [order] = id
    ? UUID.test(id) ? await q.query<OrderRow>('SELECT * FROM orders WHERE id = $1 AND user_id = $2', [id, userId]) : []
    : await q.query<OrderRow>('SELECT * FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 1', [userId]);
  if (!order) throw new AppError('ORDER_NOT_FOUND', id ? 'This user has no order with that id.' : 'This user has not ordered anything yet.');
  return order;
}

export const trackOrder = async (db: Db, userId: string, args: { order_id?: string }, now: Date) => orderView(await findOrder(db, userId, args.order_id), now);

export const cancelOrder = (db: Db, userId: string, args: { order_id: string }, now: Date) =>
  asUser(db, userId, async (q) => {
    const order = await findOrder(q, userId, args.order_id);
    if (order.cancelled_at) return orderView(order, now);
    const status = orderStatus(new Date(order.placed_at), null, now);
    if (!canCancel(status))
      throw new AppError('TOO_LATE_TO_CANCEL', `This order is ${status.toLowerCase().replaceAll('_', ' ')} and can no longer be cancelled.`, 'Orders can be cancelled until the kitchen starts preparing them.', { status });
    await q.query('UPDATE orders SET cancelled_at = $2 WHERE id = $1', [order.id, now]);
    return orderView({ ...order, cancelled_at: now }, now);
  });
