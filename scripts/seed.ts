import { applySchema, createPgDb } from '../src/db/client';
import { seed } from '../src/db/seed';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Set DATABASE_URL first');
const db = await createPgDb(url);
await applySchema(db);
await seed(db);
const [count] = await db.query('SELECT (SELECT count(*) FROM restaurants) AS restaurants, (SELECT count(*) FROM dishes) AS dishes');
console.log('Database ready', count);
await db.close();
