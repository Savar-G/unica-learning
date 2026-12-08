import { endFactsStep, readFactsStep, startFactsStep, submitFactAnswer, type FactsDeps } from "./facts-step";
import { attemptTokenOf, bodyTooBig, isAttemptId, readBody, readJsonBody, v2Closed, v2Error, v2Json } from "./http";
import type { V2Gate } from "./routes";
import { refuse } from "./service";

/** The warm-up uses the same switch and attempt token or parent session as the placement questions. */
export async function factsRoute(
  request: Request, id: string, action: "read" | "start" | "answer" | "end", gate: V2Gate, deps: () => FactsDeps | null,
): Promise<Response> {
  const access = await gate();
  if (!access.open) return v2Closed();
  if (!isAttemptId(id)) return v2Error(refuse("not_found", "No test was found."));
  const d = deps();
  if (!d) return v2Json({ error: "store_failed", message: "The test cannot be saved right now." }, 503);
  const caller = { attemptId: id, token: attemptTokenOf(request.headers), parentId: access.parentId, ...d };

  if (action === "answer") {
    const body = await readJsonBody(request);
    if (!body.ok) return v2Error(body);
    const { factId, response, browserMs, answerToken } = body.value;
    const answer = await submitFactAnswer({ ...caller, factId, response, browserMs, answerToken });
    return answer.ok ? v2Json(answer.facts) : v2Error(answer);
  }

  if (action !== "read") {
    const body = await readBody(request);
    if (body === null) return v2Error(bodyTooBig());
    if (body !== "") return v2Error(refuse("bad_request", "This request does not take a body."));
  }
  const step = await { read: readFactsStep, start: startFactsStep, end: endFactsStep }[action](caller);
  return step.ok ? v2Json(step.facts) : v2Error(step);
}
