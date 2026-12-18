import { isUuid } from "@/lib/assessment-store";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { ANSWER_BODY_MAX, refusalResponse, testFail, type StepResult } from "@/lib/test-api";
import { answerQuestion, changeAnswer, type AnswerInput, type AttemptStore, type StepOutcome } from "@/lib/test-attempt";
import { attemptStore } from "@/lib/test-attempt-server";
import { parseWork } from "@/lib/work-payload";
import { parseAnswerEvents } from "@/lib/answer-events";

export async function POST(request: Request, ctx: RouteContext<"/api/account/assessments/[id]/answers">) {
  return handle(request, ctx, (store, parent, id, input) => answerQuestion(store, parent, id, input, Date.now()));
}

export async function PUT(request: Request, ctx: RouteContext<"/api/account/assessments/[id]/answers">) {
  return handle(request, ctx, (store, parent, id, input, body) => changeAnswer(store, parent, id, { ...input, workChanged: body.workChanged === true }, Date.now()));
}

type Body = { questionId?: unknown; response?: unknown; timeMs?: unknown; work?: unknown; events?: unknown; workChanged?: unknown };

async function handle(
  request: Request,
  ctx: RouteContext<"/api/account/assessments/[id]/answers">,
  run: (store: AttemptStore, parent: string, id: string, input: AnswerInput, body: Body) => Promise<StepOutcome>,
) {
  const parent = await parentId(await sessionClient());
  if (!parent) return testFail("signed_out", 401);
  const admin = adminClient();
  if (!admin) return testFail("store_failed", 503);

  const tooBig = () => testFail("work_too_big", 413, { message: "The answer is too big to save." });
  if (Number(request.headers.get("content-length") ?? 0) > ANSWER_BODY_MAX) return tooBig();
  const raw = await readCapped(request, ANSWER_BODY_MAX);
  if (raw === null) return tooBig();
  let body: Body;
  try {
    body = JSON.parse(raw);
  } catch {
    return testFail("bad_json", 400);
  }
  const work = parseWork(body.work);
  if (!work.ok) return testFail(work.error, work.error === "work_too_big" ? 413 : 400, { message: work.message });
  if (work.strokesDropped) console.error("[strokes] left out", work.strokesDropped);

  const { id } = await ctx.params;
  if (!isUuid(id)) return testFail("not_found", 404);
  if (request.signal.aborted) return testFail("store_failed", 503);
  const result = await run(attemptStore(admin), parent, id, {
    questionId: typeof body.questionId === "string" ? body.questionId : "",
    response: typeof body.response === "string" ? body.response : "",
    timeMs: Number(body.timeMs),
    work: { png: work.png, text: work.text, strokes: work.strokes },
    events: parseAnswerEvents(body.events),
  }, body);
  if (!result.ok) return refusalResponse(result);
  return Response.json({ ok: true, step: result.step } satisfies StepResult);
}

async function readCapped(request: Request, max: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}
