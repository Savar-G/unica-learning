import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { DESK_COOKIE, DESK_HOME, deskAccess } from "@/lib/desk";
import { openDesk, sameOrigin } from "@/lib/desk-server";
import { mayaNoticeDue } from "@/lib/maya-notice-server";
import { pinIsSet } from "@/lib/parent-pin-server";
import { parentId, sessionClient } from "@/lib/supabase-auth";
import { sheetHelpCall } from "@/lib/sheet-help-server";
import { isUuid } from "@/lib/workbook-content";

// Opens the child's desk on this device (#301): a form POST from Parent home (`child`) or from a page QR code (`child`,
// `w` the workbook, `p` the page, `from` "qr"). The child is read with the parent's own session, so only their own child opens. The
// desk needs the parent's PIN to leave, so a parent with no PIN sets one first. A desk open for another child stays: it
// switches only after the PIN closes it. A family with Maya open that has not agreed to her notice (#529) reads it first;
// `maya` "later" opens the desk without Maya, and the server then refuses a chat.
export async function POST(request: Request) {
  const to = (path: string) => NextResponse.redirect(new URL(path, request.url), 303);
  if (!sameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) return to("/sign-in");
  // Only this parent's desk counts as open: another parent's cookie on a shared device opens nothing (deskAccess).
  const access = deskAccess((await cookies()).get(DESK_COOKIE)?.value, parent);
  const open = access.state === "open" ? access.lock : null;
  const form = await request.formData().catch(() => null);
  const childId = form?.get("child");
  if (!isUuid(childId)) return to("/account");
  const { data: child } = await db.from("children").select("id, grade").eq("id", childId).maybeSingle();
  if (!child) return to("/account");
  if (open && open.childId !== child.id) return to(DESK_HOME);
  const sheetHelp = form?.get("sheetHelp");
  const [help, pinSet] = await Promise.all([
    isUuid(sheetHelp) ? sheetHelpCall(parent, sheetHelp) : null,
    pinIsSet(parent),
  ]);
  if (sheetHelp != null && help?.child_id !== child.id) return to("/account");

  if (pinSet === null) return to("/account?desk=error");
  if (!pinSet) return to(help ? `/account/pin?desk=1&sheetHelp=${help.id}` : "/account/pin?desk=1");

  const at = new URLSearchParams();
  if (help) {
    at.set("w", help.workbook_id);
    at.set("p", String(help.page_number));
    at.set("q", String(help.question_number));
  } else {
    const workbook = form?.get("w");
    const page = Number(form?.get("p"));
    if (isUuid(workbook)) at.set("w", workbook);
    if (Number.isInteger(page) && page > 0) at.set("p", String(page));
    // A page QR code: the desk opens "Pick from my page" on that page and says how it opened.
    if (at.has("p") && form?.get("from") === "qr") at.set("from", "qr");
  }
  if (!open && form?.get("maya") !== "later" && await mayaNoticeDue(parent, child.grade, child.id)) {
    const resume = help ? `&sheetHelp=${help.id}` : at.size ? `&${at}` : "";
    return to(`/account/maya-notice?child=${child.id}${resume}`);
  }
  const response = to(at.size ? `${DESK_HOME}?${at}` : DESK_HOME);
  openDesk(response, parent, child.id);
  return response;
}
