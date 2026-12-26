import type { Queryable } from '@/db/client';
import { label, normaliseAllergens, untrackedWarnings } from '@/domain/allergens';
import { AppError } from '@/domain/errors';
import { blockReasons, dietAllows, type BlockReason, type Diet, type Dish, type Restaurant } from '@/domain/rules';
import { etaMinutes, hoursNotice } from '@/domain/time';
import type { User } from './users';

// The untrusted description column is deliberately absent, so it cannot reach a model by accident.
export const RESTAURANT_COLUMNS = 'id, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band';
export const DISH_COLUMNS = 'id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating';

export interface SearchFilters {
  query?: string; cuisine?: string; diet?: Diet; veg_only?: boolean; max_price?: number; min_rating?: number; max_eta_minutes?: number;
  min_spice?: number; max_spice?: number; exclude_allergens?: string[]; limit?: number;
}

const DISHES_SHOWN = 5;

const describe = (r: Restaurant) => `${r.cuisine} restaurant in ${r.city}, rated ${r.rating}`;
const restaurantView = (r: Restaurant, now: Date) => ({
  id: r.id, name: r.name, cuisine: r.cuisine, city: r.city, summary: describe(r), rating: r.rating, is_open: r.is_open,
  open_hours: r.open_hours, hours_notice: hoursNotice(r.open_hours, now),
});
const dishView = (d: Dish, r: Restaurant, user: User) => ({
  id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, jain_friendly: d.jain_friendly, spice_level: d.spice_level,
  listed_allergens: d.allergens, rating: d.rating, eta_minutes: etaMinutes(d.prep_minutes, r, user),
});

const CUISINES: [RegExp, string][] = [
  [/dessert|sweet|mithai|meetha/, 'Desserts'], [/chinese|indo.?chinese/, 'Chinese'], [/south/, 'South Indian'],
  [/north|punjabi|mughlai/, 'North Indian'], [/street|chaat|snack/, 'Street Food'], [/health|light|salad|diet/, 'Healthy'],
  [/sea.?food|coastal/, 'Seafood'], [/biryani/, 'Biryani'],
];
const toCuisine = (text: string) => CUISINES.find(([pattern]) => pattern.test(text.toLowerCase()))?.[1];

const FILLER = new Set('a an and any some something the for with without me i my want get order please food dish dishes meal lunch dinner breakfast nice good best of in from near under below veg vegetarian spicy mild jain restaurant'.split(' '));
const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !FILLER.has(w)).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w));

