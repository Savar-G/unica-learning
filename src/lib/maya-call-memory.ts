import { inkLog, type InkEvent } from "@/lib/board-history";
import { FLAG_LEVELS, INK_AFTER_END_MS, INK_SAVE_GAP_MS, MAX_LATE_WORDS, type CallChange, type CallConnection, type CallRecord, type CallStore, type ConnectionLog } from "@/lib/maya-call";
import { withWords } from "@/lib/maya-call-keep";
import { liveSweepCall, unfinished, type SweepCallSource, type SweepCursor, type SweepKind, type SweepPlace } from "@/lib/maya-call-sweep";

interface MemoryCallStore extends CallStore, SweepCallSource {
  rows(): CallRecord[];
  appendConnection(event: CallConnection, revision: number, commit: () => void): boolean;
}

const afterCursor = (at: string, id: string, c: SweepCursor | null) => !c || Date.parse(at) > Date.parse(c.at) || (Date.parse(at) === Date.parse(c.at) && id > c.id);

export function memoryCallStore(options: { testFamilies: readonly string[]; clock?: () => number }): MemoryCallStore {
  const rows = new Map<string, CallRecord>();
  const places = new Map<SweepKind, SweepPlace | null>();
  const written = new Map<string, number>();
  const wrote = (id: string) => written.set(id, (options.clock ?? Date.now)());
  const inkAt = new Map<string, number>();
  const inkLogs = new Map<string, InkEvent[]>();
  const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));
  const rises = (stored: CallRecord["flag"], flag: CallRecord["flag"]) => !!flag && (!stored || FLAG_LEVELS.indexOf(flag.level) > FLAG_LEVELS.indexOf(stored.level));
  return {
    async insert(c) {
      if (rows.has(c.id)) throw new Error("maya call insert: duplicate id");
      if (c.kind === "admin_test" && !options.testFamilies.includes(c.parentId)) throw new Error("maya call insert: maya_call_not_test_family");
      if (c.kind === "family" && (c.mode !== "voice" || c.question.source !== "workbook")) throw new Error("maya call insert: maya_family_voice");
      if (c.status === "live" && !c.live) throw new Error("maya call insert: a live call needs its saved state");
      if (c.kind === "family" && c.status === "live" && [...rows.values()].some((r) => r.kind === "family" && r.status === "live" && r.childId === c.childId)) {
        throw new Error('maya call insert: duplicate key value violates unique constraint "maya_calls_one_live_family_call"');
      }
      rows.set(c.id, copy(c));
      wrote(c.id);
    },
    async get(id) {
      const r = rows.get(id);
      return r ? copy(r) : null;
    },
    async update(id, revision, change: CallChange) {
      const r = rows.get(id);
      if (!r || r.revision !== revision) return false;
      const next = { ...r, ...copy(change), flag: copy(rises(r.flag, change.flag ?? null) ? change.flag! : r.flag), revision: revision + 1 };
      if (next.status === "live" && !next.live) throw new Error("maya call update: a live call needs its saved state");
      if (next.live && next.status === "ended" && next.learningEventId) throw new Error("maya call update: an ended call keeps its state only until its event is written");
      if (next.notePending && next.status !== "ended") throw new Error("maya call update: maya_calls_note_pending");
      rows.set(id, next);
      wrote(id);
      return true;
    },
    async raise(id, flag, revision) {
      const r = rows.get(id);
      if (!r || (revision !== undefined && r.revision !== revision) || !rises(r.flag, flag)) return false;
      rows.set(id, { ...r, flag: copy(flag) });
      wrote(id);
      return true;
    },
    async keepWords(id, words) {
      const r = rows.get(id);
      if (!r) return;
      rows.set(id, { ...r, lateWords: withWords(r.lateWords, words, MAX_LATE_WORDS) });
      wrote(id);
    },
    async checkpoint(id, revision, live) {
      const r = rows.get(id);
      if (!r || r.revision !== revision || r.status !== "live") return false;
      rows.set(id, { ...r, live: copy(live) });
      wrote(id);
      return true;
    },
    async stands(id, revision) {
      const r = rows.get(id);
      return r?.revision === revision && r.status === "live";
    },
    async pendingNotes(childId, limit) {
      return [...rows.values()]
        .filter((r) => r.childId === childId && r.status === "ended" && r.notePending !== null)
        .sort((a, b) => (a.endedAt ?? "").localeCompare(b.endedAt ?? ""))
        .slice(0, limit)
        .map(copy);
    },
    async clearNote(id) {
      const r = rows.get(id);
      if (!r || r.status !== "ended" || r.notePending === null) return false;
      rows.set(id, { ...r, notePending: null });
      wrote(id);
      return true;
    },
    async appendInk(id, owner, from, events) {
      const now = (options.clock ?? Date.now)();
      const r = rows.get(id);
      let log = inkLogs.get(id) ?? [];
      if (!r || r.mode !== "text" || r.kind !== "chat" || r.parentId !== owner.parentId || r.childId !== owner.childId) return { status: "not_found", held: 0 };
      if (r.status === "ended" && r.endedAt && Date.parse(r.endedAt) < now - INK_AFTER_END_MS) return { status: "closed", held: log.length };
      if (log.length === 0 && r.childInk) inkLogs.set(id, (log = copy(inkLog(r.childInk))));
      if ((inkAt.get(id) ?? -Infinity) > now - INK_SAVE_GAP_MS) return { status: "busy", held: log.length };
      if (from > log.length + 1) return { status: "gap", held: log.length };
      inkLogs.set(id, [...log, ...events.slice(log.length + 1 - from).map(copy)]);
      inkAt.set(id, now);
      return { status: "saved", held: inkLogs.get(id)!.length };
    },
    async readInk(id) {
      return copy(inkLogs.get(id) ?? []);
    },
    appendConnection(event, revision, commit) {
      const r = rows.get(event.callId);
      if (!r || r.revision !== revision || r.mode !== "voice" || r.parentId !== event.parentId || r.childId !== event.childId) return false;
      commit();
      rows.set(r.id, { ...r, revision: revision + 1 });
      return true;
    },
    async liveCalls(createdBefore, after, limit) {
      return [...rows.values()]
        .filter((r) => r.status === "live" && Date.parse(r.createdAt) <= Date.parse(createdBefore) && afterCursor(r.createdAt, r.id, after))
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id))
        .slice(0, limit)
        .map(liveSweepCall);
    },
    async unfinishedCalls(endedFrom, writtenBefore, after, limit) {
      return [...rows.values()]
        .filter((r) => r.endedAt !== null && unfinished(r))
        .filter((r) => Date.parse(r.endedAt!) >= Date.parse(endedFrom) && (written.get(r.id) ?? 0) <= Date.parse(writtenBefore) && afterCursor(r.endedAt!, r.id, after))
        .sort((a, b) => Date.parse(a.endedAt!) - Date.parse(b.endedAt!) || a.id.localeCompare(b.id))
        .slice(0, limit)
        .map(({ id, revision, status, createdAt, endedAt }) => ({ id, revision, status, createdAt, endedAt }));
    },
    async flaggedCalls(writtenFrom, after, limit) {
      return [...rows.values()]
        .flatMap(({ id, kind, parentId, childId, flag, mode, status }) => (flag && (written.get(id) ?? 0) >= Date.parse(writtenFrom) && (after === null || id > after) ? [copy({ id, kind, parentId, childId, flag, ...(mode === "voice" ? { voiceWaitsFrom: status === "ended" ? new Date(written.get(id) ?? 0).toISOString() : flag.at } : {}) })] : []))
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .slice(0, limit);
    },
    async readPlace(kind) {
      return copy(places.get(kind) ?? null);
    },
    async writePlace(kind, place) {
      places.set(kind, copy(place));
    },
    rows: () => [...rows.values()].map(copy),
  };
}

export function memoryConnectionLog(store: MemoryCallStore, clock: () => number): ConnectionLog & { rows(): CallConnection[] } {
  const rows: CallConnection[] = [];
  return {
    async append(e, revision) {
      const at = Math.max(clock(), ...rows.filter((row) => row.callId === e.callId).map((row) => row.at));
      return store.appendConnection(e, revision, () => rows.push({ ...e, at })) ? at : null;
    },
    async read(callId) {
      return rows.filter((r) => r.callId === callId).map(({ kind, at }) => ({ kind, at })).sort((a, b) => a.at - b.at);
    },
    rows: () => rows.map((r) => ({ ...r })),
  };
}
