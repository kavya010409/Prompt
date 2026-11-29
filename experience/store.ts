import { Pool } from "pg";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { dirname } from "node:path";
import type { Item, Contact } from "../shared/domain";
export type Delivery = {
  id: string;
  requestId: string;
  recipientId: string;
  name: string;
  title: string;
  body: string;
  status: "SENT" | "FAILED" | "SIMULATED";
  at: string;
  error?: string;
};
export type Reservation = {
  id: string;
  requestId: string;
  dealId: string;
  name: string;
  phone: string;
  quantity: number;
  total: number;
  cost: number;
  at: string;
};
export type Store = {
  shop: string;
  area: string;
  demo: boolean;
  role: "owner" | "staff";
  items: Item[];
  contacts: Contact[];
  history: Delivery[];
  reservations: Reservation[];
  created: number;
};
export type Deal = {
  id: string;
  storeId: string;
  title: string;
  itemIds: string[];
  price: number;
  expires: number;
  views: number;
  created: number;
};
export type Database = {
  stores: Record<string, Store>;
  deals: Record<string, Deal>;
};
const dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;
const pool = dbUrl ? new Pool({ connectionString: dbUrl, max: 3 }) : null;
let queue = Promise.resolve();
const path =
  process.env.EXPERIENCE_DB ||
  (process.env.VERCEL ? "/tmp/experience.json" : "data/experience.json");
export async function transact<T>(
  fn: (db: Database) => T | Promise<T>,
): Promise<T> {
  if (pool) {
    const c = await pool.connect();
    try {
      await c.query(
        "CREATE TABLE IF NOT EXISTS shopsense_experience (id INT PRIMARY KEY, data JSONB NOT NULL)",
      );
      await c.query(
        'INSERT INTO shopsense_experience VALUES (1, \'{"stores":{},"deals":{}}\') ON CONFLICT DO NOTHING',
      );
      await c.query("BEGIN");
      const r = await c.query(
        "SELECT data FROM shopsense_experience WHERE id=1 FOR UPDATE",
      );
      const db = r.rows[0].data as Database;
      const value = await fn(db);
      await c.query("UPDATE shopsense_experience SET data=$1 WHERE id=1", [
        JSON.stringify(db),
      ]);
      await c.query("COMMIT");
      return value;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  const task = queue.then(async () => {
    let db: Database;
    try {
      db = JSON.parse(await readFile(path, "utf8"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      db = { stores: {}, deals: {} };
    }
    const value = await fn(db);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path + ".tmp", JSON.stringify(db), { mode: 0o600 });
    await rename(path + ".tmp", path);
    return value;
  });
  queue = task.then(
    () => {},
    () => {},
  );
  return task;
}