export async function searchRestaurants(db: Queryable, user: User, filters: SearchFilters, now: Date) {
  const restaurants = await db.query<Restaurant>(`SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE city = $1`, [user.city]);
  const dishes = await db.query<Dish>(`SELECT ${DISH_COLUMNS} FROM dishes WHERE restaurant_id = ANY($1)`, [restaurants.map((r) => r.id)]);
  const byId = new Map(restaurants.map((r) => [r.id, r]));
  const excluded = normaliseAllergens(filters.exclude_allergens ?? []);

  const wantedWords = words(filters.query ?? '');
  // "dessert" or "chinese" typed as a query means the cuisine, since dish names do not contain those words.
  const queryCuisine = !filters.cuisine && wantedWords.length === 1 && wantedWords[0] !== 'biryani' ? toCuisine(wantedWords[0]!) : undefined;
  const cuisine = filters.cuisine ? toCuisine(filters.cuisine) ?? filters.cuisine : queryCuisine;
  const terms = queryCuisine ? [] : wantedWords;
  const score = (d: Dish, r: Restaurant) => {
    // A restaurant's name counts only when the user typed all of it: "Biryani Express" also sells desserts.
    const name = words(r.name).filter((w) => !/^\d+$/.test(w));
    const named = name.length > 0 && name.every((w) => terms.includes(w));
    const text = words(`${d.name} ${r.cuisine} ${named ? r.name : ''}`);
    return terms.filter((t) => text.some((w) => w.startsWith(t))).length;
  };

  const passes = (d: Dish, r: Restaurant) =>
    (!cuisine || r.cuisine.toLowerCase() === cuisine.toLowerCase())
    && (!filters.veg_only || d.veg_type === 'veg')
    && (!filters.diet || dietAllows(filters.diet, d))
    && (filters.max_price === undefined || d.price <= filters.max_price)
    && (filters.min_rating === undefined || r.rating >= filters.min_rating)
    && (filters.min_spice === undefined || d.spice_level >= filters.min_spice)
    && (filters.max_spice === undefined || d.spice_level <= filters.max_spice)
    && (filters.max_eta_minutes === undefined || etaMinutes(d.prep_minutes, r, user) <= filters.max_eta_minutes);

  const hidden = { allergens: {} as Record<string, number>, diet: 0, closed_restaurant: 0 };
  const allowed: { d: Dish; r: Restaurant; score: number }[] = [];
  for (const d of dishes) {
    const r = byId.get(d.restaurant_id)!;
    if (!passes(d, r)) continue;
    const s = score(d, r);
    if (terms.length && s === 0) continue;
    const reasons = blockReasons(d, r, user, excluded);
    if (!reasons.length) allowed.push({ d, r, score: s });
    else if (s === terms.length) countHidden(hidden, reasons);
  }

  const exact = allowed.filter((m) => m.score === terms.length);
  const best = Math.max(0, ...allowed.map((m) => m.score));
  const matches = exact.length ? exact : allowed.filter((m) => m.score === best);
  const groups = new Map<string, Dish[]>();
  for (const m of matches) groups.set(m.r.id, [...(groups.get(m.r.id) ?? []), m.d]);
  const ranked = [...groups].map(([id, list]) => ({ r: byId.get(id)!, list: list.sort((a, b) => b.rating - a.rating || a.price - b.price) }))
    .sort((a, b) => b.r.rating - a.r.rating || a.r.id.localeCompare(b.r.id));

  return {
    exact_match: exact.length > 0,
    message: summarise(exact.length, matches.length, hidden),
    total_restaurants: ranked.length,
    restaurants: ranked.slice(0, filters.limit ?? 8).map(({ r, list }) => ({
      ...restaurantView(r, now), matching_dishes: list.length, dishes: list.slice(0, DISHES_SHOWN).map((d) => dishView(d, r, user)),
    })),
    hidden_matches: hidden,
    warnings: untrackedWarnings([...new Set([...user.allergens, ...excluded])]),
  };
}

function countHidden(hidden: { allergens: Record<string, number>; diet: number; closed_restaurant: number }, reasons: BlockReason[]) {
  for (const reason of reasons) {
    if (reason.code === 'DIET') hidden.diet++;
    if (reason.code === 'RESTAURANT_CLOSED') hidden.closed_restaurant++;
    for (const a of reason.allergens ?? []) hidden.allergens[a] = (hidden.allergens[a] ?? 0) + 1;
  }
}

function summarise(exact: number, shown: number, hidden: { allergens: Record<string, number>; diet: number; closed_restaurant: number }) {
  const why = [
    ...Object.entries(hidden.allergens).map(([a, n]) => `${n} contain ${label(a)}`),
    hidden.diet ? `${hidden.diet} do not fit the user's diet` : '',
    hidden.closed_restaurant ? `${hidden.closed_restaurant} are at closed restaurants` : '',
  ].filter(Boolean).join(', ');
  const hid = why ? ` Matching dishes hidden: ${why}.` : exact ? '' : " None were hidden, so the user's allergies and diet are not the reason.";
  if (exact) return `Found ${exact} matching dishes.${hid}`;
  if (shown) return `No exact match. Showing ${shown} related dishes instead: tell the user this is not what they asked for.${hid}`;
  return `Nothing matches.${hid} Tell the user, and suggest changing one of the filters.`;
}

export async function getMenu(db: Queryable, user: User, restaurantId: string, now: Date) {
  const [restaurant] = await db.query<Restaurant>(`SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE id = $1`, [restaurantId.trim().toUpperCase()]);
  if (!restaurant) throw new AppError('RESTAURANT_NOT_FOUND', `There is no restaurant "${restaurantId.slice(0, 40)}".`, 'Use an id from search_restaurants, such as R001.');
  const dishes = await db.query<Dish>(`SELECT ${DISH_COLUMNS} FROM dishes WHERE restaurant_id = $1 ORDER BY id`, [restaurant.id]);
  return {
    restaurant: restaurantView(restaurant, now),
    dishes: dishes.map((d) => {
      const blocked = blockReasons(d, restaurant, user);
      return { ...dishView(d, restaurant, user), orderable: blocked.length === 0, blocked_reasons: blocked };
    }),
    warnings: untrackedWarnings(user.allergens),
  };
}
