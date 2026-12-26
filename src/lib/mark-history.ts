import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { EffectiveMark } from "@/lib/scan-marking";
import { mark, markingCommand } from "@/lib/scan-marking-reader";
import { isUuid } from "@/lib/uuid";

// External (PostgREST): the effective RPC returns one jsonb value with SQL LIMIT 100, independent of the table row cap.
const RPC_LIMIT = 100;
const PAGE = 1000;
const ZERO = "00000000-0000-0000-0000-000000000000";
const BOUNDS = [
  "40000000-0000-0000-0000-000000000000",
  "80000000-0000-0000-0000-000000000000",
  "c0000000-0000-0000-0000-000000000000",
  undefined,
];

export async function readMarkHistory(
  db: SupabaseClient<Database>, parent: string, child: string,
  options: { revision?: number; retryPending?: boolean } = {},
): Promise<EffectiveMark[] | null> {
  const command = markingCommand(db);
  const probe = await command("effective", parent, null, null, { child, after: null });
  if (!Array.isArray(probe) || probe.length > RPC_LIMIT) throw new Error("marking_shape");
  let last = "";
  const small = probe.map((row: unknown) => {
    if (!row || typeof row !== "object" || !("id" in row) || typeof row.id !== "string" || row.id <= last ||
        ("parent_id" in row && row.parent_id !== parent) || ("child_id" in row && row.child_id !== child)) throw new Error("marking_shape");
    last = row.id;
    return mark(row);
  });
  if (small.length < RPC_LIMIT) return small;

  const version = () => command("revision", parent, null, null, { child });
  const before = options.revision ?? await version();
  if (typeof before !== "number" || !Number.isSafeInteger(before) || before < 0) throw new Error("marking_revision_shape");
  const pendingChanged = async () => {
    if (!options.retryPending || await version() !== before) return null;
    return readMarkHistory(db, parent, child, { revision: before });
  };
  const controller = new AbortController();
  function table() {
    if (controller.signal.aborted) throw new Error("marking_store");
    return db.from("scan_marking_items");
  }
  async function page(after: string, through?: string) {
    let query = table()
      .select("id,parent_id,child_id,expected,observation,original_event,event_id,evidence_at,model,prompt", { count: "exact" })
      .eq("parent_id", parent).eq("child_id", child).gt("id", after);
    if (through) query = query.lte("id", through);
    const { data, error, count } = await query.order("id").limit(PAGE).abortSignal(controller.signal).retry(false);
    if (error) throw new Error("marking_store");
    if (!Array.isArray(data) || data.length > PAGE || count === null || !Number.isSafeInteger(count) ||
        count < data.length || (count > 0 && !data.length)) throw new Error("marking_shape");
    const items = [];
    for (const row of data) {
      if (!row || row.parent_id !== parent || row.child_id !== child || !isUuid(row.id) || row.id !== row.id.toLowerCase() ||
          row.id <= after || (through && row.id > through)) throw new Error("marking_shape");
      items.push({ id: row.id, item: mark(row) });
      after = row.id;
    }
    return { items, count, after };
  }

  try {
    const first = await page(ZERO);
    const rows = first.items, total = first.count, size = rows.length;
    if (total < RPC_LIMIT) throw new Error("marking_shape");
    if (size < total) {
      let remaining = total - size;
      const bounds = remaining <= size ? [undefined] : BOUNDS;
      const tails = await Promise.all(bounds.map(async (through, index) => {
        const lower = bounds[index - 1] ?? ZERO;
        let after = first.after > lower ? first.after : lower;
        const tail: typeof rows = [];
        while (!through || after < through) {
          const next = await page(after, through);
          if (next.count > total) throw new Error("marking_shape");
          remaining -= next.items.length;
          if (remaining < 0) return null;
          tail.push(...next.items);
          if (next.count === next.items.length) break;
          after = next.after;
        }
        return tail;
      }));
      for (const tail of tails) {
        if (!tail) return pendingChanged();
        for (const row of tail) rows.push(row);
      }
      if (rows.length !== total) return pendingChanged();

      // External (scan_marking_automatic_command): exhausted attempts increment only the pending item's result_version.
      const pending = rows.filter(({ item }) => item.observation.state === "pending");
      for (let offset = 0; offset < pending.length; offset += size) {
        const { data, error, count } = await table().select("id,result_version", { count: "exact" })
          .eq("parent_id", parent).eq("child_id", child).gt("id", ZERO).eq("observation->>state", "pending")
          .order("id").range(offset, offset + size - 1).abortSignal(controller.signal).retry(false);
        if (error) throw new Error("marking_store");
        if (count === null || !Number.isSafeInteger(count) || !Array.isArray(data)) throw new Error("marking_shape");
        if (count !== pending.length) return pendingChanged();
        if (data.length !== Math.min(size, pending.length - offset)) throw new Error("marking_shape");
        if (data.some((row, i) => row.id !== pending[offset + i].id || row.result_version !== pending[offset + i].item.observation.resultVersion)) return pendingChanged();
      }
    }

    // External (scan_marking_automatic_command): claims can insert rows behind a cursor without advancing the revision.
    const [after, final] = await Promise.all([
      version(),
      size === total ? null : table().select("id", { head: true, count: "exact" })
        .eq("parent_id", parent).eq("child_id", child).gt("id", ZERO).abortSignal(controller.signal).retry(false),
    ]);
    if (final && (final.error || !Number.isSafeInteger(final.count))) throw new Error("marking_store");
    if (after !== before) return null;
    if (final && final.count !== total) return pendingChanged();
    return rows.map(({ item }) => item);
  } finally {
    controller.abort();
  }
}
