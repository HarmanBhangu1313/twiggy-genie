import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Db } from './client';

interface RestaurantRow { id: string; name: string }
interface DishRow { id: string; name: string }

// Names are shown to AI models, so anything that is not a plain name stops the seed.
const PLAIN_NAME = /^[A-Za-z][A-Za-z0-9 ()&'-]{0,59}$/;

export function assertPlainNames(rows: { id: string; name: string }[]) {
  const odd = rows.find((row) => !PLAIN_NAME.test(row.name));
  if (odd) throw new Error(`Unexpected characters in the name of ${odd.id}`);
}

const load = async <T>(file: string): Promise<T[]> =>
  JSON.parse(await readFile(path.join(process.cwd(), 'data', file), 'utf8'));

export async function seed(db: Db) {
  const restaurants = await load<RestaurantRow>('restaurants.json');
  const dishes = await load<DishRow>('dishes.json');
  assertPlainNames(restaurants);
  assertPlainNames(dishes);
  await db.tx(async (q) => {
    await q.query(
      `INSERT INTO restaurants
       SELECT id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
       FROM jsonb_to_recordset($1::jsonb) AS r(id text, name text, city text, cuisine text, description text,
         lat float8, lng float8, rating float8, open_hours text, is_open boolean, price_band int)
       ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify(restaurants)],
    );
    await q.query(
      `INSERT INTO dishes
       SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
              ARRAY(SELECT jsonb_array_elements_text(allergens)), price, prep_minutes, rating
       FROM jsonb_to_recordset($1::jsonb) AS d(id text, restaurant_id text, name text, veg_type text,
         jain_friendly boolean, spice_level int, allergens jsonb, price int, prep_minutes int, rating float8)
       ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify(dishes)],
    );
  });
}
