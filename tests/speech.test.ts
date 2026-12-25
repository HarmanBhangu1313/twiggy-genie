import { expect, test } from 'vitest';
import type { Preview } from '@/agent/types';
import { listenProblem, spokenReply } from '../app/ui/speech';

test('the spoken reply names the dishes, says rupees, and starts with allergy warnings', () => {
  const preview = { restaurant: 'Chaat Hub 1', items: [{ quantity: 2, name: 'Masala Dosa' }] } as Preview;
  expect(spokenReply({ text: 'That is ₹1,686. Shall I place this order?', preview })).toBe('Your order: 2 Masala Dosa, from Chaat Hub 1. That is 1686 rupees. Shall I place this order?');
  expect(spokenReply({ text: 'Try dal.', alerts: [{ kind: 'allergen', allergens: ['shellfish'], message: 'Prawn Curry lists shellfish.' }] })).toBe('Allergy warning. Prawn Curry lists shellfish. Try dal.');
});

test('microphone problems are explained, and stopping on purpose is not a problem', () => {
  expect(listenProblem('not-allowed')).toContain('blocked');
  expect(listenProblem('aborted')).toBe('');
  expect(listenProblem('something-new')).toContain('type instead');
});
