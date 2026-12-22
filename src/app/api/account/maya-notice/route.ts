import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { DESK_COOKIE, deskAccess } from "@/lib/desk";
import { sameOrigin } from "@/lib/desk-server";
import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";
import { serverMayaNotice } from "@/lib/maya-notice-server";
import { pressedAt } from "@/lib/pressed-at";
import { parentId, sessionClient } from "@/lib/supabase-auth";
import { isUuid } from "@/lib/workbook-content";

export function GET() {
  return Response.json({ version: MAYA_NOTICE_VERSION, carriedOver: true }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const at = pressedAt(request);
  const to = (path: string) => NextResponse.redirect(new URL(path, request.url), 303);
  if (!sameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const parent = await parentId(await sessionClient());
  if (!parent) return to("/sign-in");
  if (deskAccess((await cookies()).get(DESK_COOKIE)?.value, parent).state === "open") return NextResponse.json({ ok: false, error: "desk_open" }, { status: 423 });
  const form = await request.formData().catch(() => null);
  const back = new URLSearchParams();
  const child = form?.get("child"), workbook = form?.get("w"), page = Number(form?.get("p"));
  const sheetHelp = form?.get("sheetHelp");
  if (isUuid(sheetHelp)) back.set("sheetHelp", sheetHelp);
  if (isUuid(child)) back.set("child", child);
  if (isUuid(workbook)) back.set("w", workbook);
  if (Number.isInteger(page) && page > 0) back.set("p", String(page));
  if (form?.get("from") === "qr") back.set("from", "qr");
  const notice = serverMayaNotice();
  try {
    if (!notice) throw new Error("no secret key");
    const result = form?.get("parent") === parent ? await notice.accept(parent, parent, form.get("version"), at) : null;
    back.set(result === "saved" ? "saved" : result === "old_version" ? "changed" : "error", "1");
  } catch (error) {
    console.error("[maya notice] save failed", error instanceof Error ? error.message : "unknown");
    back.set("error", "1");
  }
  return to(`/account/maya-notice?${back}`);
}
