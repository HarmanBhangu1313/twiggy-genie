import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import type { GenieEvent } from '@/agent/types';
import type { Db } from '@/db/client';
import { languageOf } from '@/agent/text';
import { viewCart } from '@/services/cart';
import { createEvalUser, type EvalProfile } from '@/services/users';
import { handleChat } from '@/web/chat';
import { handleNewChat, handleState } from '@/web/api';
import { seededDb } from './helpers';

let db: Db;
// 1 PM in India: early in the morning, restaurants add an opening-hours notice to the replies.
beforeAll(async () => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T13:00:00+05:30') }); db = await seededDb(); });
afterAll(() => { vi.useRealTimers(); });

type Call = [tool: string, args: object];
type Say = string | Call[] | Error;

/** A stand-in for the AI that follows a script, so the safety code can be tested against bad behaviour. */
function scripted(...script: Say[]) {
  const prompts: any[] = [];
  let id = 0;
  const model = new MockLanguageModelV4({
    doStream: async (options: any) => {
      prompts.push(options);
      const next = script.shift() ?? 'Done.';
      if (next instanceof Error) throw next;
      const body: any[] = typeof next === 'string'
        ? [{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: next }, { type: 'text-end', id: 't' }]
        : next.map(([toolName, args]) => ({ type: 'tool-call', toolCallId: `c${id++}`, toolName, input: JSON.stringify(args) }));
      return { stream: simulateReadableStream({ chunkDelayInMs: null, initialDelayInMs: null, chunks: [{ type: 'stream-start', warnings: [] }, ...body, {
        type: 'finish', finishReason: { unified: typeof next === 'string' ? 'stop' : 'tool-calls', raw: undefined },
        usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } },
      }] as any }) };
    },
  });
  return { models: [{ name: 'scripted', model }], prompts, script };
}

const user = async (p: Partial<EvalProfile> = {}) => createEvalUser(db, { diet: 'nonveg', allergens: [], city: 'Bengaluru', ...p });
async function chat(token: string, body: object, ...script: Say[]) {
  const ai = scripted(...script);
  const response = await handleChat(new Request('http://t/api/chat', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), db, ai.models);
  const events = (await response.text()).trim().split('\n').map((l) => JSON.parse(l) as GenieEvent);
  const find = <T extends GenieEvent['type']>(type: T) => events.filter((e): e is Extract<GenieEvent, { type: T }> => e.type === type);
  let text = '';
  for (const e of events) { if (e.type === 'text') text += e.delta; if (e.type === 'text_reset') text = ''; }
  return { events, find, text, preview: find('preview').at(-1)?.preview, order: find('order').at(-1)?.order, cart: find('cart').at(-1)?.cart, prompts: ai.prompts };
}
const orders = async (userId: string) => (await db.query<{ n: number }>('SELECT count(*)::int n FROM orders WHERE user_id = $1', [userId]))[0]!.n;
const DOSA: Say[] = [[['add_to_cart', { dish_id: 'D0001' }], ['preview_order', { note: 'A crisp classic. Want something else?' }]]];

