import { afterEach, expect, it, vi } from "vitest";
import { olderReportNote, readOlderReport } from "./older-report";

const LOWER = { attemptId: "newest", levelId: "level-2", levelName: "2", live: false };
afterEach(() => { vi.restoreAllMocks(); });

it("is older only when another test is the newest and starts below the levels sold", async () => {
  expect(await readOlderReport(async () => LOWER, "older")).toEqual(LOWER);
  expect(await readOlderReport(async () => LOWER, "newest")).toBeNull();
  expect(await readOlderReport(async () => null, "older")).toBeNull();
});

it("is unread, with no note, when the newest test cannot be read", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await readOlderReport(async () => { throw new Error("down"); }, "older")).toBe("unread");
  expect(logged).toHaveBeenCalled();
  expect(olderReportNote("unread", "Leah")).toBeNull();
  expect(olderReportNote(null, "Leah")).toBeNull();
});

it("says what is newer and that nothing can be ordered, and never names the waitlist", () => {
  const note = olderReportNote(LOWER, "Leah");
  expect(note).toEqual({
    text: "This is an older result. Leah's newest test starts at Level 2. Level 2 workbooks aren't ready yet, so there's nothing to order right now.",
    link: { href: "/account/report/newest", label: "See Leah's newest report" },
  });
  expect(note?.text).not.toContain("waitlist");
  expect(olderReportNote(LOWER, null)?.text).toContain("Your child's newest test");
  expect(olderReportNote({ ...LOWER, live: true }, "Leah")?.text).toBe("This is an older result. Leah's newest test starts at Level 2.");
});
