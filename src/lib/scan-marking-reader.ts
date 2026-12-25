import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database";
import { observationProblem, type Observation } from "@/lib/scan-observation";
import type { EffectiveMark, MarkingStore, ShownPage } from "@/lib/scan-marking";

const PAGES_PER_READ = 60;
const MARKS_PER_READ = 1000;

const record = (v: unknown): Record<string, unknown> => {
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error("marking_shape");
  return v as Record<string, unknown>;
};
const list = (v: unknown): unknown[] => { if (!Array.isArray(v)) throw new Error("marking_shape"); return v; };
const str = (v: unknown): string => { if (typeof v !== "string") throw new Error("marking_shape"); return v; };
export function observation(v: unknown): Observation {
  const r = record(v);
  record(r.identity); list(r.regions); record(r.mastery);
  const candidate = r as unknown as Observation;
  if (observationProblem(candidate)) throw new Error("marking_observation");
  return candidate;
}
export function mark(v: unknown): EffectiveMark {
  const r = record(v), o = observation(r.observation), e = record(r.expected);
  if (JSON.stringify(e.identity) !== JSON.stringify(record(r.observation).identity)) {
    const i = record(e.identity);
    if (i.workbookId !== o.identity.workbookId || i.printedRevision !== o.identity.printedRevision || i.pageId !== o.identity.pageId || i.itemId !== o.identity.itemId) throw new Error("marking_identity");
  }
  return { expected: e as unknown as EffectiveMark["expected"], observation: o,
    originalEvent: r.original_event === null ? null : record(r.original_event) as unknown as EffectiveMark["originalEvent"], eventId: r.event_id === null ? null : str(r.event_id),
    at: str(r.evidence_at), model: r.model === null ? null : str(r.model), prompt: r.prompt === null ? null : str(r.prompt) };
}
type MarkRow = Pick<Database["public"]["Tables"]["scan_marking_items"]["Row"], "id" | "expected" | "observation" | "original_event" | "event_id" | "evidence_at" | "model" | "prompt">;
export type MarkingCommand = (action: string, parent: string | null, photo: string | null, token: string | null, data?: Json) => Promise<unknown>;
export function markingCommand(db: SupabaseClient<Database>): MarkingCommand {
  return async (action, parent, photo, token, data = {}) => {
    const result = await db.rpc("scan_marking_command", { p_action: action, p_parent: parent, p_photo: photo, p_token: token, p_data: data });
    if (result.error) throw new Error("marking_store");
    return result.data;
  };
}
export function scanMarkingReader(db: SupabaseClient<Database>) {
  const command = markingCommand(db);
  async function rows(parent: string, child: string, action: "effective" | "outbox") {
    const result: { id: string; mark: EffectiveMark }[] = [];
    for (let after: string | null = null; ;) {
      const page = list(await command(action, parent, null, null, { child, after }));
      if (!page.length) return result;
      for (const row of page) result.push({ id: str(record(row).id), mark: mark(row) });
      after = str(record(page[page.length - 1]).id);
    }
  }
  async function open(parent: string, child: string) {
    if (typeof await command("revision", parent, null, null, { child }) !== "number") throw new Error("marking_shape");
  }
  async function shown(parent: string, child: string, pages: readonly ShownPage[]) {
    const wanted = pages.flatMap(({ workbookId, printedRevision, pageId }) => workbookId && printedRevision && pageId ? [{ workbookId, printedRevision, pageId }] : []);
    const parts = Array.from({ length: Math.ceil(wanted.length / PAGES_PER_READ) }, (_, i) => wanted.slice(i * PAGES_PER_READ, (i + 1) * PAGES_PER_READ));
    const marks = new Map<string, EffectiveMark>();
    let reads = 0;
    const read = async (part: typeof wanted) => {
      for (let after: string | null = null; ;) {
        const query = db.from("scan_marking_items").select("id,expected,observation,original_event,event_id,evidence_at,model,prompt", { count: "exact" })
          .eq("parent_id", parent).eq("child_id", child).in("workbook_id", [...new Set(part.map((p) => p.workbookId))])
          .in("printed_revision", [...new Set(part.map((p) => p.printedRevision))]).in("page_id", [...new Set(part.map((p) => p.pageId))]);
        const page: { data: MarkRow[] | null; count: number | null; error: unknown } = await (after ? query.gt("id", after) : query).order("id").limit(MARKS_PER_READ).retry(false);
        reads++;
        if (page.error || !page.data || page.count === null || (!page.data.length && page.count > 0)) throw new Error("marking_store");
        for (const row of page.data) marks.set(row.id, mark(row));
        if (page.data.length >= page.count) return;
        after = page.data[page.data.length - 1].id;
      }
    };
    await Promise.all([open(parent, child), ...parts.map(read)]);
    if (reads > 1) await open(parent, child);
    return [...marks.values()];
  }
  return {
    rows,
    effective: (async (parent: string, child: string, pages?: readonly ShownPage[]) => pages ? shown(parent, child, pages) : (await rows(parent, child, "effective")).map((r) => r.mark)) satisfies MarkingStore["effective"],
  };
}
