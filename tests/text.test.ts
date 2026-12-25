import { expect, test } from 'vitest';
import { extractLimits, isClearYes } from '@/agent/text';

test.each(['yes', 'Yes!', 'haan', 'haan ji', 'yes please', 'ok place it', 'go ahead', 'Confirm', 'theek hai', 'haan order kar do', 'हाँ', 'yes, place the order now'])('"%s" is a clear yes', (text) => expect(isClearYes(text)).toBe(true));
test.each(['yes, but make it two', 'yes?', 'no', 'no, go ahead and cancel', "don't place it", 'please', 'looks good', 'order', 'maybe', 'yes and add a lassi', 'ok thanks', '', 'nahi', 'is it ok', 'haan lekin kam teekha'])('"%s" is not', (text) => expect(isClearYes(text)).toBe(false));

test.each([
  ['order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian', { exclude_allergens: ['peanut'], max_total: 300, max_eta_minutes: 30 }],
  ['a vegetarian dinner without dairy under 350', { exclude_allergens: ['dairy'], max_total: 350 }],
  ['jain food, gluten free', { exclude_allergens: ['gluten'] }],
  ['chinese food, I am allergic to soy', { exclude_allergens: ['soy'] }],
  ['no nuts or eggs please', { exclude_allergens: ['egg', 'peanut', 'tree_nut'] }],
  ['tree-nut free dessert', { exclude_allergens: ['tree_nut'] }],
  ['I have a peanut allergy', { exclude_allergens: ['peanut'] }],
  ['allergic to cashews and fish', { exclude_allergens: ['fish', 'tree_nut'] }],
  ['kuch meetha 200 ke andar', { max_total: 200 }],
  ['biryani under ₹1,500', { max_total: 1500 }],
  ['a feast under 2k', { max_total: 2000 }],
  ['make it two', {}],
  ['chicken biryani for two', {}],
  ['two dosas under 300 each', {}],
  ["I'm not allergic to nuts", {}],
  ['I have no nut allergy', {}],
  ['no paneer please', {}],
  ['anything under 30 minutes', { max_eta_minutes: 30 }],
  ['allergic to spicy food', {}],
  ['no problem', {}],
])('limits in "%s"', (text, expected) => expect(extractLimits(text)).toEqual(expected));
