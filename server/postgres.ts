import { Pool, type PoolClient, type QueryResultRow } from "pg";
import dotenv from "dotenv";

dotenv.config();

const port = Number(process.env.DB_PORT || 5432);

export const postgresPool = new Pool({
  host: process.env.DB_HOST,
  port,
  database: process.env.DB_NAME || "fibercak_cakra",
  user: process.env.DB_USER || "fibercak_cakra_guard",
  password: process.env.DB_PASSWORD,
  max: Number(process.env.DB_POOL_MAX || 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ssl: process.env.DB_SSL === "true" ? { rejectUnauthorized: false } : undefined,
});

export async function pgQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values: unknown[] = [],
) {
  return postgresPool.query<T>(text, values);
}

export async function withPgTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await postgresPool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function closePostgres(): Promise<void> {
  await postgresPool.end();
}
