import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";

type Row = Record<string, unknown>;
/** Made-up rows by table. A table named in `fail` answers with a database error. */
export interface LowerTables { tables: Record<string, Row[]>; fail?: string[]; reads?: string[] }

/** The reads lower-placement and lower-book make, over made-up rows, with the filters, order and limit applied. */
export function lowerTablesClient(state: LowerTables) {
  return { from(table: string) {
    state.reads?.push(table);
    let rows = [...(state.tables[table] ?? [])];
    const orders: { column: string; up: boolean }[] = [];
    let most = Infinity;
    const answer = () => {
      if (state.fail?.includes(table)) return { data: null, error: { message: `${table} is down` } };
      rows.sort((a, b) => {
        for (const { column, up } of orders) {
          const [x, y] = [a[column], b[column]] as (string | null)[];
          if (x === y) continue;
          if (x === null) return 1;
          if (y === null) return -1;
          return (x < y ? -1 : 1) * (up ? 1 : -1);
        }
        return 0;
      });
      return { data: rows.slice(0, most), error: null };
    };
    const query = {
      select: () => query,
      eq(column: string, value: unknown) { rows = rows.filter((row) => row[column] === value); return query; },
      not(column: string, _is: "is", value: null) { rows = rows.filter((row) => (row[column] ?? null) !== value); return query; },
      is(column: string, value: null) { rows = rows.filter((row) => (row[column] ?? null) === value); return query; },
      gte(column: string, value: string) { rows = rows.filter((row) => String(row[column]) >= value); return query; },
      range(from: number, to: number) { rows = rows.slice(from, to + 1); return query; },
      order(column: string, o: { ascending?: boolean } = {}) { orders.push({ column, up: o.ascending !== false }); return query; },
      limit(n: number) { most = n; return query; },
      abortSignal: () => query,
      async maybeSingle() { const { data, error } = answer(); return { data: data?.[0] ?? null, error }; },
      then: (done: (value: ReturnType<typeof answer>) => unknown, failed?: (reason: unknown) => unknown) => Promise.resolve(answer()).then(done, failed),
    };
    return query;
  } } as unknown as SupabaseClient<Database>;
}

/** One test of a child: finished at `at` with a start such as "2-7", or with another status and no result. */
export const testOf = (childId: string, start: string | null, at: string | null, over: Row = {}): Row => ({
  id: `attempt-${start}-${at}`, child_id: childId, status: "completed", completed_at: at,
  result: { status: start ? "placed" : "clear", start: start ? { levelId: `level-${start.split("-")[0]}`, topicId: start } : null }, ...over,
});
export const FROZEN_LEVELS = [{ id: "level-2", status: "draft" }, { id: "level-3", status: "live" }];
