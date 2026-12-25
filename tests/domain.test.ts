import { describe, expect, test } from 'vitest';
import { normaliseAllergens, untrackedWarnings } from '@/domain/allergens';
import { blockReasons, dietAllows, needsSecondConfirmation, type Dish, type Restaurant } from '@/domain/rules';
import { etaMinutes, hoursNotice, orderStatus } from '@/domain/time';
import { NOON, later } from './helpers';

const dish = (over: Partial<Dish> = {}): Dish => ({
  id: 'D1', restaurant_id: 'R1', name: 'Vada Pav', veg_type: 'veg', jain_friendly: false, spice_level: 2,
  allergens: ['gluten', 'peanut'], price: 100, prep_minutes: 10, rating: 4, ...over,
});
const place = (over: Partial<Restaurant> = {}): Restaurant => ({
  id: 'R1', name: 'Test Cafe', city: 'Pune', cuisine: 'Street Food', lat: 18.5, lng: 73.8, rating: 4,
  open_hours: '10:00-23:00', is_open: true, price_band: 1, ...over,
});
const codes = (...args: Parameters<typeof blockReasons>) => blockReasons(...args).map((r) => r.code);

test.each([
  ['veg', true, false, false], ['eggetarian', true, true, false], ['nonveg', true, true, true], ['jain', false, false, false],
] as const)('%s diet', (diet, veg, egg, nonveg) => {
  const allows = (veg_type: Dish['veg_type']) => dietAllows(diet, { veg_type, jain_friendly: false });
  expect([allows('veg'), allows('egg'), allows('nonveg')]).toEqual([veg, egg, nonveg]);
});

test('jain needs both the flag and a veg dish', () => {
  expect(dietAllows('jain', { veg_type: 'veg', jain_friendly: true })).toBe(true);
  expect(dietAllows('jain', { veg_type: 'nonveg', jain_friendly: true })).toBe(false);
});

describe('allergens', () => {
  test('everyday words become dataset names', () => {
    expect(normaliseAllergens(['Peanuts', 'milk', 'Tree-Nuts', 'EGGS'])).toEqual(['dairy', 'egg', 'peanut', 'tree_nut']);
    expect(normaliseAllergens(['nuts'])).toEqual(['peanut', 'tree_nut']);
    expect(normaliseAllergens(['none', '', ' '])).toEqual([]);
  });
  test('fish is kept and warned about, because the dataset does not track it', () => {
    expect(normaliseAllergens(['fish'])).toEqual(['fish']);
    expect(untrackedWarnings(['fish', 'dairy'])).toHaveLength(1);
    expect(untrackedWarnings(['fish'])[0]).toMatchObject({ severity: 'danger', code: 'ALLERGEN_NOT_TRACKED' });
  });
  test('block from the profile and from the request', () => {
    const eater = { diet: 'veg' as const, allergens: [], city: 'Pune' };
    expect(codes(dish(), place(), eater)).toEqual([]);
    expect(codes(dish(), place(), { ...eater, allergens: ['peanut'] })).toEqual(['ALLERGEN']);
    expect(codes(dish(), place(), eater, ['gluten'])).toEqual(['ALLERGEN']);
  });
});

test('closed and other-city restaurants are blocked', () => {
  const eater = { diet: 'nonveg' as const, allergens: [], city: 'Delhi' };
  expect(codes(dish(), place({ is_open: false }), eater)).toEqual(['RESTAURANT_CLOSED', 'OUT_OF_CITY']);
});

test('second confirmation starts just above 2000, or above the budget', () => {
  expect(needsSecondConfirmation(2000, null)).toBe(false);
  expect(needsSecondConfirmation(2001, null)).toBe(true);
  expect(needsSecondConfirmation(500, 500)).toBe(false);
  expect(needsSecondConfirmation(501, 500)).toBe(true);
});

test('hours notice handles daytime and past-midnight hours', () => {
  const at = (time: string) => new Date(`2026-12-26T${time}:00+05:30`);
  expect(hoursNotice('10:00-23:00', at('09:59'))).toContain('10:00');
  expect(hoursNotice('10:00-23:00', at('10:00'))).toBeNull();
  expect(hoursNotice('18:00-02:00', at('01:59'))).toBeNull();
  expect(hoursNotice('18:00-02:00', at('02:00'))).toContain('18:00');
});

test('order status follows the clock', () => {
  const at = [0, 0.99, 1, 2.99, 3, 5, 7, 500].map((m) => orderStatus(NOON, null, later(m)));
  expect(at).toEqual(['PLACED', 'PLACED', 'ACCEPTED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'DELIVERED']);
  expect(orderStatus(NOON, later(1), later(500))).toBe('CANCELLED');
});

test('eta is prep plus travel', () => {
  const here = { lat: 12.9, lng: 77.6 };
  expect(etaMinutes(18, here, here)).toBe(18);
  // 0.09 degrees of latitude is 10.0 km, so 13 km of road and 31.2 minutes
  expect(etaMinutes(10, here, { lat: 12.99, lng: 77.6 })).toBe(42);
});
