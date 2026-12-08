// The handler behind POST /api/assessment-v2/attempts/[id]/resume-link ("email me a link to finish later"), with the
// gate, the deps, the link origin and the delivery seam passed in so it is tested without Next. The body is `{ email }`
// and nothing else; the response never holds the token or the address.
import type { EmailMessage, SendResult } from "@/lib/email-delivery";
import { attemptTokenOf, isAttemptId, parseJsonBody, readBody, v2Closed, v2Error, v2Json } from "./http";
import { sendResumeLinkEmail } from "./resume-email";
import type { V2Deps, V2Gate } from "./routes";

export async function resumeLinkRoute(
  request: Request,
  id: string,
  gate: V2Gate,
  deps: V2Deps,
  { origin, send }: { origin: (request: Request) => string; send?: (message: EmailMessage) => Promise<SendResult> },
): Promise<Response> {
  if (!(await gate()).open) return v2Closed();
  if (!isAttemptId(id)) return v2Json({ error: "not_found", message: "No test was found." }, 404);
  const raw = await readBody(request);
  if (raw === null) return v2Json({ error: "bad_request", message: "The request is too big." }, 413);
  const body = parseJsonBody(raw);
  if (!body.ok) return v2Error(body);
  const extra = Object.keys(body.value).filter((key) => key !== "email");
  if (extra.length > 0) return v2Json({ error: "bad_request", message: `Unknown field: ${extra.join(", ")}.` }, 400);
  const d = deps();
  if (!d) return v2Json({ error: "store_failed", message: "The test cannot be saved right now." }, 503);
  const sent = await sendResumeLinkEmail({ attemptId: id, token: attemptTokenOf(request.headers), email: body.value.email, origin: origin(request), store: d.store, now: d.now, send });
  return sent.ok ? v2Json({ ok: true, resumeUntil: sent.resumeUntil }) : v2Error(sent);
}
