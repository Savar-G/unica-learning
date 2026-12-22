import { describe, expect, it } from "vitest";
import { liveSession } from "@/lib/maya-live";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { createTextSession } from "@/lib/maya-text";

const model = { id: "idle", promptVersion: "none", output: 3 as const, propose: async () => { throw new Error("not asked"); } };
async function board(problem: "add-27-39" | "subtract-52-28") {
  let now = 1;
  const options = { callId: "44444444-4444-4444-8444-444444444444", package: SAMPLE_PACKAGES[problem], model, clock: () => (now += 500), runner: "text" as const, tutor: true, childName: null, grade: 3 };
  const live = liveSession({ ...options, resume: await createTextSession(options).saved(), checker: null });
  await live.start();
  live.hear("Can you show me?");
  return { live, draws: (line: string) => live.say(line).board.flatMap((b) => (b.commands as Record<string, unknown>[]).map((c) => c.text ?? ("value" in c ? `${(c.target as { column?: string }).column}=${c.value}` : c.op))) };
}

describe("drawing what Maya says in her own words", () => {
  it("writes an addition as she works it", async () => {
    const { draws } = await board("add-27-39");
    expect(draws("In the ones, seven plus nine is sixteen, so write six and carry one ten.")).toEqual(["7 + 9 = 16", "ones=6", "regroup"]);
    expect(draws("Then in the tens, one plus two plus three is six, so write six.")).toEqual(["1 + 2 + 3 = 6", "tens=6"]);
    expect(draws("That makes sixty-six.")).toEqual([]);
  });

  it("writes a subtraction one thought at a time", async () => {
    const { draws } = await board("subtract-52-28");
    expect(draws("Two is less than eight, so we borrow one ten.")).toEqual(["regroup"]);
    expect(draws("Twelve minus eight is four.")).toEqual(["12 − 8 = 4"]);
    expect(draws("So write four in the ones.")).toEqual(["ones=4"]);
    expect(draws("Four tens minus two tens is two tens.")).toEqual(["4 − 2 = 2"]);
  });

  it.each(["What is seven plus nine?", "If you carry one ten, what goes there?", "Don't write six yet.", "Seven and nine are the ones.", "Is it sixteen?"])("draws nothing for: %s", async (line) => {
    expect((await board("add-27-39")).draws(line)).toEqual([]);
  });
});
