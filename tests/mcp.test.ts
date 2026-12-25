import { Client as OldClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport as OldTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Client as NewClient, StreamableHTTPClientTransport as NewTransport } from '@modelcontextprotocol/client';
import { beforeAll, describe, expect, test } from 'vitest';
import type { Db } from '@/db/client';
import { cleanArgs } from '@/mcp/args';
import { handleMcp } from '@/mcp/http';
import { TOOLS } from '@/mcp/tools';
import { handleEvalToken } from '@/services/evalToken';
import { seededDb } from './helpers';

let db: Db;
beforeAll(async () => { db = await seededDb(); });

const tokenFor = async (profile: object) => {
  const response = await handleEvalToken(new Request('http://t/api/eval/token', { method: 'POST', body: JSON.stringify(profile) }), db);
  return ((await response.json()) as { token: string }).token;
};
const post = (token: string | null, body: unknown, headers: Record<string, string> = {}) =>
  handleMcp(new Request('http://t/mcp', { method: 'POST', headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }), db);
// The simplest possible harness: no Accept header, no handshake, response.json().
const call = async (token: string, name: string, args: object = {}) => {
  const response = await post(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  const body = (await response.json()) as { result: { isError?: boolean; structuredContent: any; content: { text: string }[] } };
  return body.result;
};
const bengaluru = { diet: 'nonveg', allergens: [], city: 'Bengaluru' };

describe('eval token', () => {
  test('returns a working token for each documented profile', async () => {
    for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg']) {
      const token = await tokenFor({ diet, allergens: ['peanut'], city: 'Mumbai', budget: 500 });
      expect((await call(token, 'view_cart')).structuredContent).toMatchObject({ ok: true, total: 0 });
    }
  });
  test.each([['{', 'INVALID_JSON'], ['{"diet":"keto"}', 'INVALID_DIET'], ['{"city":"Paris"}', 'UNKNOWN_CITY'], ['{"budget":-1}', 'INVALID_BUDGET']])('rejects %s', async (body, code) => {
    const response = await handleEvalToken(new Request('http://t', { method: 'POST', body }), db);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code } });
  });
});

test('no token or a wrong token gets a 401', async () => {
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  expect((await post(null, body)).status).toBe(401);
  expect((await post('twg_wrong', body)).status).toBe(401);
});

describe.each([
  ['old', async (token: string) => {
    const client = new OldClient({ name: 't', version: '1' });
    await client.connect(new OldTransport(new URL('http://t/mcp'), { fetch: (u, i) => handleMcp(new Request(u, i as RequestInit), db), requestInit: { headers: { authorization: `Bearer ${token}` } } }) as never);
    return client;
  }],
  ['new, default', async (token: string) => {
    const client = new NewClient({ name: 't', version: '1' });
    await client.connect(new NewTransport(new URL('http://t/mcp'), { fetch: (u, i) => handleMcp(new Request(u, i as RequestInit), db), requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    return client;
  }],
  ['new, 2026 protocol', async (token: string) => {
    const client = new NewClient({ name: 't', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } } as never);
    await client.connect(new NewTransport(new URL('http://t/mcp'), { fetch: (u, i) => handleMcp(new Request(u, i as RequestInit), db), requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    return client;
  }],
])('%s SDK client', (_name, connect) => {
  test('lists the tools and completes every one, including error replies', async () => {
    const client = await connect(await tokenFor(bengaluru)) as OldClient;
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(Object.keys(TOOLS).sort());
    for (const t of tools) expect(t.outputSchema, t.name).toBeDefined();
    const run = async (name: string, args: object = {}) => (await client.callTool({ name, arguments: args as Record<string, unknown> })).structuredContent as any;

    expect((await run('search_restaurants', { query: 'masala dosa' })).exact_match).toBe(true);
    const menu = await run('get_menu', { restaurant_id: 'R001' });
    const other = menu.dishes.find((d: { id: string }) => d.id !== 'D0001').id;
    expect((await run('add_to_cart', { dish_id: 'D0001' })).total).toBe(343);
    expect((await run('update_cart_item', { dish_id: 'D0001', quantity: 2 })).total).toBe(686);
    expect((await run('replace_cart_item', { old_dish_id: 'D0001', new_dish_id: other })).items).toHaveLength(1);
    expect((await run('clear_cart')).items).toEqual([]);
    expect((await run('preview_order')).error.code).toBe('CART_EMPTY');
    expect((await run('place_order', { confirmation_id: 'nope' })).error.code).toBe('CONFIRMATION_INVALID');
    await run('add_to_cart', { dish_id: 'D0001' });
    expect((await run('view_cart')).items).toHaveLength(1);
    const { confirmation_id } = await run('preview_order');
    const order = await run('place_order', { confirmation_id });
    expect(order.order_placed).toBe(true);
    expect((await run('track_order')).status).toBe('PLACED');
    expect((await run('cancel_order', { order_id: order.order_id })).status).toBe('CANCELLED');
    await client.close();
  });
});

describe('forgiving arguments', () => {
  test('nulls, text numbers, camelCase and extra fields still work', async () => {
    const token = await tokenFor(bengaluru);
    const reply = await call(token, 'add_to_cart', { dishId: 'd0001', quantity: '2', max_total: null, restaurant_id: 'R001', city: 'Bengaluru' });
    expect(reply.structuredContent).toMatchObject({ ok: true, total: 686, ignored_arguments: ['restaurant_id', 'city'] });
  });
  test('a misspelt allergy limit is used or refused, never dropped', async () => {
    expect(cleanArgs('add_to_cart', { dish_id: 'D1', exclude_allergen: 'peanut' }).args).toMatchObject({ exclude_allergens: ['peanut'] });
    const reply = await call(await tokenFor(bengaluru), 'add_to_cart', { dish_id: 'D0001', exlude_alergens_peanut: true });
    expect(reply).toMatchObject({ isError: true, structuredContent: { error: { code: 'UNKNOWN_ARGUMENT' } } });
  });
  test('"budget" means one dish in search and the whole order in the cart', () => {
    expect(cleanArgs('search_restaurants', { budget: '₹300' }).args).toEqual({ max_price: 300 });
    expect(cleanArgs('add_to_cart', { dish_id: 'D1', budget: 300 }).args).toEqual({ dish_id: 'D1', max_total: 300 });
    expect(cleanArgs('place_order', { id: 'cnf_1' }).args).toEqual({ confirmation_id: 'cnf_1' });
  });
  test('a missing argument and malformed JSON are clean errors', async () => {
    const token = await tokenFor(bengaluru);
    expect((await call(token, 'add_to_cart', {})).isError).toBe(true);
    expect((await post(token, '{oops')).status).toBe(400);
  });
});

test('an unexpected failure does not leak details', async () => {
  const token = await tokenFor(bengaluru);
  const broken: Db = { ...db, tx: () => { throw new Error('password=hunter2'); } };
  const response = await handleMcp(new Request('http://t/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'view_cart' } }) }), broken);
  const text = await response.text();
  expect(text).toContain('INTERNAL_ERROR');
  expect(text).not.toContain('hunter2');
});
