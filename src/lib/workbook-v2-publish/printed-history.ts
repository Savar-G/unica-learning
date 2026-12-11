import type { SnapshotRow } from "@/lib/workbook-v2/bank/snapshot";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { readBookRequest } from "@/lib/workbook-v2/build/book-input";
import { historyItems, historyKey, phrasingOf, type BookHistory, type LastAttempt, type RankedHistoryItem, type SeenPhrasing } from "@/lib/workbook-v2/build/book-history";
import { rowMembership } from "@/lib/workbook-v2/checks/membership";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { STORY_SHAPE_ID, type StoryLimits } from "@/lib/workbook-v2/shapes/story";
import { bindSheet } from "@/lib/workbook-v2/themes/sheets";
import type { AnswerMembership } from "./contract-writer";
import type { CompiledComposition } from "./approved-composition";
import { bookInput } from "./input";
import type { PublishRequest } from "./types";

export interface IssuedBook { workbookId: string; number: number; printedRevision: string | null }
export const issuedVersion = (books: readonly IssuedBook[]): string => sha256([...books].sort((a, b) => a.number - b.number)
  .map(({ workbookId, number, printedRevision }) => `${number}:${workbookId}:${printedRevision ?? ""}`).join("\n"));

export const STALE_HISTORY = "the issued workbook history changed";

export interface IssuedHistory { version: string; history: BookHistory }
export interface HistoryScope {
  attempts: Map<string, number[]>;
  accepts(answer: AnswerMembership): boolean;
  phrasings: Set<string>;
  previousCompactFormat?: boolean;
}

export function historyScope(request: PublishRequest, region: string | undefined, previousCompactFormat = false, composition?: CompiledComposition): HistoryScope | string[] {
  const bank = validateSnapshot(request.snapshot);
  if (!bank.ok) return bank.problems;
  const { snapshot } = bank;
  const tokens = request.sheets.flatMap((_, i) => [`front-${i}`, `back-${i}`]);
  const book = readBookRequest(bookInput(request, "history", tokens, undefined, snapshot.stories ? region : undefined, composition), snapshot);
  if (Array.isArray(book)) return book;
  const attempts = new Map<string, number[]>();
  const rows = new Map<string, SnapshotRow[]>();
  const phrasings = new Set<string>();
  const stories = new Set<string>();
  const rowHas = rowMembership(!previousCompactFormat);
  const seenRows = new Set<string>();
  for (const { sheet: raw, attempt } of book.sheets) {
    const own = attempts.get(raw.id) ?? [];
    own.push(attempt);
    attempts.set(raw.id, own);
    const sheet = snapshot.stories && book.stories ? bindSheet(raw, snapshot.stories, book.stories) : raw;
    for (const row of [...sheet.front.rows, ...sheet.back.rows]) {
      const shape = row.shape.id;
      const id = historyKey(shape, canonicalJson(row.limits));
      if (seenRows.has(id)) continue;
      seenRows.add(id);
      if (shape === STORY_SHAPE_ID) {
        for (const { question } of (row.limits as StoryLimits).questions) {
          stories.add(question.id);
          for (const phrase of question.phrasings) phrasings.add(`${question.id}/${phrase.id}`);
        }
      } else {
        const list = rows.get(shape) ?? [];
        list.push(row);
        rows.set(shape, list);
      }
    }
  }
  return {
    attempts, phrasings, previousCompactFormat,
    accepts(answer) {
      if (answer.shape === STORY_SHAPE_ID) return answer.questionId !== null && stories.has(answer.questionId);
      return rows.get(answer.shape)?.some((row) => rowHas(row, answer.params) !== false) ?? false;
    },
  };
}

/** Fold only verified rows. Each fact keeps its latest book rank. A repeat keeps its closest lower issued attempt. */
export function historyFold(childId: string, scope?: HistoryScope) {
  const exposures = new Map<string, RankedHistoryItem>();
  const phrasings = new Map<string, SeenPhrasing>();
  const last = new Map<string, LastAttempt>();
  return {
    add(answers: readonly AnswerMembership[], rank: number) {
      const byAttempt = new Map<string, LastAttempt>();
      for (const answer of answers) {
        const { itemId, sheetId, rowId, attempt, shape, params } = answer;
        const side = itemId.split("/")[2];
        if ((side !== "front" && side !== "back") || itemId !== `${sheetId}/${attempt}/${side}/${answer.questionNumber}`) throw new Error("v2 answer history: invalid item position");
        const item = { shape, question: params };
        const [identity] = historyItems([item]);
        const key = historyKey(shape, identity.key);
        const phrasing = phrasingOf(item);
        if (phrasing) {
          const id = `${phrasing.question}/${phrasing.phrasing}`;
          if (!scope || scope.phrasings.has(id)) phrasings.set(id, phrasing);
        }
        if (exposures.has(key) || !scope || scope.accepts(answer)) exposures.set(key, { ...identity, rank });
        const relevant = !scope || scope.attempts.get(sheetId)?.some((target) => attempt < target);
        if (relevant) {
          const id = `${sheetId}/${attempt}`;
          const prior = byAttempt.get(id) ?? { sheetId, attempt, items: [] };
          prior.items.push({ ...identity, side, rowId, form: canonicalJson(params) });
          byAttempt.set(id, prior);
        }
      }
      for (const prior of byAttempt.values()) {
        const thresholds = scope?.attempts.get(prior.sheetId) ?? [Infinity];
        for (const target of thresholds) {
          const id = `${prior.sheetId}/${target}`;
          if (prior.attempt < target && (last.get(id)?.attempt ?? 0) <= prior.attempt) last.set(id, prior);
        }
      }
    },
    finish(books: readonly IssuedBook[]): IssuedHistory {
      const attempts = new Map([...last.values()].map((attempt) => [`${attempt.sheetId}/${attempt.attempt}`, attempt]));
      const version = issuedVersion(books);
      const latestIssuedBook = books.reduce((highest, { number }) => Math.max(highest, number), 0);
      return { version, history: {
        selection: 2, issuedVersion: version, childId, books: [], exposures: [...exposures.values()], lastAttempts: [...attempts.values()], seenPhrasings: [...phrasings.values()],
        ...(scope?.previousCompactFormat ? {} : { latestIssuedBook }),
      } };
    },
  };
}
