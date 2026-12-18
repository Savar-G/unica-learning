import pg from "pg";
import { pgConfig } from "./config.mjs";

export async function withSql(body) {
  const client = new pg.Client(pgConfig());
  await client.connect();
  try {
    return await body(client);
  } finally {
    await client.end();
  }
}
