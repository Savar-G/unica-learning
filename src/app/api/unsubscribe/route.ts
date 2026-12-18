import { unsubscribe } from "@/lib/reminder-store";
import { adminClient } from "@/lib/supabase-auth";

// External (CASL / RFC 8058): CASL requires unsubscribe links valid for 60 days, and RFC 8058 one-click POST must return 200.

const pageUrl = (request: Request, token: string) => new URL(`/unsubscribe?t=${encodeURIComponent(token)}`, request.url);

export async function POST(request: Request) {
  const url = new URL(request.url);
  const form = request.headers.get("content-type")?.includes("form") ? await request.formData().catch(() => null) : null;
  const token = url.searchParams.get("t") ?? (typeof form?.get("t") === "string" ? String(form.get("t")) : "");
  const admin = adminClient();
  if (!admin) return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  let state: Awaited<ReturnType<typeof unsubscribe>>;
  try {
    state = await unsubscribe(admin, token);
  } catch (e) {
    console.error("[unsubscribe] failed", e instanceof Error ? e.message : e);
    return Response.json({ ok: false, error: "failed" }, { status: 502 });
  }
  if (form?.get("page") === "1") return Response.redirect(pageUrl(request, token), 303);
  return Response.json({ ok: state === "unsubscribed", state }, { status: state === "unsubscribed" ? 200 : 404 });
}

export function GET(request: Request) {
  return Response.redirect(pageUrl(request, new URL(request.url).searchParams.get("t") ?? ""), 303);
}
