import { describe, expect, it } from "vitest";
import { referrerHeaders, referrerPolicyFor, sourceMatches } from "@/lib/referrer-policy";

// Pages whose address can hold a token send no full referrer (D-126); the v2 test sends none at all (UNI-321 S2).
describe("Referrer-Policy", () => {
  it.each([
    ["/start/resume?attempt=11111111-2222-4333-8444-555555555555&token=SECRET", "no-referrer"],
    ["/start/resume", "no-referrer"],
    ["/start/test", "no-referrer"],
    // UNI-345 review finding 1: the save page posts to an Origin-checked route, so it keeps Origin on its own posts.
    ["/start/save", "same-origin"],
    ["/start/save/x", "no-referrer"],
    ["/start", null],
    ["/", null],
    ["/account/report/abc", "strict-origin"],
    ["/account", "strict-origin"],
    ["/sign-in/link?t=SECRET", "strict-origin"],
    ["/unsubscribe?t=SECRET", "strict-origin"],
    ["/thank-you?session_id=cs_1", "strict-origin"],
  ])("%s gets %s", (path, policy) => {
    expect(referrerPolicyFor(path)).toBe(policy);
  });

  it("matches sources as Next does for a fixed path, :path* and :path+", () => {
    expect(sourceMatches("/start/:path+", "/start")).toBe(false);
    expect(sourceMatches("/start/:path+", "/start/")).toBe(false);
    expect(sourceMatches("/start/:path+", "/start/a/b")).toBe(true);
    expect(sourceMatches("/account/:path*", "/account")).toBe(true);
    expect(sourceMatches("/account/:path*", "/accounts")).toBe(false);
    expect(sourceMatches("/unsubscribe", "/unsubscribe/x")).toBe(false);
  });

  it("is what next.config.ts serves: one Referrer-Policy header per source", () => {
    expect(referrerHeaders().every((h) => h.headers.length === 1 && h.headers[0].key === "Referrer-Policy")).toBe(true);
    expect(referrerHeaders().map((h) => h.source)).toContain("/start/:path+");
  });
});
