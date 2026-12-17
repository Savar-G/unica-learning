import { afterEach, expect, it, vi } from "vitest";
import { olderReportNote, readOlderReport } from "./older-report";

const LOWER = { attemptId: "newest", levelId: "level-2", levelName: "2", live: false };
afterEach(() => { vi.restoreAllMocks(); });

it("is older only when another test is the newest and starts below the levels sold", async () => {
  expect(await readOlderReport(async () => LOWER, "older")).toEqual(LOWER);
  expect(await readOlderReport(async () => LOWER, "newest")).toBeNull();
  expect(await readOlderReport(async () => null, "older")).toBeNull();
});

it("tries a failed read once more, and changes nothing when that one works", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const newest = vi.fn<() => Promise<null>>().mockRejectedValueOnce(new Error("down")).mockResolvedValue(null);
  expect(await readOlderReport(newest, "older")).toBeNull();
  expect(newest).toHaveBeenCalledTimes(2);
  expect(logged).not.toHaveBeenCalled();
});

it("is unread after two failures, logs no family details and asks for a reload", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const newest = vi.fn(async () => { throw new Error("child-1 of parent@example.test"); });
  expect(await readOlderReport(newest, "older")).toBe("unread");
  expect(newest).toHaveBeenCalledTimes(2);
  expect(logged.mock.calls).toEqual([["[report] newest placement could not be read after two tries"]]);
  expect(olderReportNote("unread", "Leah")).toEqual({ text: "We couldn't load the next step. Please reload the page.", link: null });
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
