// The handlers behind /api/assessment-v2/attempts/[id]/report (UNI-345), with the gate, the session and the deps passed
// in so they are tested without Next. POST sends the report (report-send.ts) and, on the link path, answers the report
// built from the values it recorded; GET is the token view of the report before any account (the latest recorded send). The token rides in the Authorization header, never in the address; no response holds it, the address or
// the flags.
import { verifyAttemptToken } from "./token";
import type { V2TokenReportLoad } from "@/lib/assessment-v2-report/server";
import { attemptTokenOf, isAttemptId, parseJsonBody, readBody, v2Closed, v2Error, v2Json } from "./http";
import { sendAttemptReport, type ReportSendDeps, type ReportSession } from "./report-send";
import type { V2Gate } from "./routes";

const notFound = () => v2Json({ error: "not_found", message: "No test was found." }, 404);
const unavailable = () => v2Json({ error: "store_failed", message: "The report cannot be sent right now." }, 503);

export async function sendReportRoute(
  request: Request,
  id: string,
  gate: V2Gate,
  session: () => Promise<ReportSession>,
  deps: () => ReportSendDeps | null,
  origin: (request: Request) => string,
): Promise<Response> {
  if (!(await gate()).open) return v2Closed();
  if (!isAttemptId(id)) return notFound();
  const raw = await readBody(request);
  const body = raw === null ? { ok: false as const, code: "bad_request" as const, status: 413, message: "The request is too big." } : parseJsonBody(raw);
  if (!body.ok) return v2Error(body);
  const d = deps();
  if (!d) return unavailable();
  const sent = await sendAttemptReport({ attemptId: id, token: attemptTokenOf(request.headers), session: await session(), body: body.value, origin: origin(request), ...d });
  if (!sent.ok) return v2Json({ error: sent.code, message: sent.message }, sent.status);
  const delivery = sent.email === "sending" ? { email: sent.email, deliveryId: sent.deliveryId } : { email: sent.email };
  return v2Json(sent.path === "account"
    ? { path: sent.path, attemptId: sent.attemptId, reportPath: sent.reportPath, ...delivery }
    : { path: sent.path, attemptId: sent.attemptId, view: sent.view, ...delivery });
}

/** The token view: the report while the test is unsaved with an open pending claim; `saved` once an account holds it. */
export async function readTokenReportRoute(request: Request, id: string, gate: V2Gate, load: (attemptId: string, token: string | null) => Promise<V2TokenReportLoad>): Promise<Response> {
  if (!(await gate()).open) return v2Closed();
  if (!isAttemptId(id)) return notFound();
  const loaded = await load(id, attemptTokenOf(request.headers));
  if (loaded.status === "found") return v2Json({ status: "found", view: loaded.view });
  if (loaded.status === "needs_send") return v2Json({ status: "needs_send", message: "Send the email again to open the report." });
  if (loaded.status === "saved") return v2Json({ status: "saved", message: "This report is saved to an account. Sign in to see it." });
  if (loaded.status === "unavailable") return v2Json({ error: "store_failed", message: "The report cannot be shown right now." }, 503);
  return notFound();
}

/** Delivery status is separate from the report view so a signed-in claim can still close the token view immediately. */
export async function reportDeliveryRoute(request: Request, id: string, deliveryId: string, gate: V2Gate, deps: () => Pick<ReportSendDeps, "claimStore" | "deliveryStore"> | null): Promise<Response> {
  if (!(await gate()).open) return v2Closed();
  if (!isAttemptId(id) || !isAttemptId(deliveryId)) return notFound();
  const token = attemptTokenOf(request.headers);
  if (!token) return notFound();
  const d = deps();
  if (!d) return unavailable();
  const attempt = await d.claimStore.readAttempt(id);
  if (!attempt || !verifyAttemptToken(token, attempt.accessTokenHash)) return notFound();
  const email = await d.deliveryStore.read(id, deliveryId);
  return email ? v2Json({ email }) : notFound();
}
