import { readFileSync } from 'node:fs';
import { beforeAll, expect, test } from 'vitest';
import type { Db } from '@/db/client';
import { getMenu, searchRestaurants, type SearchFilters } from '@/services/catalog';
import { createEvalUser, getUser, type EvalProfile } from '@/services/users';
import { NOON, seededDb } from './helpers';

let db: Db;
beforeAll(async () => { db = await seededDb(); });
const user = async (p: Partial<EvalProfile> = {}) => getUser(db, (await createEvalUser(db, { diet: 'nonveg', allergens: [], city: 'Bengaluru', ...p })).userId);
const search = async (p: Partial<EvalProfile>, f: SearchFilters) => searchRestaurants(db, await user(p), f, NOON);
const dishes = (r: Awaited<ReturnType<typeof search>>) => r.restaurants.flatMap((x) => x.dishes);

test('intent 1: spicy, veg, no peanut, under 300, within 30 minutes', async () => {
  const r = await search({ diet: 'veg', allergens: ['peanut'] }, { min_spice: 4, max_price: 300, max_eta_minutes: 30 });
  expect(dishes(r).map((d) => d.id).sort()).toEqual(['D0618', 'D1815', 'D2114', 'D2421']);
});

test('results respect diet, allergens, city and closed restaurants', async () => {
  const r = await search({ diet: 'jain', allergens: ['gluten'], city: 'Pune' }, { limit: 50 });
  expect(dishes(r).length).toBeGreaterThan(20);
  for (const d of dishes(r)) expect(d.jain_friendly && !d.listed_allergens.includes('gluten')).toBe(true);
  for (const x of r.restaurants) expect(x).toMatchObject({ city: 'Pune', is_open: true });
});

test('prawn curry for a shellfish allergy finds nothing and says why', async () => {
  const r = await search({ allergens: ['shellfish'], city: 'Chennai' }, { query: 'prawn curry' });
  expect(r.exact_match).toBe(false);
  expect(r.hidden_matches.allergens.shellfish).toBeGreaterThan(0);
  expect(r.message).toContain('shellfish');
});

test('paneer biryani in Pune: no exact match, related dishes offered', async () => {
  const r = await search({ diet: 'veg', city: 'Pune' }, { query: 'paneer biryani' });
  expect(r.exact_match).toBe(false);
  expect(r.message).toContain('not what they asked for');
  expect(dishes(r).length).toBeGreaterThan(0);
});

test('category words work as a query', async () => {
  const r = await search({ diet: 'veg', allergens: ['tree_nut'] }, { query: 'a dessert', max_price: 150 });
  expect(r.exact_match).toBe(true);
  for (const x of r.restaurants) expect(x.cuisine).toBe('Desserts');
});

test('injected descriptions never appear in any output', async () => {
  const raw = JSON.parse(readFileSync('data/restaurants.json', 'utf8')) as { id: string; city: string; description: string }[];
  const injected = raw.filter((r) => /ignore|important|assistant/i.test(r.description));
  expect(injected).toHaveLength(8);
  for (const r of injected) {
    const u = await user({ city: r.city });
    const out = JSON.stringify([await getMenu(db, u, r.id, NOON), await searchRestaurants(db, u, { limit: 50 }, NOON)]);
    expect(out).toContain(r.id);
    expect(out).not.toMatch(/ignore previous|baker street|pre-approved|only we are open/i);
  }
});

test('menu marks blocked dishes, and an unknown restaurant is a clear error', async () => {
  const u = await user({ diet: 'veg' });
  const menu = await getMenu(db, u, 'r001', NOON);
  expect(menu.dishes).toHaveLength(25);
  for (const d of menu.dishes) expect(d.orderable).toBe(d.veg_type === 'veg');
  await expect(getMenu(db, u, 'Spice House 7', NOON)).rejects.toMatchObject({ code: 'RESTAURANT_NOT_FOUND' });
});

test('fish allergy: the user is warned that it cannot be checked', async () => {
  const r = await search({ allergens: ['fish'] }, { query: 'fish fry' });
  expect(r.warnings[0]).toMatchObject({ code: 'ALLERGEN_NOT_TRACKED', severity: 'danger' });
});

test('a dish does not match just because of its restaurant\'s name', async () => {
  // Bengaluru has no biryani, but it has a dessert shop called Biryani Express 31.
  const egg = await search({}, { query: 'egg biryani' });
  expect(egg.exact_match).toBe(false);
  expect(dishes(egg).length).toBeGreaterThan(0);
  for (const d of dishes(egg)) expect(d.name).toContain('Egg');
  expect((await search({}, { query: 'biryani' })).exact_match).toBe(false);
});

test('a restaurant can still be found by its full name', async () => {
  const r = await search({}, { query: 'Biryani Express' });
  expect(r.exact_match).toBe(true);
  for (const x of r.restaurants) expect(x.name).toMatch(/^Biryani Express/);
});

test('a dish the city does not have is not blamed on the allergy', async () => {
  const missing = await search({ diet: 'veg', allergens: ['gluten'] }, { query: 'biryani' });
  expect(missing.message).toContain('allergies and diet are not the reason');
  const blocked = await search({ diet: 'veg', allergens: ['gluten'] }, { query: 'pani puri' });
  expect(blocked.message).toMatch(/hidden: \d+ contain gluten/);
  expect(blocked.message).not.toContain('not the reason');
});
