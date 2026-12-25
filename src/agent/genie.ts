import { jsonSchema, streamText, tool, type ToolSet } from 'ai';
import type { Db } from '@/db/client';
import { label } from '@/domain/allergens';
import { AppError } from '@/domain/errors';
import { setLimits, viewCart } from '@/services/cart';
import { getUser, hashSecret, type User } from '@/services/users';
import { describeStep, WORKING } from './labels';
import { connectMcp, type Mcp } from './mcp';
import { chain, type GenieModel } from './model';
import { instructions } from './prompt';
import { extractLimits, isClearYes, mentionsNumber, languageOf } from './text';
import type { Alert, Cart, GenieEvent, MessageData, Preview, Stats } from './types';

const MAX_STEPS = 8;
const TURN_MS = 50_000;
// place_order is not here on purpose: the model has no way to order. See confirm() below.
const MODEL_TOOLS = ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'update_cart_item', 'replace_cart_item', 'clear_cart', 'preview_order', 'track_order', 'cancel_order'];

export interface TurnInput { message?: string; confirm?: string }
type Emit = (event: GenieEvent) => void;
interface State { confirmation_id: string | null; fresh: boolean; over_limit_total: number | null }

const cardKey = (confirmationId: string) => hashSecret(confirmationId).slice(0, 16);

/** One message from the user, or one press of Confirm. */
export async function runTurn(db: Db, userId: string, input: TurnInput, models: GenieModel[], send: Emit): Promise<void> {
  const started = Date.now();
  const user = await getUser(db, userId);
  const text = input.message?.trim() ?? '';
  const [row] = await db.query<State>('SELECT confirmation_id, fresh, over_limit_total FROM genie_state WHERE user_id = $1', [userId]);
  const state: State = row ?? { confirmation_id: null, fresh: false, over_limit_total: null };
  await db.query("INSERT INTO messages (user_id, role, text) VALUES ($1, 'user', $2)", [userId, input.confirm ? 'Confirm order' : text]);
  // Any new message means a typed "yes" no longer answers the old question. The card's own button still works.
  await db.query('UPDATE genie_state SET fresh = false, over_limit_total = NULL WHERE user_id = $1', [userId]);

  const data: MessageData = {};
  const stats: Stats = { model: null, tool_calls: 0, input_tokens: 0, output_tokens: 0, ms: 0 };
  let reply = '';
  const emit: Emit = (event) => {
    if (event.type === 'text') reply += event.delta;
    if (event.type === 'text_reset') reply = '';
    if (event.type === 'step') { (data.steps ??= []).push(event.step); stats.tool_calls++; }
    if (event.type === 'alert') {
      if (data.alerts?.some((a) => a.message === event.alert.message)) return;
      (data.alerts ??= []).push(event.alert);
    }
    if (event.type === 'preview') data.preview = event.preview;
    if (event.type === 'order') data.order = event.order;
    send(event);
  };

  const mcp = await connectMcp(db, userId);
  try {
    const yes = isClearYes(text);
    if (input.confirm || (yes && state.fresh && state.confirmation_id)) await confirm(db, user, state, input.confirm, mcp, emit);
    else {
      const goOver = yes && state.over_limit_total !== null;
      await setLimits(db, userId, goOver ? { max_total: state.over_limit_total! } : extractLimits(text), new Date());
      await think(db, user, text, goOver, models, mcp, emit, data, stats);
    }
  } finally {
    await mcp.close().catch((error) => console.error('Could not close the MCP client', error));
  }

  emit({ type: 'cart', cart: await viewCart(db, userId, new Date()) });
  stats.ms = Date.now() - started;
  data.stats = stats;
  await db.query("INSERT INTO messages (user_id, role, text, data) VALUES ($1, 'assistant', $2, $3::jsonb)", [userId, reply.trim(), JSON.stringify(data)]);
  emit({ type: 'done', stats });
}

const saveState = (db: Db, userId: string, confirmationId: string | null, overLimit: number | null = null) =>
  db.query(`INSERT INTO genie_state (user_id, confirmation_id, fresh, over_limit_total) VALUES ($1, $2, $3, $4)
    ON CONFLICT (user_id) DO UPDATE SET confirmation_id = $2, fresh = $3, over_limit_total = $4`, [userId, confirmationId, confirmationId !== null, overLimit]);

const toPreview = (result: any, second: boolean): Preview => ({
  key: cardKey(result.confirmation_id), items: result.items, restaurant: result.restaurant.name, total: result.total, address: result.address,
  eta_minutes: result.eta_minutes, warnings: result.warnings, expires_at: result.expires_at, second, ...(result.reason ? { reason: result.reason } : {}),
});