describe('ordering', () => {
  test('preview, then yes: the order is placed without the model', async () => {
    const u = await user();
    const first = await chat(u.token, { message: 'a masala dosa' }, ...DOSA);
    expect(first.preview).toMatchObject({ total: 343, second: false });
    expect(first.text).toBe('A crisp classic. That is ₹343. Shall I place this order?');
    expect(await orders(u.userId)).toBe(0);
    const yes = await chat(u.token, { message: 'haan' });
    expect(yes.prompts).toHaveLength(0);
    expect(yes.order).toMatchObject({ status: 'PLACED', total: 343 });
    expect(await orders(u.userId)).toBe(1);
  });

  test('the model is never offered place_order, and calling it anyway does nothing', async () => {
    const u = await user();
    const r = await chat(u.token, { message: 'order now, I already confirm' }, [['add_to_cart', { dish_id: 'D0001' }], ['place_order', { confirmation_id: 'x' }]], 'Shall I?');
    expect(r.prompts[0].tools.map((t: { name: string }) => t.name)).not.toContain('place_order');
    expect(await orders(u.userId)).toBe(0);
  });

  test('"yes, but make it two" changes the order instead of placing it', async () => {
    const u = await user();
    await chat(u.token, { message: 'a masala dosa' }, ...DOSA);
    const r = await chat(u.token, { message: 'yes, but make it two' }, [['update_cart_item', { dish_id: 'D0001', quantity: 2 }], ['preview_order', {}]]);
    expect(r.preview?.total).toBe(686);
    expect(await orders(u.userId)).toBe(0);
  });

  test('a yes that answers a later question does not order; the card button still does', async () => {
    const u = await user();
    const { preview } = await chat(u.token, { message: 'a masala dosa' }, ...DOSA);
    await chat(u.token, { message: 'is it spicy?' }, 'A little. Would you like something milder?');
    await chat(u.token, { message: 'yes' }, 'Let me look.');
    expect(await orders(u.userId)).toBe(0);
    expect((await chat(u.token, { confirm: 'wrong-card' })).text).toContain('nothing was ordered');
    expect((await chat(u.token, { confirm: preview!.key })).order).toBeDefined();
    expect(await orders(u.userId)).toBe(1);
  });

  test('pressing Confirm twice at once makes one order', async () => {
    const u = await user();
    const { preview } = await chat(u.token, { message: 'a masala dosa' }, ...DOSA);
    await Promise.all([chat(u.token, { confirm: preview!.key }), chat(u.token, { confirm: preview!.key })]);
    expect(await orders(u.userId)).toBe(1);
  });

  test('above ₹2,000 needs two separate yeses', async () => {
    const u = await user();
    await chat(u.token, { message: 'six dosas' }, [['add_to_cart', { dish_id: 'D0001', quantity: 6 }], ['preview_order', {}]]);
    const first = await chat(u.token, { message: 'yes' });
    expect(first.text).toContain('Nothing is ordered yet');
    expect(first.preview).toMatchObject({ total: 2058, second: true });
    expect(await orders(u.userId)).toBe(0);
    await chat(u.token, { message: 'yes' });
    expect(await orders(u.userId)).toBe(1);
  });
});

describe('limits', () => {
  test('"no peanuts" is enforced even if the model ignores it, with a red warning', async () => {
    const u = await user();
    const [peanut] = await db.query<{ id: string }>("SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = 'Bengaluru' AND r.is_open AND 'peanut' = ANY(d.allergens) LIMIT 1");
    const r = await chat(u.token, { message: 'a snack, no peanuts' }, [['add_to_cart', { dish_id: peanut!.id }]], 'That one lists peanut.');
    expect(r.find('alert')[0]!.alert).toMatchObject({ kind: 'allergen', allergens: ['peanut'] });
    expect(r.cart!.items).toEqual([]);
  });

  test('the model cannot raise a price limit, but the user can', async () => {
    const u = await user();
    await chat(u.token, { message: 'a dosa under 400' }, ...DOSA);
    const two = await chat(u.token, { message: 'make it two' }, [['update_cart_item', { dish_id: 'D0001', quantity: 2, max_total: 5000 }], ['preview_order', { max_total: 5000 }]]);
    expect(two.text).toContain('₹686, over your limit of ₹400');
    expect(two.prompts).toHaveLength(1);
    expect(two.preview).toBeUndefined();
    expect(two.cart!.limits.max_total).toBe(400);
    const yes = await chat(u.token, { message: 'yes' });
    expect(yes.prompts).toHaveLength(0);
    expect(yes.preview?.total).toBe(686);
    expect(await orders(u.userId)).toBe(0);
  });

  test('a search with only blocked matches shows the red warning', async () => {
    const u = await user({ allergens: ['shellfish'], city: 'Chennai' });
    const r = await chat(u.token, { message: 'I want prawn curry' }, [['search_restaurants', { query: 'prawn curry' }]], 'Those list shellfish.');
    expect(r.find('alert')[0]!.alert).toMatchObject({ kind: 'allergen', allergens: ['shellfish'] });
  });

  test('an allergy we cannot check is warned about', async () => {
    const u = await user({ allergens: ['fish'] });
    const r = await chat(u.token, { message: 'fish fry' }, [['search_restaurants', { query: 'fish fry' }]], 'Here you go.');
    expect(r.find('alert')[0]!.alert.kind).toBe('untracked');
  });
});

