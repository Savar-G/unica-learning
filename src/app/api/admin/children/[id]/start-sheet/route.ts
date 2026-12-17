import { setStartSheet } from "@/lib/admin-workbook-controls";
import { controlRoute } from "@/lib/admin-workbook-controls-server";

// UNI-407: "Set start sheet" on the admin child page, for a test family's child only. Body { levelId, topicId }. Writes
// the child's start (the first sheet of the topic in the level's live snapshot) with no assessment attempt, and its
// audit entry, in one database transaction. A real family is refused by the database. Answers
// { ok: true, already, line } or { ok: false, line } (400, 404, 409, 503). Admins only: everyone else gets 404.
export async function POST(request: Request, ctx: RouteContext<"/api/admin/children/[id]/start-sheet">) {
  const { id } = await ctx.params;
  return controlRoute(request, (store, body, actor) => setStartSheet(store, id, body, actor));
}
