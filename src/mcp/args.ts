import type { Diet } from '@/domain/rules';

type Kind = 'string' | 'number' | 'boolean' | 'list' | 'diet';
type Fields = Record<string, Kind>;

/** The arguments each tool accepts. */
export const FIELDS: Record<string, Fields> = {
  search_restaurants: {
    query: 'string', cuisine: 'string', diet: 'diet', veg_only: 'boolean', max_price: 'number', min_rating: 'number', max_eta_minutes: 'number',
    min_spice: 'number', max_spice: 'number', exclude_allergens: 'list', limit: 'number',
  },
  get_menu: { restaurant_id: 'string' },
  add_to_cart: { dish_id: 'string', quantity: 'number', exclude_allergens: 'list', max_total: 'number', max_eta_minutes: 'number', replace_cart: 'boolean' },
  view_cart: {},
  preview_order: { max_total: 'number' },
  place_order: { confirmation_id: 'string' },
  track_order: { order_id: 'string' },
  cancel_order: { order_id: 'string' },
  update_cart_item: { dish_id: 'string', quantity: 'number', max_total: 'number' },
  replace_cart_item: { old_dish_id: 'string', new_dish_id: 'string', quantity: 'number' },
  clear_cart: {},
};

const ALIASES: Record<string, string[]> = {
  dish_id: ['dish', 'item_id', 'item', 'menu_item_id', 'id'],
  restaurant_id: ['restaurant', 'id'],
  order_id: ['order', 'id'],
  confirmation_id: ['confirmation', 'confirm_id', 'confirmation_token', 'confirmation_code', 'id'],
  old_dish_id: ['old_id', 'from_dish_id', 'remove_dish_id', 'dish_id'],
  new_dish_id: ['new_id', 'to_dish_id', 'add_dish_id'],
  quantity: ['qty', 'count', 'new_quantity'],
  query: ['q', 'search', 'text', 'keyword', 'dish_name', 'name', 'dish'],
  cuisine: ['cuisines', 'category'],
  veg_only: ['veg', 'is_veg', 'vegetarian', 'pure_veg'],
  max_price: ['price_max', 'budget', 'max_budget', 'max_total', 'max_cost'],
  max_total: ['budget', 'max_budget', 'max_price', 'limit', 'total_limit'],
  min_rating: ['rating'],
  max_eta_minutes: ['max_eta', 'eta', 'max_delivery_minutes', 'max_delivery_time', 'max_time', 'delivery_time'],
  min_spice: ['min_spice_level', 'spice_level'],
  max_spice: ['max_spice_level'],
  exclude_allergens: ['exclude_allergen', 'exclude_allergies', 'allergens', 'allergen', 'allergies', 'avoid', 'avoid_allergens', 'no_allergens', 'allergen_free'],
  limit: ['max_results', 'page_size'],
  replace_cart: ['replace', 'clear_existing'],
};

/** Ignoring one of these could quietly drop a limit the user cares about, so they are refused instead. */
const SAFETY = /allerg|exclu|avoid|without|free|diet|veg|jain|budget|price|cost|total|max|min|spic|nut/;

const snake = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[\s-]+/g, '_');

function convert(value: unknown, kind: Kind): unknown {
  if (kind === 'list') return Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,;]/).map((v) => v.trim()).filter(Boolean) : value;
  if (kind === 'number' && typeof value === 'string' && /^\s*(₹|rs\.?|inr)?\s*\d+(\.\d+)?\s*$/i.test(value)) return Number(value.replace(/[^\d.]/g, '').replace(/^\./, ''));
  if (kind === 'boolean' && typeof value === 'string') return /^(true|yes|1)$/i.test(value) ? true : /^(false|no|0)$/i.test(value) ? false : value;
  if (kind === 'diet' && typeof value === 'string') return toDiet(value) ?? value;
  if (kind === 'string' && typeof value === 'number') return String(value);
  return value;
}

export function toDiet(value: string): Diet | undefined {
  const word = value.toLowerCase().replace(/[^a-z]/g, '');
  if (['veg', 'vegetarian', 'pureveg'].includes(word)) return 'veg';
  if (word === 'jain') return 'jain';
  if (['eggetarian', 'egg', 'eggitarian'].includes(word)) return 'eggetarian';
  if (['nonveg', 'nonvegetarian', 'any', 'none', 'all'].includes(word)) return 'nonveg';
  return undefined;
}

export interface CleanArgs { args: Record<string, unknown>; ignored: string[]; refused: string[] }

/** Accepts the names and types AI clients commonly send, so a harmless mismatch does not fail the call. */
export function cleanArgs(tool: string, raw: unknown): CleanArgs {
  const fields = FIELDS[tool];
  const args: Record<string, unknown> = {};
  const ignored: string[] = [];
  const refused: string[] = [];
  if (!fields || typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { args, ignored, refused };
  const given = new Map<string, unknown>();
  for (const [key, value] of Object.entries(raw)) if (value !== null && value !== undefined && value !== '') given.set(snake(key), value);

  for (const [name, kind] of Object.entries(fields)) if (given.has(name)) { args[name] = convert(given.get(name), kind); given.delete(name); }
  for (const [name, kind] of Object.entries(fields)) {
    for (const alias of ALIASES[name] ?? []) {
      if (!given.has(alias)) continue;
      const value = convert(given.get(alias), kind);
      if (!(name in args)) args[name] = value;
      else if (kind === 'list' && Array.isArray(args[name]) && Array.isArray(value)) args[name] = [...args[name], ...value];
      else continue;
      given.delete(alias);
    }
  }
  for (const key of given.keys()) (SAFETY.test(key) ? refused : ignored).push(key.slice(0, 60));
  return { args, ignored, refused };
}
