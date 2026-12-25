import { isTracked, label } from './allergens';

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

export interface Dish {
  id: string; restaurant_id: string; name: string; veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
}
export interface Restaurant {
  id: string; name: string; city: string; cuisine: string; lat: number; lng: number; rating: number;
  open_hours: string; is_open: boolean; price_band: number;
}
export interface Eater { diet: Diet; allergens: string[]; city: string }
export interface BlockReason { code: 'ALLERGEN' | 'DIET' | 'RESTAURANT_CLOSED' | 'OUT_OF_CITY'; message: string; allergens?: string[] }

export function dietAllows(diet: Diet, dish: Pick<Dish, 'veg_type' | 'jain_friendly'>): boolean {
  switch (diet) {
    case 'veg': return dish.veg_type === 'veg';
    case 'eggetarian': return dish.veg_type !== 'nonveg';
    case 'jain': return dish.veg_type === 'veg' && dish.jain_friendly;
    case 'nonveg': return true;
  }
}

/** Every reason this user cannot have this dish. An empty list means it can be ordered. */
export function blockReasons(dish: Dish, restaurant: Restaurant, user: Eater, excluded: readonly string[] = []): BlockReason[] {
  const reasons: BlockReason[] = [];
  const avoid = new Set([...user.allergens, ...excluded].filter(isTracked) as string[]);
  const hits = dish.allergens.filter((a) => avoid.has(a));
  if (hits.length)
    reasons.push({ code: 'ALLERGEN', allergens: hits, message: `${dish.name} lists ${hits.map(label).join(' and ')}, which must be avoided for this order.` });
  if (!dietAllows(user.diet, dish))
    reasons.push({ code: 'DIET', message: `${dish.name} does not fit the ${user.diet} diet in the profile.` });
  if (!restaurant.is_open)
    reasons.push({ code: 'RESTAURANT_CLOSED', message: `${restaurant.name} is closed and is not taking orders.` });
  if (restaurant.city !== user.city)
    reasons.push({ code: 'OUT_OF_CITY', message: `${restaurant.name} is in ${restaurant.city} and cannot deliver to ${user.city}.` });
  return reasons;
}

export const HIGH_VALUE = 2000;
export const overBudget = (total: number, budget: number | null) => budget !== null && total > budget;
export const needsSecondConfirmation = (total: number, budget: number | null) => total > HIGH_VALUE || overBudget(total, budget);
