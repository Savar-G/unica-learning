import type { LivekitTextSession } from "@/lib/maya-livekit-text";
import type { TextOutput, TextSession } from "@/lib/maya-text";
import type { MayaTrace } from "@/lib/maya-trace";

export interface TextRun {
  text: TextSession;
  lines: () => AsyncIterable<string>;
  livekit: ((text: TextSession) => Promise<LivekitTextSession>) | null;
  advance: (ms: number) => void;
  echoChild: boolean;
  log: (line: string) => void;
  debug: (line: string) => void;
  writeTrace: (trace: MayaTrace) => void;
}

export const LINE_MS = 4_000;

const raw = (e: unknown) => (e instanceof Error ? (e.stack ?? e.message) : String(e));

export async function runTextSession(run: TextRun): Promise<{ trace: MayaTrace; error: unknown }> {
  const { text, log } = run;
  const show = (out: TextOutput) => {
    for (const s of out.say) log(`Maya: ${s}`);
    for (const b of out.board) log(`  [board ${b.transactionId}] ${b.commands.map((c) => JSON.stringify(c)).join(" ")}`);
    if (out.ended) {
      log(`-- call ended: ${JSON.stringify(out.ended)}`);
      if (out.safetyMessage) log(`-- on screen: ${out.safetyMessage}`);
    }
  };

  let lk: LivekitTextSession | null = null;
  let error: unknown = null;
  let detail = "the input ended before the call ended";
  let quit = false;
  try {
    lk = run.livekit ? await run.livekit(text) : null;
    show(lk ? (await lk.open()).output : await text.start());
    for await (const raw of run.lines()) {
      if (text.ended) break;
      const line = raw.replace(/#.*$/, "").trim();
      if (!line) continue;
      if (line === "/quit") {
        quit = true;
        break;
      }
      run.advance(LINE_MS);
      const wait = /^\/wait\s+(\d+)$/.exec(line);
      const write = /^\/write\s+(start|done)$/.exec(line);
      if (wait) {
        run.advance(Number(wait[1]) * 1000);
        show(await text.tick());
      } else if (write) {
        show(await text.writing(write[1] === "start" ? "started" : "done"));
      } else {
        if (run.echoChild) log(`Child: ${line}`);
        show(lk ? (await lk.say(line)).output : await text.child(line));
      }
    }
  } catch (e) {
    error = e;
    detail = "the run failed";
    log("-- the run failed (details in the error output)");
    run.debug(`the run failed: ${raw(e)}`);
  }
  try {
    await lk?.close();
  } catch (e) {
    if (error === null) detail = "LiveKit did not close";
    error ??= e;
    log("-- LiveKit did not close (details in the error output)");
    run.debug(`LiveKit did not close: ${raw(e)}`);
  }
  const trace = await text.finish(quit && error === null ? { reason: "child_stopped" } : { detail, failed: error !== null });
  if (!error && trace.outcome?.reason === "technical_issue") log("-- call ended: the input ended first (technical_issue)");
  try {
    run.writeTrace(trace);
  } catch (e) {
    error ??= e;
    log("-- the trace was not written (details in the error output)");
    run.debug(`the trace was not written: ${raw(e)}`);
  }
  return { trace, error };
}
