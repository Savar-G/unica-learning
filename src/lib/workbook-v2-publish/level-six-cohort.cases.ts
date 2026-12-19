import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { describe, expect, it } from "vitest";
import { levelOrder } from "@/lib/workbook-v2/assemble/position";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { contentOf } from "@/lib/workbook-v2/build/freeze-bank";
import { sha256 } from "@/lib/workbook-v2/hash";
import { openRenderer, projectAssets } from "@/lib/workbook-v2/render/typst";
import { itemAnswer } from "./contract-writer";
import { checksOf, planStoredBook, readSavedInput } from "./replay";
import { twoBooks, type Pattern } from "./two-book-cohort.fixtures";
import type { PublishPayload } from "./types";

const FIXED_BANK = process.env.COHORT_LEVEL6_BANK;
type Choice = "same" | "more" | "fewer";
interface Case {
  name: string;
  start: number;
  pattern: Pattern;
  paces: number[];
  sheets: number[];
  nextNew?: number;
  refuse?: 1 | 2;
  first?: Choice;
  next?: Choice;
  unscanned?: true;
  solution?: boolean;
  mixed?: true;
  nativeRender?: true;
}
const cases: readonly Case[] = [
  { name: "early with exact redo", start: 1, pattern: "repeats", paces: [9, 9], sheets: [46, 46], nextNew: 47 },
  { name: "mid-level at the default pace", start: 101, pattern: "right", paces: [9, 9], sheets: [46, 46], nextNew: 147, nativeRender: true },
  { name: "first topic and first teaching back", start: 35, pattern: "right", paces: [9, 9], sheets: [46, 46], nextNew: 81, solution: true },
  { name: "mixed review opens Workbook 2", start: 69, pattern: "right", paces: [9, 9], sheets: [46, 46], nextNew: 115, mixed: true },
  { name: "parent chooses fewer pages", start: 1, pattern: "right", first: "fewer", paces: [7, 7], sheets: [36, 36], nextNew: 37 },
  { name: "parent chooses more twice", start: 1, pattern: "right", first: "more", next: "more", paces: [11, 13, 13], sheets: [56, 32, 34], nextNew: 57 },
  { name: "fulfilled 6-17 holds at the level end", start: 161, pattern: "right", paces: [9], sheets: [40], refuse: 2, nativeRender: true },
  { name: "6-19 repeats only", start: 181, pattern: "repeats", paces: [9, 9], sheets: [20, 4] },
  { name: "6-19 unscanned repeats only", start: 181, pattern: "right", unscanned: true, paces: [9, 9], sheets: [20, 20] },
  { name: "late direct start", start: 199, pattern: "right", paces: [9], sheets: [2], refuse: 2 },
  { name: "single remaining sheet is refused", start: 200, pattern: "right", paces: [], sheets: [], refuse: 1 },
];

const answerKey = (payload: PublishPayload, sheetId: string) => payload.itemAnswers
  .filter(item => item.sheetId === sheetId)
  .map(({ shape, params, prompt, questionId, phrasingId, answerValue, parts }) => ({ shape, params, prompt, questionId, phrasingId, answerValue, parts }));

function expectedDays(count: number, pace: number, offset: number): number[] {
  const first = Math.min(10, Math.ceil((offset + 1) * 2 / pace));
  return Array.from({ length: count }, (_, i) => Math.min(10, Math.ceil((offset + i + 1) * 2 / pace)) - first + 1);
}

