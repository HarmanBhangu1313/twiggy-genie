export const TRACKED = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'] as const;
export type Tracked = (typeof TRACKED)[number];

const SYNONYMS: Record<string, string[]> = {
  dairy: ['milk', 'lactose', 'cheese', 'paneer', 'ghee', 'butter', 'curd', 'cream', 'doodh'],
  gluten: ['wheat', 'maida', 'atta', 'rava', 'sooji', 'gluten free'],
  soy: ['soya', 'soybean', 'soy sauce', 'tofu'],
  peanut: ['groundnut', 'moongphali', 'mungfali'],
  tree_nut: ['treenut', 'cashew', 'kaju', 'almond', 'badam', 'walnut', 'akhrot', 'pistachio', 'pista', 'hazelnut'],
  egg: ['anda'],
  shellfish: ['prawn', 'shrimp', 'crab', 'lobster', 'crustacean'],
};

const LOOKUP = new Map<string, string[]>([
  ['nut', ['peanut', 'tree_nut']],
  ['seafood', ['shellfish', 'fish']],
]);
for (const [allergen, words] of Object.entries(SYNONYMS))
  for (const word of [allergen, allergen.replace('_', ' '), ...words]) LOOKUP.set(word, [allergen]);

export const isTracked = (allergen: string): allergen is Tracked => (TRACKED as readonly string[]).includes(allergen);

/** "Peanuts", "milk" and "nuts" become dataset names. Anything unknown is kept, so it can be warned about. */
export function normaliseAllergens(input: readonly string[]): string[] {
  const found = new Set<string>();
  for (const raw of input) {
    const word = raw.toLowerCase().replace(/[_-]+/g, ' ').replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!word || ['none', 'no', 'nil', 'na'].includes(word)) continue;
    const match = [word, word.replace(/s$/, ''), word.replace(/ies$/, 'y')].map((w) => LOOKUP.get(w)).find(Boolean);
    for (const allergen of match ?? [word]) found.add(allergen);
  }
  return [...found].sort();
}

export const label = (allergen: string) => allergen.replace('_', ' ');

export interface Warning { code: string; severity: 'danger' | 'notice'; message: string }

export const untrackedWarnings = (allergens: readonly string[]): Warning[] =>
  allergens.filter((a) => !isTracked(a)).map((a) => ({
    code: 'ALLERGEN_NOT_TRACKED',
    severity: 'danger',
    message: `Allergy warning: restaurants do not tell us about ${label(a)}, so we cannot check any dish for it. Only the person ordering can decide whether to continue.`,
  }));
