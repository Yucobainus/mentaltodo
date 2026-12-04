import type { Pool } from "pg";
import type { AppData } from "../shared/types.js";
import type { DataStore } from "./store.js";

export function emptyData(): AppData {
  return { version: 1, activities: [], boards: [], memberships: [] };
}

export class PostgresStore implements DataStore {
  constructor(
    private readonly pool: Pool,
    private readonly ownerId: string,
  ) {}
  async read(): Promise<AppData> {
    const result = await this.pool.query<{ payload: AppData }>(
      "SELECT payload FROM app_data WHERE owner_id = $1",
      [this.ownerId],
    );
    return result.rows[0]?.payload ?? emptyData();
  }
  async update(mutate: (draft: AppData) => void): Promise<AppData> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "INSERT INTO app_data(owner_id, payload) VALUES ($1, $2::jsonb) ON CONFLICT (owner_id) DO NOTHING",
        [this.ownerId, JSON.stringify(emptyData())],
      );
      const result = await client.query<{ payload: AppData }>(
        "SELECT payload FROM app_data WHERE owner_id = $1 FOR UPDATE",
        [this.ownerId],
      );
      const draft = result.rows[0].payload;
      mutate(draft);
      await client.query(
        "UPDATE app_data SET payload = $2::jsonb, updated_at = now() WHERE owner_id = $1",
        [this.ownerId, JSON.stringify(draft)],
      );
      await client.query("COMMIT");
      return draft;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
