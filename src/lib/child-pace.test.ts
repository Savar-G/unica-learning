import { describe, expect, it } from "vitest";
import { cleanPaceBody, paceChoiceOpen, paceChoiceState, savedChoiceFor } from "./child-pace";
import { PACE_CHOICE_COPY } from "./child-pace-copy";

const inputs = (over: Partial<Parameters<typeof paceChoiceState>[0]> = {}) => ({ levelName: "7", lastBook: 1, lastPagesPerDay: 8, saved: { choice: null, book: null }, ...over });

describe("the pages-a-day choice a parent sees", () => {
  it("is for the book after the last planned one, and starts on keep as is", () => {
    const state = paceChoiceState(inputs())!;
    expect(state).toMatchObject({ book: 2, current: 8, selected: "keep", saved: false });
    expect(Object.values(state.options).map((o) => [o.choice, o.pagesPerDay, o.outcome])).toEqual([["more", 10, "more"], ["fewer", 6, "fewer"], ["keep", 8, "kept"]]);
  });

  it("shows the saved choice only for the book it was made for", () => {
    const row = { choice: "fewer", book: 2 };
    expect(paceChoiceState(inputs({ saved: row }))).toMatchObject({ selected: "fewer", saved: true });
    expect(paceChoiceState(inputs({ lastBook: 2, lastPagesPerDay: 6, saved: row }))).toMatchObject({ book: 3, selected: "keep", saved: false });
    expect(savedChoiceFor({ next_pace_choice: "fewer", next_pace_book: 2 }, 2)).toBe("fewer");
    expect(savedChoiceFor({ next_pace_choice: "fewer", next_pace_book: 2 }, 3)).toBe("keep");
    expect(savedChoiceFor({ next_pace_choice: null, next_pace_book: null }, 2)).toBe("keep");
  });

  it("offers Level 1 a choice from its confirmed pace of 9 pages a day", () => {
    const state = paceChoiceState(inputs({ levelName: "1", lastPagesPerDay: 9 }))!;
    expect([state.options.more.pagesPerDay, state.options.fewer.pagesPerDay, state.options.keep.pagesPerDay]).toEqual([11, 7, 9]);
  });

  it("moves one sheet from the last book's pace, even beyond the starting range", () => {
    const state = paceChoiceState(inputs({ levelName: "4", lastPagesPerDay: 9 }))!;
    expect([state.options.more.pagesPerDay, state.options.fewer.pagesPerDay, state.options.keep.pagesPerDay]).toEqual([11, 7, 9]);
    expect(paceChoiceState(inputs({ levelName: "11", lastPagesPerDay: 4 }))!.options.fewer.outcome).toBe("fewer");
  });

  it("offers Calc 1 and Calc 2 the choice of Levels 11 and 12: 6 minutes a page, from a range of 4 to 6", () => {
    const of = (levelName: string) => Object.values(paceChoiceState(inputs({ levelName, lastPagesPerDay: 5 }))!.options).map((o) => [o.pagesPerDay, o.minutesPerDay]);
    expect(of("Calc 1")).toEqual([[7, 42], [3, 18], [3, 18]]);
    expect(of("Calc 2")).toEqual(of("12"));
  });

  it("flags a day that more pages would take over 25 minutes", () => {
    // Level 10 estimates 4 minutes a page: 6 pages is 24 minutes, 8 pages would be 32, but the level stops at 6.
    expect(paceChoiceState(inputs({ levelName: "10", lastPagesPerDay: 4 }))!.options.more).toMatchObject({ pagesPerDay: 6, overLimit: false });
    expect(paceChoiceState(inputs({ levelName: "9", lastPagesPerDay: 6 }))!.options.more).toMatchObject({ pagesPerDay: 8, minutesPerDay: 24, overLimit: false });
  });

  it("has nothing to choose without a confirmed pace and range, or without a book", () => {
    expect(paceChoiceState(inputs({ levelName: "Calc 3" }))).toBeNull();
    expect(paceChoiceState(inputs({ lastBook: 0 }))).toBeNull();
    expect(paceChoiceState(inputs({ lastPagesPerDay: 0 }))).toBeNull();
  });

  it("reads only an exact body, and opens only on the exact switch value", () => {
    expect(cleanPaceBody({ choice: "more", book: 2 })).toEqual({ choice: "more", book: 2 });
    for (const bad of [null, [], "more", {}, { choice: "more" }, { choice: "more", book: 1 }, { choice: "more", book: 2.5 }, { choice: "most", book: 2 }, { choice: "more", book: 2, x: 1 }]) expect(cleanPaceBody(bad)).toBeNull();
    expect([undefined, "", "true", "ON", "on "].map((v) => paceChoiceOpen({ PACE_CHOICE_ENABLED: v }))).toEqual([false, false, false, false, false]);
    expect(paceChoiceOpen({ PACE_CHOICE_ENABLED: "on" })).toBe(true);
  });

  it("has wording for every outcome as a sentence with no leftover placeholder", () => {
    for (const choice of ["more", "fewer", "keep"] as const) {
      for (const outcome of ["more", "fewer", "kept", "shortened", "at-least"] as const) {
        expect(PACE_CHOICE_COPY.detail(choice, outcome, 8, 8)).toMatch(/^[A-Z0-9][^{}]*\.$/);
      }
    }
    expect(PACE_CHOICE_COPY.effect(2, "Ada")).toContain("Workbook 2");
  });
});
