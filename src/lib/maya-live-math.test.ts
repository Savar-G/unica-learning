import { describe, expect, it } from "vitest";
import type { AiClient } from "./ai-client";
import { liveMathReviewer, readLiveMath, type LiveCheck } from "./maya-live-math";

const OWED = [{ id: "1.0", said: "Seven plus nine is fifteen.", truth: "7 + 9 is 16." }, { id: "1.1", said: "Eight plus eight is seventeen.", truth: "8 + 8 is 16." }];
const CHECK: LiveCheck = { question: "27 + 39 = ?", answer: { value: { type: "number", value: 66 } } as unknown as LiveCheck["answer"], steps: [], easier: null, talk: [], before: [], sentence: "", owed: OWED };
const review = (sentence: string, reply: unknown) => liveMathReviewer({ model: "check", json: async () => reply } as unknown as AiClient).review({ ...CHECK, sentence }, new AbortController().signal);
const FIXED = { verdict: "true", reason: "all true", corrects: ["1.0"] };

describe("what the checker says a sentence puts right", () => {
  it("keeps only the ids of mistakes that are open", () => {
    expect(readLiveMath({ ...FIXED, corrects: ["1.0", "9.9", 3] }, OWED)).toEqual({ verdict: "true", reason: "all true", corrects: ["1.0"] });
    expect(readLiveMath({ ...FIXED, corrects: ["1.0", "1.1"] }, OWED).corrects).toEqual(["1.0"]);
    expect(readLiveMath({ ...FIXED, corrects: [] }, OWED)).toEqual({ verdict: "true", reason: "all true" });
    expect(readLiveMath(FIXED)).not.toHaveProperty("corrects");
    expect(readLiveMath({ ...FIXED, corrects: "1.0" }, OWED)).not.toHaveProperty("corrects");
  });

  it.each(["false", "unsure"])("lets a sentence that is %s put nothing right", (verdict) => {
    expect(readLiveMath({ ...FIXED, verdict }, OWED)).not.toHaveProperty("corrects");
  });

  it("takes a said result, and never a question or a sentence that was cut off", async () => {
    expect(await review("Actually, seven plus nine is sixteen.", FIXED)).toMatchObject({ corrects: ["1.0"] });
    for (const line of ["Is seven plus nine sixteen?", "Actually, seven plus…"]) expect(await review(line, FIXED), line).not.toHaveProperty("corrects");
  });
});
