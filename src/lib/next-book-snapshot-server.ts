import "server-only";
import { isDeepStrictEqual } from "node:util";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database";
import { adminClient } from "./supabase-auth";
import { workbookProgressSourceStore } from "./workbook-progress-source-store";
import { book1BaselineSql, book1SourceReader } from "./workbook-book1-store";
import { captureNextBookEvidence, sourcesRequest } from "./next-book-capture";
import { workbookSourceRequest, type WorkbookProgressSourceStoreV2 } from "./workbook-progress-source";
import { RUN_ATTEMPTS, STALE_SECONDS } from "./workbook-job";
import { nextBookSnapshotStore } from "./next-book-snapshot-store";
import { routeWorkbookRun } from "./workbook-job-store";
import { updateDraftWithNewMarks } from "./next-book-refresh";
import { workbookRunner } from "./workbook-ai";
import { newEvidenceSince, prepareNextBook, readNextBookSnapshot, refreshNextBookSnapshot, type NextBookCapture,
  type NextBookDeps, type NextBookPlanner, type NextBookTrigger, type SnapshotActor } from "./next-book-snapshot";

export function book1Capture(sources: WorkbookProgressSourceStoreV2): NextBookCapture {
  return async r => {
    const request = workbookSourceRequest(sourcesRequest(r));
    if (!request) return { status: "unavailable", reason: "invalid-request" };
    try {
      const start = await sources.capture(request);
      if (!start) return { status: "unavailable", reason: "scope-unavailable" };
      if (start.version !== 2 || !start.book1) return { status: "unavailable", reason: "book1-sources-unavailable" };
      const captured = captureNextBookEvidence(r, start);
      const end = await sources.capture(request);
      if (!end || !isDeepStrictEqual(start, end)) return { status: "unavailable", reason: "changed-during-read" };
      return captured;
    } catch (e) {
      return { status: "unavailable", reason: e instanceof Error && e.message === "invalid-source" ? "invalid-source" : "source-error" };
    }
  };
}

export interface NextBookServerOptions {
  planner: NextBookPlanner;
  testOnly: boolean;
}

export function nextBookSnapshotServer(options: NextBookServerOptions, db: SupabaseClient<Database> | null = adminClient()) {
  if (!db) return null;
  const store = nextBookSnapshotStore(db);
  const capture = book1Capture(workbookProgressSourceStore(db, book1SourceReader(book1BaselineSql(db))));
  const deps: NextBookDeps = { store, capture, planner: options.planner, run: { maxAttempts: RUN_ATTEMPTS, staleSeconds: STALE_SECONDS, testOnly: options.testOnly },
    route: runId => routeWorkbookRun(db, runId, workbookRunner()) };
  return {
    prepare: (trigger: NextBookTrigger, now = Date.now()) => prepareNextBook(trigger, deps, now),
    read: (snapshotId: string) => readNextBookSnapshot(store, snapshotId),
    newEvidenceSince: (snapshotId: string) => newEvidenceSince(store, snapshotId),
    refresh: (draftId: string, actor: SnapshotActor, now = Date.now()) => refreshNextBookSnapshot(draftId, actor, deps, now),
    update: (draftId: string, actor: SnapshotActor, now = Date.now()) => updateDraftWithNewMarks(draftId, actor, deps, now),
  };
}
