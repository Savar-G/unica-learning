import { describe, expect, it } from "vitest";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { planBook } from "@/lib/workbook-v2/build/build-book";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { factsSnapshotFile } from "@/lib/workbook-v2/testing/sample";
import { renderReportPreview } from "./preview-render";
import { planWorkbook1 } from "./workbook-plan";

const CHILD = "30000000-0000-4000-8000-000000000001";

describe("Workbook 1 preview renderer", () => {
  it("takes the first front of each topic from a whole checked book with the publisher's questions", async () => {
    const source = factsSnapshotFile();
    const topics = ["Counting", "Adding"].map((title, t) => ({
      id: `topic-${t}`, title, code: `2-${t + 1}`, sheets: Array.from({ length: 10 }, (_, i) => `sheet-${t}-${i}`),
    }));
    const snapshot = {
      ...source, topics,
      sheets: topics.flatMap((topic) => topic.sheets).map((id, index) => ({
        ...source.sheets[0], id, firstPage: 2 * index + 1,
      })),
    };
    const read = validateSnapshot(snapshot);
    if (!read.ok) throw new Error(read.problems.join("\n"));
    const plan = planWorkbook1({ childId: CHILD, ...read, snapshotHash: read.hash, start: { levelId: read.snapshot.level.id, topicId: "2-1" }, postal: null, interests: [] });
    if (!plan) throw new Error("Workbook 1 plan expected");
    const publisher = planBook({
      snapshot, book: {
        bookId: "issued-book", childId: CHILD,
        sheets: plan.books[0].sheets.map((sheet, i) => ({
          ...sheet, qr: { front: `issued/${2 * i}`, back: `issued/${2 * i + 1}` },
        })),
      },
    });
    if (!publisher.ok) throw new Error(publisher.problems.join("\n"));

    const seen: string[] = [];
    const images = await renderReportPreview({
      plan, snapshot, childId: CHILD, pagesPerDay: 9, renderer: fakeRenderer(),
      async blank(model) {
        seen.push(`${model.sheetId}/${model.side}`);
        const published = publisher.pages.find((page) => page.sheetId === model.sheetId && page.side === "front");
        expect(model.regions.filter(({ role }) => role === "question").map(({ ink }) => ink))
          .toEqual(published?.regions.filter(({ role }) => role === "question").map(({ ink }) => ink));
        return new Uint8Array([1]);
      },
    });
    expect(seen).toEqual(["sheet-0-0/front", "sheet-1-0/front"]);
    expect(images.map(({ topic }) => topic)).toEqual(["Counting", "Adding"]);
  });
});
