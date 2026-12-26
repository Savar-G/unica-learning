import { describe, expect, it } from "vitest";
import { RESERVE_USD } from "@/lib/maya-spend";
import { stoppedCostUsd } from "@/lib/maya-stopped-cost";

const body = (model: string, chars: number, max_tokens?: number) => {
  const empty = JSON.stringify({ model, max_tokens, messages: "" }).length;
  return JSON.stringify({ model, max_tokens, messages: "x".repeat(chars - empty) });
};

describe("the estimate for a request that ended with no cost", () => {
  it("is above the dearest real request of its size and below the money held for it", () => {
    const reply = stoppedCostUsd(body("anthropic/claude-sonnet-5.5", 19_810, 1_500))!;
    const uncachedReply = (8_186 * 2.5 + 759 * 10) / 1_000_000;
    expect(reply).toBeGreaterThan(uncachedReply);
    expect(reply).toBeLessThan(RESERVE_USD.model / 3);
    const review = stoppedCostUsd(body("anthropic/claude-haiku-5.5", 10_410, 1_000))!;
    const dearestReview = 0.00073;
    expect(review).toBeGreaterThan(dearestReview);
    expect(review).toBeLessThan(RESERVE_USD.review / 10);
  });

  it("is unknown for a model with no price here, a picture, or a body it cannot read", () => {
    expect(stoppedCostUsd(body("someone/new-model", 1_000, 1_500))).toBeNull();
    expect(stoppedCostUsd(body("anthropic/claude-sonnet-5.5", 1_000))).toBeNull();
    expect(stoppedCostUsd(JSON.stringify({ model: "anthropic/claude-sonnet-5.5", max_tokens: 1_500, messages: [{ type: "image_url" }] }))).toBeNull();
    expect(stoppedCostUsd("not json")).toBeNull();
    expect(stoppedCostUsd(null)).toBeNull();
    expect(stoppedCostUsd("null")).toBeNull();
  });
});
