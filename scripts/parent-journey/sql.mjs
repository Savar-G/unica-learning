// One short connection to the fixture database, for rows PostgREST does not serve (auth.users) and for readbacks.
import pg from "pg";
import { pgConfig } from "./config.mjs";

/** @template T @param {(client: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }) => Promise<T>} body */
export async function withSql(body) {
  const client = new pg.Client(pgConfig());
  await client.connect();
  try {
    return await body(client);
  } finally {
    await client.end();
  }
}
