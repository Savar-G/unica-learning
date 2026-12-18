import { appendChatInk, readChatInk } from "@/lib/maya-chat-server";
import { deskChatContext } from "@/lib/desk-chat-request";
import { isUuid } from "@/lib/workbook-content";
import { MAX_INK_TEXT } from "@/lib/maya-call";

const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
const MAX_BODY = MAX_INK_TEXT + 200;

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
  if (!isUuid(id)) return json({ error: "invalid" }, 400);
  try {
    const gate = await deskChatContext(request, { sameSite: true });
    if (!gate.ok) return json({ error: gate.error }, gate.status);
    const read = await readChatInk(gate.ctx, id);
    if (read.ok) return json({ events: read.events });
    return json({ error: read.error }, read.error === "not_this_desk" ? 403 : 404);
  } catch (error) {
    console.error("[desk chat board] read failed", error instanceof Error ? error.message : "unknown");
    return json({ error: "unavailable" }, 503);
  }
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({ error: "forbidden" }, 403);
  if (Number(request.headers.get("content-length")) > MAX_BODY) return json({ error: "invalid" }, 400);
  const body = await request.text();
  if (body.length > MAX_BODY) return json({ error: "invalid" }, 400);
  let save: { id?: unknown; from?: unknown; events?: unknown };
  try { save = JSON.parse(body); } catch { return json({ error: "invalid" }, 400); }
  if (!save || !isUuid(save.id)) return json({ error: "invalid" }, 400);
  try {
    const gate = await deskChatContext(request);
    if (!gate.ok) return json({ error: gate.error }, gate.status);
    const appended = await appendChatInk(gate.ctx, save.id, save.from, save.events);
    if (appended.ok) return json({ held: appended.held });
    const status = { invalid_input: 400, not_found: 404, not_this_desk: 403, busy: 429, gap: 409, closed: 410 }[appended.error];
    return json({ error: appended.error === "invalid_input" ? "invalid" : appended.error, held: appended.held }, status);
  } catch (error) {
    console.error("[desk chat board] request failed", error instanceof Error ? error.message : "unknown");
    return json({ error: "unavailable" }, 503);
  }
}
