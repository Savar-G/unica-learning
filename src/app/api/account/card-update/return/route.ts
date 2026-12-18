import { finishCardUpdate, type CardUpdateFinish } from "@/lib/billing";
import { liveCardUpdates } from "@/lib/billing-server";
import { planManagementAccess } from "@/lib/parent-dashboard-access";
import { ACCOUNT_PATH, cardUpdateReturn, type CardNotice } from "@/lib/parent-shell";
import { parentId, sessionClient } from "@/lib/supabase-auth";

const NOTICE: Record<CardUpdateFinish, CardNotice | null> = { updated: "updated", stale: null, unconfirmed: "unconfirmed", incomplete: "unchanged", not_found: "failed", failed: "failed" };

export const maxDuration = 60;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const to = (path: string) => Response.redirect(new URL(path, url.origin), 303);
  const parent = await parentId(await sessionClient());
  if (!parent) return to(`/sign-in?next=${encodeURIComponent(url.pathname + url.search)}`);
  if (!(await planManagementAccess(parent))) return to("/account");
  const session = url.searchParams.get("session_id");
  const seams = liveCardUpdates();
  const result: CardUpdateFinish = session && cardUpdateReturn(session) && seams ? await finishCardUpdate(parent, session, seams) : "failed";
  if (result === "unconfirmed") return to(`${ACCOUNT_PATH}?card=unconfirmed&retryCard=${session}`);
  const notice = NOTICE[result];
  return to(notice ? `${ACCOUNT_PATH}?card=${notice}` : ACCOUNT_PATH);
}
