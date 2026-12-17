import { describe, expect, it } from "vitest";
import corpus from "./__fixtures__/tutor-corpus-20261114.json";
import { checkTutorSay } from "./tutor";

describe("the accepted real sentences of 2026-11-14 still pass the math checks", () => {
  const rows = corpus as { question: string; sentence: string }[];
  it("has the corpus", () => expect(rows.length).toBeGreaterThan(300));
  it("refuses none of them", () => {
    const refused = rows.filter(({ question, sentence }) => !checkTutorSay(sentence, { stance: "none", op: question.includes("+") ? "add" : "subtract" }).ok);
    expect(refused).toEqual([]);
  });
});
