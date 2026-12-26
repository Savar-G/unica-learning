import { adminSession } from "@/lib/admin-store";
import { findUnknownKeysDeep } from "@/lib/input-validation";
import { PROBLEM_AREAS } from "@/lib/problems";
import { reportProblem } from "@/lib/problems-server";

const words = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

export async function POST(request: Request) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response("Unsupported media type", { status: 415 });
  const body = await request.json().catch(() => null) as { title?: unknown; what?: unknown; area?: unknown } | null;
  if (findUnknownKeysDeep(body, { title: "primitive", what: "primitive", area: "primitive" }).length) return Response.json({ ok: false, message: "That did not work. Refresh this page and try again." }, { status: 400 });
  const title = words(body?.title, 160), area = PROBLEM_AREAS.find((a) => a === body?.area);
  if (!title) return Response.json({ ok: false, message: "Say what is broken." }, { status: 400 });
  if (!area) return Response.json({ ok: false, message: "Choose where it happened." }, { status: 400 });
  try {
    return Response.json({ ok: true, id: await reportProblem(admin, { title, what: words(body?.what, 2000) || null, area }) });
  } catch {
    return Response.json({ ok: false, message: "Your report did not save. Try again." }, { status: 503 });
  }
}