export function describeLevelSixPart(part: number) {
  if (!FIXED_BANK) return;
  const snapshot = contentOf(JSON.parse(readFileSync(FIXED_BANK, "utf8"))) as { level: { id: string; name: string } };
  const bank = validateSnapshot(snapshot);
  if (!bank.ok) throw new Error(bank.problems.join("\n"));
  if (snapshot.level.name !== "6" || bank.snapshot.sheets.size !== 200) throw new Error("Use the admitted 200-sheet Level 6 projection.");
  const order = levelOrder(bank.snapshot);
  const sheetId = (ordinal: number): string => order[ordinal - 1].id;
  const matrix = (["CA", "US"] as const).flatMap(region => cases.map(test => ({ region, test })));
  const assigned = matrix.filter((_, i) => i % 6 === part - 1);
  describe("Level 6 fixed projection issuance", () => {
    it.each(assigned.map(({ region, test }) => [region, test.name, test] as const))(
      "%s %s", async (region, name, test) => {
        const { start, pattern, paces, sheets, nextNew, refuse, unscanned } = test;
        const sheet = order[start - 1];
        const renderer = test.nativeRender
          ? await openRenderer(projectAssets(process.cwd(), homedir(), process.platform, process.arch))
          : undefined;
        const issued: PublishPayload[] = [];
        const volumes: unknown[] = [];
        const stopped: unknown[] = [];
        const row = await twoBooks(snapshot, start, { id: sheet.id, code: sheet.topic.code }, pattern, {
          region, first: test.first, next: test.next, unscanned,
          ...(renderer && { renderer: async () => renderer }),
          refusal: (number, writes) => stopped.push({ number, ...writes }),
          inspect: async (payload, allocation, bytes) => {
            const i = issued.length, previous = issued[0], pace = paces[i];
            const { book, volume } = allocation.allocation;
            const saved = readSavedInput(JSON.parse(Buffer.from(bytes).toString("utf8")));
            if (typeof saved === "string") throw new Error(saved);
            const replay = planStoredBook(saved);
            if (!replay.ok) throw new Error(replay.problems.join("\n"));
            const { history, ...savedBook } = saved.book as typeof book;
            expect(savedBook).toEqual(book);
            expect(history?.childId).toBe(payload.workbook.childId);
            expect(allocation.allocation.inputDigest).toBe(sha256(bytes));
            expect(replay.inputHash).toBe(allocation.inputHash);
            expect(replay.inputHash).toBe(payload.workbook.inputHash);
            expect(replay.snapshot.hash).toBe(bank.hash);
            expect(book.region).toBe(region);
            expect(checksOf(saved)).toMatchObject({ book: "whole", pagesPerDay: pace });
            const count = payload.sheets.length, physical = payload.pages.length + 4;
            expect(count).toBe(sheets[i]);
            expect(physical).toBe(count * 2 + 4);
            expect(physical % 4).toBe(0);
            const offset = volume?.part === 2 ? sheets[1] : 0;
            const days = expectedDays(count, pace, offset);
            const starts = days.map((day, j) => day !== days[j - 1]);
            expect(allocation.allocation.days).toEqual(days);
            expect(payload.sheets.map(s => s.startsDay)).toEqual(starts);
            expect(replay.pages.map(page => page.captures.some(c => c.kind === "time-log"))).toEqual(starts.flatMap(day => [day, false]));
            const pageOf = new Map(replay.pages.flatMap((page, j) =>
              page.regions.filter(region => region.role === "slot" && region.item)
                .map(region => [region.item, { number: j + 1, attempt: page.attempt }] as const)));
            expect(replay.items.map(item => {
              const page = pageOf.get(item.id)!;
              return itemAnswer(item, page.number, page.attempt, replay.snapshot.id, payload.workbook.engineVersion);
            })).toEqual(payload.itemAnswers);
            const newSheets = payload.sheets.filter(s => s.attempt === 1);
            const repeats = payload.sheets.filter(s => s.attempt > 1);
            if (!previous) expect(newSheets.map(s => s.sheetId)).toEqual(order.slice(start - 1, start - 1 + count).map(s => s.id));
            else {
              for (const redo of repeats) {
                expect(redo.attempt).toBe(2);
                expect(redo.reason).toBe(unscanned ? "unscanned" : "repeat");
                expect(answerKey(payload, redo.sheetId)).toEqual(answerKey(previous, redo.sheetId));
                const original = previous.sheets.find(s => s.sheetId === redo.sheetId)!;
                expect(payload.pages[redo.frontPageNumber - 1].qrToken).not.toBe(previous.pages[original.frontPageNumber - 1].qrToken);
              }
              if (nextNew === undefined) expect(newSheets).toEqual([]);
              else {
                const begin = i === 1 ? nextNew : nextNew + sheets[1];
                expect(newSheets.map(s => s.sheetId)).toEqual(order.slice(begin - 1, begin - 1 + newSheets.length).map(s => s.id));
                expect(newSheets.length).toBeGreaterThan(0);
              }
              if (pattern === "repeats") expect(repeats.length).toBeGreaterThan(0);
              if (unscanned) expect(repeats).toHaveLength(sheets[0]);
            }
            const solutionOn = (page: (typeof replay.pages)[number]) => page.regions.some(r => r.role === "example" &&
              r.ink.some(ink => ink.kind === "text" && ink.text === "Solution"));
            for (const page of replay.pages) {
              if (bank.snapshot.sheets.get(page.sheetId)?.[page.side].authoredExample) expect(solutionOn(page)).toBe(true);
            }
            if (i === 1 && (test.solution || test.mixed)) {
              expect(replay.pages[0].sheetId).toBe(sheetId(nextNew!));
              const solutions = replay.pages.slice(0, 2).map(solutionOn);
              if (test.solution) expect(solutions).toEqual([true, true]);
              if (test.mixed) {
                expect(solutions[0]).toBe(false);
                expect(new Set(replay.items.filter(item => item.sheetId === sheetId(nextNew!) && item.side === "front")
                  .map(item => item.rowId)).size).toBeGreaterThan(1);
              }
            }
            if (paces.length === 3) expect(volume?.part ?? null).toBe(i || null);
            volumes.push({ number: payload.workbook.number, pace, physical, part: volume?.part, start: payload.sheets[0].sheetId,
              nextNew: newSheets[0]?.sheetId, end: payload.sheets.at(-1)?.sheetId, repeats: repeats.length, repeatReasons: [...new Set(repeats.map(redo => redo.reason))],
              dayStarts: starts.flatMap((yes, j) => yes ? [{ sheet: payload.sheets[j].sheetId, page: 3 + j * 2 }] : []) });
            issued.push(payload);
          },
        });
        const rejected = row.books.filter(book => book.outcome !== "published");
        if (refuse) {
          expect(rejected).toEqual([expect.objectContaining({ number: refuse, outcome: "refused", reserved: 0, saved: 0,
            detail: expect.stringMatching(refuse === 1 ? /^The queue has 1 sheet/ : /^The queue has 0 sheets/) })]);
          expect(stopped).toEqual([{ number: refuse, allocations: 0, files: 0, publications: 0, levelReads: [snapshot.level.id] }]);
        } else expect(rejected).toEqual([]);
        expect(row.inputs).toHaveLength(paces.length);
        if (process.env.COHORT_LEVEL6_RECEIPTS) console.log(JSON.stringify({ region, name, start: sheet.id, volumes, rejected, stopped }));
      }, 180_000);
  });
}