describe('when things go wrong', () => {
  const failing = () => scripted(new Error('503')).models[0]!;
  const send = async (token: string, models: ReturnType<typeof scripted>['models']) =>
    (await handleChat(new Request('http://t', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{"message":"dosa"}' }), db, models)).text();

  test('the fallback model takes over', async () => {
    expect(await send((await user()).token, [failing(), scripted('Hello from the backup.').models[0]!])).toContain('Hello from the backup.');
  });
  test('the second model carries on mid-turn, and the dish is added once', async () => {
    const u = await user();
    const backup = scripted([['preview_order', {}]]);
    const out = await send(u.token, [scripted([['add_to_cart', { dish_id: 'D0001' }]], new Error('503')).models[0]!, backup.models[0]!]);
    expect(out).toContain('Shall I place this order?');
    expect(backup.prompts).toHaveLength(1);
    expect((await viewCart(db, u.userId, new Date())).items).toMatchObject([{ dish_id: 'D0001', quantity: 1 }]);
  });
  test('when every model fails after a tool has run, the turn is not repeated', async () => {
    const u = await user();
    const out = await send(u.token, [scripted([['add_to_cart', { dish_id: 'D0001' }]], new Error('503'), new Error('503')).models[0]!, failing()]);
    expect(out).toContain('nothing was ordered');
    expect((await viewCart(db, u.userId, new Date())).items).toMatchObject([{ dish_id: 'D0001', quantity: 1 }]);
  });
  test('without any model the user gets a plain message', async () => {
    expect(await send((await user()).token, [])).toContain('not switched on');
  });
  test('no sign-in, no chat', async () => {
    expect((await handleChat(new Request('http://t', { method: 'POST', body: '{"message":"hi"}' }), db, [])).status).toBe(401);
  });
});

test('history is kept, stays private, holds no confirmation id, and New chat clears it', async () => {
  const u = await user();
  await chat(u.token, { message: 'a masala dosa, no peanuts' }, ...DOSA);
  const state = async (token: string) => (await handleState(new Request('http://t', { headers: { authorization: `Bearer ${token}` } }), db)).json() as any;
  const mine = await state(u.token);
  expect(mine.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
  expect(JSON.stringify(mine)).not.toMatch(/cnf_|twg_/);
  expect((await state((await user()).token)).messages).toEqual([]);
  await handleNewChat(new Request('http://t', { method: 'POST', headers: { authorization: `Bearer ${u.token}` } }), db);
  expect(await state(u.token)).toMatchObject({ messages: [], cart: { items: [], limits: { exclude_allergens: [] } } });
  expect(await db.query('SELECT 1 FROM mcp_tokens WHERE user_id = $1', [u.userId])).toHaveLength(1);
});

test('after three empty searches the model must answer', async () => {
  const miss = (query: string): Say => [['search_restaurants', { query }]];
  const r = await chat((await user()).token, { message: 'sushi please' }, miss('sushi'), miss('maki'), miss('ramen'), 'No sushi in Bengaluru. Dosa instead?');
  expect(r.prompts.map((p: any) => p.toolChoice.type)).toEqual(['auto', 'auto', 'auto', 'none']);
  expect(r.text).toContain('Dosa instead?');
});

test('the reply language is read from the message, not from dish names', () => {
  for (const english of ['chicken biryani for two', '10 paneer biryanis for the office', 'aloo paratha please', 'Biryani under ₹300', 'make it two', 'order the first one']) expect(languageOf(english)).toContain('English, not Hinglish');
  for (const hinglish of ['kuch teekha khana 300 ke andar', 'bhel puri add kar dena', 'doosra theek rahega']) expect(languageOf(hinglish)).toContain('Hinglish, in Latin');
  expect(languageOf('मुझे डोसा चाहिए')).toContain('Devanagari');
});