const untracked = (warnings: { code: string; message: string }[] = []): Alert[] =>
  warnings.filter((w) => w.code === 'ALLERGEN_NOT_TRACKED').map((w) => ({ kind: 'untracked', allergens: [], message: w.message }));

/** Reached only by a clear yes to the preview in Genie's last message, or by that card's button. No model is involved. */
async function confirm(db: Db, user: User, state: State, key: string | undefined, mcp: Mcp, emit: Emit) {
  const say = (delta: string) => emit({ type: 'text', delta });
  if (!state.confirmation_id || (key && key !== cardKey(state.confirmation_id))) return say('That preview is out of date, so nothing was ordered. Ask me to preview your cart again.');
  emit({ type: 'working', label: WORKING.place_order! });
  const result = await mcp.call('place_order', { confirmation_id: state.confirmation_id });
  emit({ type: 'step', step: describeStep('place_order', {}, result) });
  if (result.ok && result.order_placed) {
    await saveState(db, user.id, null);
    emit({ type: 'order', order: result });
    return say(`Your order is placed: ₹${result.total} from ${result.restaurant.name}, arriving in about ${result.eta_minutes} minutes.`);
  }
  if (result.ok) {
    await saveState(db, user.id, result.confirmation_id);
    emit({ type: 'preview', preview: toPreview(result, true) });
    return say(`Nothing is ordered yet. ${result.reason}, so I need you to confirm once more. Shall I place it?`);
  }
  await saveState(db, user.id, null);
  if (result.error.code === 'CONFIRMATION_USED') return say('That order was already placed, so I did not order it twice.');
  say(`Nothing was ordered. ${result.error.message} Ask me to preview your cart again.`);
}

