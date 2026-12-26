import { isTracked, normaliseAllergens } from '@/domain/allergens';
import type { Limits } from '@/services/cart';

// These read the user's own words in code, so an order or an allergy limit never depends on the AI passing it on.

const AFFIRM = /(^| )(yes|y|yeah|yep|yup|ok|okay|sure|confirm|confirmed|haan|han|haanji|ji|bilkul|proceed|हाँ|हां|जी|go ahead|place it|place order|place the order|place my order|do it|order it|order karo|order kar do|kar do|kardo|theek hai|thik hai|ठीक है)( |$)/u;
const ALLOWED = new Set('yes y yeah yep yup ok okay sure confirm confirmed haan han haanji ji bilkul proceed हाँ हां जी ठीक है go ahead place it order the my do karo kar kardo de theek thik hai please pls now this looks good perfect great fine with'.split(' '));

/** Only an unmistakable yes counts. "Yes, but make it two", "yes?" and "no" do not. */
export function isClearYes(text: string): boolean {
  if (text.includes('?')) return false;
  const words = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 8 && words.every((w) => ALLOWED.has(w)) && AFFIRM.test(words.join(' '));
}

const UNTRACKED = new Set(['fish', 'sesame', 'mustard', 'celery', 'mushroom', 'corn', 'onion', 'garlic', 'coconut', 'banana', 'tomato', 'kiwi']);
const GLUE = new Set(['any', 'and', 'or', 'aur', 'ya', 'all', 'the', 'to', 'of', 'is', 'are', 'both', 'like']);
// "No paneer" is about a dish. "No dairy" is about an allergen. Only an allergy statement uses the wider word list.
const DIRECT = new Set(['dairy', 'milk', 'lactose', 'gluten', 'wheat', 'soy', 'soya', 'peanut', 'groundnut', 'nut', 'tree nut', 'egg', 'shellfish']);
const singular = (word: string) => word.replace(/s$/, '');

function readAllergens(words: string[], allergy: boolean): string[] {
  const found: string[] = [];
  for (let i = 0; i < words.length && i < 10; ) {
    if (GLUE.has(words[i]!)) { i++; continue; }
    const pair = words[i + 1] ? `${words[i]} ${words[i + 1]}` : '';
    const candidate = [pair, words[i]!].find((w) => w && (DIRECT.has(singular(w)) || (allergy && (UNTRACKED.has(singular(w)) || isKnownAllergen(w)))));
    if (!candidate) break;
    found.push(candidate);
    i += candidate === pair ? 2 : 1;
  }
  return found;
}

function isKnownAllergen(word: string) {
  const names = normaliseAllergens([word]);
  return names.length > 0 && names.every(isTracked);
}

const amount = (digits: string, k?: string) => Number(digits.replaceAll(',', '')) * (k ? 1000 : 1);

export function extractLimits(text: string): Limits {
  const lower = text.toLowerCase().replace(/[’']/g, "'");
  const words = lower.replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);
  const found: string[] = [];
  words.forEach((word, i) => {
    const rest = words.slice(i + 1);
    const negated = words.slice(Math.max(0, i - 3), i).some((w) => w === 'not' || w === 'never' || w.endsWith("n't"));
    if (['no', 'without', 'avoid', 'exclude', 'skip', 'minus', 'bina'].includes(word) && !negated) {
      const list = readAllergens(rest, false);
      if (!/^allerg/.test(rest[list.join(' ').split(' ').length] ?? '')) found.push(...list); // "no nut allergy" is not a limit
    }
    if (word === 'allergic' && !negated) found.push(...readAllergens(rest, true));
    if (/^allerg(y|ies)$/.test(word) && !negated) {
      if (rest[0] === 'to') found.push(...readAllergens(rest, true));
      for (const start of [i - 2, i - 1]) if (start >= 0 && !/^(no|without)$/.test(words[start - 1] ?? '')) found.push(...readAllergens(words.slice(start, i), true));
    }
    if (word === 'free' || word === 'mukt') {
      const pair = readAllergens(words.slice(Math.max(0, i - 2), i), false);
      found.push(...(pair.length ? pair : readAllergens(words.slice(Math.max(0, i - 1), i), false)));
    }
  });

  const limits: Limits = {};
  const allergens = normaliseAllergens(found);
  if (allergens.length) limits.exclude_allergens = allergens;
  const money = /(?:\b(?:under|below|within|less than|cheaper than|max|maximum|upto|up to|at most|not more than|no more than|budget(?: is| of)?|limit(?: is| of| to)?)|<)\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*)(k)?(?![\d,]*\d)(?!\s*(?:k?m\b|min|kms|hour|hr|star|people|each|per|\/))/.exec(lower)
    ?? /(?:₹|rs\.?|inr)?\s*(?<!\d)(\d[\d,]*)(k)?\s*(?:rs|rupees|rupaye|₹)?\s*(?:ke andar|se kam|ke neeche|tak)(?!\w)/.exec(lower);
  if (money) {
    const value = amount(money[1]!, money[2]);
    if (value >= 20 && value <= 1_000_000) limits.max_total = value;
  }
  const time = /(?:under|within|in|less than|max)\s+(\d{1,3})\s*-?\s*min/.exec(lower);
  if (time && Number(time[1]) >= 5) limits.max_eta_minutes = Number(time[1]);
  return limits;
}

export const mentionsNumber = (text: string, value: number) => new RegExp(`(?<!\\d)${value}(?!\\d)`).test(text.replaceAll(',', ''));

const HINGLISH = /(^|[^a-z])(kuch|kya|hai|hain|nahi|nahin|mujhe|chahiye|karo|kardo|kar do|haan|aur|wala|wali|teekha|meetha|khana|andar|bhejo|dikhao|acha|accha|mera|mere|liye|jaldi|kar|karna|dena|dedo|ek|ke|ka|ki|bhi|batao|dusra|doosra|pehla|theek|thik|chalega|yeh|woh)(?![a-z])/i;
/** Told to the model, because Indian dish names alone can make it answer an English message in Hinglish. */
export const languageOf = (text: string) => (/[\u0900-\u097F]/.test(text) ? 'Hindi, in Devanagari script' : HINGLISH.test(text) ? 'Hinglish, in Latin script' : 'English, not Hinglish, even if earlier messages were in Hinglish (if that message is in another language, use that one)');
