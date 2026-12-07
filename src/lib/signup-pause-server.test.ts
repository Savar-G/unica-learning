import { expect, it } from "vitest";
import { signupPauseAt, signupPauseCutoff } from "./signup-pause-server";

it("classifies the cutoff itself as paused and the immediately older parent as open", () => {
  const cutoff = signupPauseCutoff({ SIGNUP_PAUSE_FROM: "2026-12-07T20:00:00Z" });
  expect(signupPauseAt(cutoff, "2026-12-07T19:59:59.999999+00:00")).toBe("open");
  expect(signupPauseAt(cutoff, "2026-12-07T20:00:00.000001+00:00")).toBe("paused");
  expect(signupPauseAt(signupPauseCutoff({}), "")).toBe("open");
});

it.each(["2026-02-30T20:00:00Z", "2026-12-07T20:00:00", "2026-12-07T20:00:00-08:00", "on"])("refuses a malformed or non-UTC cutoff: %s", (value) => {
  expect(signupPauseAt(signupPauseCutoff({ SIGNUP_PAUSE_FROM: value }), "2026-12-07T20:00:01Z")).toBe("unavailable");
});