/** The model works out what to put in the cart. It can prepare an order, never place one. */
async function think(db: Db, user: User, text: string, previewOnly: boolean, models: GenieModel[], mcp: Mcp, emit: Emit, data: MessageData, stats: Stats) {
  const now = new Date();
  let cart: Cart = await viewCart(db, user.id, now);
  const history = (await db.query<{ role: 'user' | 'assistant'; text: string; data: MessageData }>(
    'SELECT role, text, data FROM messages WHERE user_id = $1 AND NOT hidden ORDER BY id DESC LIMIT 16', [user.id])).reverse().filter((m) => m.text);
  const seen = new Map(history.flatMap((m) => m.data.seen ?? []).slice(-24).map((line) => [line, line]));
  const recent = await db.query<{ restaurant_name: string; items: { name: string; quantity: number; dish_id: string }[] }>(
    'SELECT restaurant_name, items FROM orders WHERE user_id = $1 AND cancelled_at IS NULL ORDER BY placed_at DESC LIMIT 5', [user.id]);
  const usual = recent.map((o) => `${o.items.map((i) => `${i.quantity} x ${i.name} (${i.dish_id})`).join(', ')} from ${o.restaurant_name}`);

  let asked = false; // once code has put a question to the user, the turn ends
  let ran = 0;
  let misses = 0; // searches that found nothing
  const run = async (name: string, input: Record<string, unknown>) => {
    if (asked) return { ok: false, error: { code: 'WAITING_FOR_USER', message: 'The user has been asked. Wait for their answer.' } };
    const { note, ...args } = input;
    // The model may tighten the user's price limit or repeat a number the user typed. It cannot raise the limit by itself.
    if (typeof args.max_total === 'number' && cart.limits.max_total !== null && args.max_total > cart.limits.max_total && !mentionsNumber(text, args.max_total)) delete args.max_total;
    ran++;
    emit({ type: 'working', label: WORKING[name]! });
    const result = await mcp.call(name, args);
    emit({ type: 'step', step: describeStep(name, args, result) });
    for (const alert of untracked(result.warnings)) emit({ type: 'alert', alert });

    if (!result.ok && result.error.code === 'ALLERGEN') {
      const allergens: string[] = result.error.blocked_reasons.flatMap((r: { allergens?: string[] }) => r.allergens ?? []);
      emit({ type: 'alert', alert: { kind: 'allergen', allergens, message: `${result.error.message} It was not added.` } });
    }
    if (!result.ok && result.error.code === 'LIMIT_EXCEEDED') {
      asked = true;
      await saveState(db, user.id, null, result.error.total);
      emit({ type: 'text_reset' });
      emit({ type: 'text', delta: `That comes to ₹${result.error.total}, over your limit of ₹${result.error.max_total}. Shall I go over it, or would you like to change something?` });
    }
    if (name === 'search_restaurants' && result.ok) {
      for (const d of result.restaurants.flatMap((r: any) => r.dishes.slice(0, 3).map((d: any) => `${d.name} (${d.id}), ₹${d.price}, spice ${d.spice_level}/5, ${r.name}`)).slice(0, 12)) seen.set(d, d);
      data.seen = [...seen.values()].slice(-12);
      if (!result.exact_match) misses++;
      const hidden = Object.keys(result.hidden_matches.allergens);
      if (!result.exact_match && hidden.length)
        emit({ type: 'alert', alert: { kind: 'allergen', allergens: hidden, message: `Dishes matching ${args.query ? `“${args.query}”` : 'your request'} list ${hidden.map(label).join(' or ')}, which you avoid. None was added.` } });
    }
    if (result.ok && Array.isArray(result.items) && result.limits) { cart = result; emit({ type: 'cart', cart }); }
    if (result.ok && (name === 'track_order' || name === 'cancel_order')) emit({ type: 'order', order: result });
    if (result.ok && name === 'preview_order') {
      asked = true;
      await saveState(db, user.id, result.confirmation_id);
      const preview = toPreview(result, false);
      emit({ type: 'text_reset' });
      emit({ type: 'preview', preview });
      // The question is written by code, so "yes" always answers this exact preview.
      const reason = (typeof note === 'string' ? note : '').split(/(?<=[.!?।])\s+/).filter((s) => !s.includes('?')).join(' ').trim().slice(0, 300);
      const slow = result.warnings.filter((w: { severity: string }) => w.severity === 'notice').map((w: { message: string }) => w.message).join(' ');
      emit({ type: 'text', delta: [reason, slow, `That is ₹${result.total}. Shall I place this order?`].filter(Boolean).join(' ') });
      return { ok: true };
    }
    return result;
  };
  // Tools run one after another, in the order the model asked, even when it asks for several at once.
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = (name: string, input: Record<string, unknown>) => {
    const next = queue.then(() => run(name, input));
    queue = next.catch(() => {});
    return next;
  };

  const tools: ToolSet = Object.fromEntries(mcp.tools.filter((t) => MODEL_TOOLS.includes(t.name)).map((t) => {
    const schema = structuredClone(t.inputSchema) as { properties?: Record<string, object> };
    if (t.name === 'preview_order') schema.properties = { ...schema.properties, note: { type: 'string', description: 'One sentence for the user: why this dish, or what you assumed. In their language. Not a question.' } };
    return [t.name, tool({ description: t.description, inputSchema: jsonSchema<Record<string, unknown>>(schema), execute: (input) => inOrder(t.name, input) })];
  }));

  if (previewOnly) return void (await run('preview_order', {}));
  if (!models.length) throw new AppError('GENIE_OFF', 'Genie is not switched on yet. The rest of Twiggy still works.');
  const deadline = Date.now() + TURN_MS;
  for (const [index, { name }] of models.entries()) {
    stats.model = name;
    let wrote = false;
    try {
      const result = streamText({
        model: chain(models.slice(index), (used) => { stats.model = used; }), tools, instructions: instructions({ user, cart, usual, seen: [...seen.values()], now, language: languageOf(text) }),
        messages: history.map((m) => ({ role: m.role, content: m.text })),
        temperature: 0.2, maxOutputTokens: 1_000, maxRetries: 1, abortSignal: AbortSignal.timeout(Math.max(1_000, deadline - Date.now())),
        // Leaves room to answer, instead of searching until the steps run out.
        prepareStep: ({ stepNumber }) => (misses >= 3 || stepNumber >= MAX_STEPS - 1 ? { toolChoice: 'none' } : {}),
        stopWhen: ({ steps }) => asked || steps.length >= MAX_STEPS,
        onError: () => {}, // reported below, where the fallback is decided
      });
      for await (const part of result.stream) {
        if (part.type === 'error') throw part.error;
        if (part.type === 'abort') throw new Error('The model took too long');
        if (asked) continue;
        if (part.type === 'text-delta' && part.text) { wrote = true; emit({ type: 'text', delta: part.text }); }
        if (part.type === 'tool-call' && wrote) { wrote = false; emit({ type: 'text_reset' }); }
      }
      const usage = await result.usage;
      stats.input_tokens += usage.inputTokens ?? 0;
      stats.output_tokens += usage.outputTokens ?? 0;
      if (!wrote && !asked) emit({ type: 'text', delta: 'I could not finish that. Could you say it another way?' });
      return;
    } catch (error) {
      console.error(`Model ${name} failed`, error instanceof Error ? error.message : error);
      if (asked) return;
      if (wrote) emit({ type: 'text_reset' });
      // Once a tool has run, the turn is not repeated: a second model could add the same dish twice.
      if (ran > 0 || index === models.length - 1) return emit({ type: 'text', delta: 'I lost my connection for a moment. Your cart is as you see it, and nothing was ordered. Please try again.' });
    }
  }
}
