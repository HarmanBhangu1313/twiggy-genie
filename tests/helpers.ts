import { applySchema, createPGliteDb } from '@/db/client';
import { seed } from '@/db/seed';

export async function seededDb() {
  const db = await createPGliteDb();
  await applySchema(db);
  await seed(db);
  return db;
}
/** Noon IST: inside every daytime restaurant's hours. */
export const NOON = new Date('2026-12-26T12:00:00+05:30');
export const later = (minutes: number) => new Date(NOON.getTime() + minutes * 60_000);
