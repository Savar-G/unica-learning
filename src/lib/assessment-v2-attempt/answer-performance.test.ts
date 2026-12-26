import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_PLACEMENT_RULES, start } from "@/lib/assessment-v2";
import { freezeTestLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { testOnlyDraft, withOwnPrompts } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { readLadder, readLadderAtVersions } from "@/lib/workbook-v2-bank/ladder-reader";
import { checkedRow } from "@/lib/workbook-v2/bank/test-rows";
import { fakeBankSupabase, named } from "@/lib/workbook-v2-bank/store.fixtures";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { levelIdOf } from "./attempt.fixtures";
import { memoryAssessmentV2Store } from "./memory-store";
import { submitAnswerRoute } from "./routes";
import { prepareAttempt } from "./service";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/workbook-v2/bank/test-rows", async (load) => {
  const real = await load<typeof import("@/lib/workbook-v2/bank/test-rows")>();
  return { ...real, checkedRow: vi.fn(real.checkedRow) };
});
afterEach(() => vi.unstubAllEnvs());

async function frozenBank() {
  const fake = fakeBankSupabase();
  for (const grade of [3, 4, 5, 6]) {
    const draft = withOwnPrompts(named(testOnlyDraft(`performance-${grade}`), String(grade)), `L${grade}`);
    const imported = await importDraft(draft, fake.memory);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    const frozen = await freezeTestLevel(fake.memory, levelIdOf(draft), { frozenBy: "Test admin" });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
  }
  return fake;
}

it("checks the latest visible snapshot of every placement level in one warm request", async () => {
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-6");
  const fake = await frozenBank();
  const deps = { now: () => 1720191111000, newSeed: () => 42, newToken: () => "synthetic" };
  const prepare = () => prepareAttempt(3, { ...deps, bankStore: supabaseBankStore(fake.db) });
  const expected = await prepareAttempt(3, { ...deps, bankStore: fake.memory });
  if (!expected.ok) throw new Error(expected.message);
  expect(await prepare()).toEqual(expected);
  expect(fake.calls).toEqual(["GET /rest/v1/bank_levels?0", "GET /rest/v1/bank_snapshots?0", "GET /rest/v1/bank_snapshot_items?0"]);
  fake.calls.length = 0;
  expect(await prepare()).toEqual(expected);
  expect(fake.calls).toEqual(["GET /rest/v1/bank_levels?0"]);

  const { levelId } = expected.attempt.ladderVersions[1];
  const next = await freezeTestLevel(fake.memory, levelId, { frozenBy: "Test admin" });
  if (!next.ok) throw new Error(next.problems.join("\n"));
  const updated = await prepare();
  if (!updated.ok) throw new Error(updated.message);
  expect(updated.attempt.ladderVersions[1]).toMatchObject({ snapshotId: next.snapshotId, version: 2 });
  expect(updated).toEqual(await prepareAttempt(3, { ...deps, bankStore: fake.memory }));
  const bank = supabaseBankStore(fake.db);
  const history = await bank.readSnapshotsForLevels?.([levelId]);
  expect(history?.map(row => row.version).sort()).toEqual([1, 2]);
  expect(history).toEqual(expect.arrayContaining(await fake.memory.readSnapshots(levelId)));
});

it("rejects mismatched or malformed placement versions and checks the current scope even on a warm read", async () => {
  const fake = await frozenBank();
  const bank = supabaseBankStore(fake.db);
  const read = () => readLadder(bank, { lower: 3, upper: 6 });
  const { snapshots } = fake.memory.tables;
  const [current] = snapshots.values();
  fake.onRequest = (call) => {
    if (call === "GET /rest/v1/bank_snapshots?0") snapshots.set(current.id, { ...current, version: 2 });
  };
  expect(await read()).toEqual({ ok: false, problems: [`Level 3: the snapshot "${current.id}" is not the pinned version of level ${current.level_id}.`] });
  fake.onRequest = undefined;
  snapshots.set(current.id, current);
  const original = await read();
  expect(original.ok).toBe(true);
  snapshots.set(current.id, { ...current, version: 0 });
  await expect(read()).rejects.toThrow("invalid version");
  snapshots.set(current.id, { ...current, scope: undefined });
  await expect(read()).rejects.toThrow("unknown snapshot scope");
  snapshots.set(current.id, current);
  expect(await read()).toEqual(original);
});

it("batches frozen levels and reuses verified question data across independent submissions", async () => {
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-6");
  const fake = await frozenBank();
  const deps = { store: memoryAssessmentV2Store(), now: Date.now, newSeed: () => 42, newToken: () => "synthetic" };
  const start = await prepareAttempt(3, { ...deps, bankStore: fake.memory });
  if (!start.ok) throw new Error(start.message);
  const { attempt } = start;
  const pins = attempt.ladderVersions;
  const original = await readLadderAtVersions(fake.memory, pins);
  if (!original.ok) throw new Error(original.problems.join("\n"));
  const questionId = start.question.question.id;
  const body = JSON.stringify({ questionId, boxes: original.answers[questionId].boxes, timeMs: 2000 });
  async function submit() {
    const id = await deps.store.insertAttempt(attempt);
    const request = new Request("https://example.invalid/answers", {
      method: "POST", headers: { "content-type": "application/json", "x-attempt-token": "synthetic" }, body,
    });
    const response = await submitAnswerRoute(request, id, async () => ({ open: true, parentId: null }), () => ({ ...deps, bankStore: supabaseBankStore(fake.db) }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ attemptId: id, answeredCount: 1 });
  }
  await Promise.all([submit(), submit()]);
  const cold = fake.calls.length;
  const count = process.env.BENCH_ANSWERS ? 100 : 2;
  const times: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = performance.now();
    await submit();
    times.push(performance.now() - t);
  }
  if (process.env.BENCH_ANSWERS) {
    const p99 = times.sort((a, b) => a - b)[98];
    console.log({ p99, rps: count * 1000 / times.reduce((a, b) => a + b), reads: (fake.calls.length - cold) / count });
  }
  expect(cold).toBe(2);
  expect(fake.calls).toHaveLength(cold);
});

it("checks the live versions on every start, hands out one sealed ladder, and isolates clients and mismatched pins", async () => {
  const fake = await frozenBank();
  const bank = supabaseBankStore(fake.db);
  const first = await readLadder(bank);
  if (!first.ok) throw new Error(first.problems.join("\n"));
  expect(fake.calls).toHaveLength(4);
  fake.calls.length = 0;
  const [topic] = first.ladder[0].groups[0].topics;
  const { answers } = first;
  for (const change of [
    () => { first.ladder.length = 0; },
    () => { topic.buildsOn.push("3-1"); },
    () => { topic.questions[0].prompt = "changed"; },
    () => { answers[topic.questions[0].id].boxes[0] = "changed"; },
    () => { first.versions[0].contentHash = "changed"; },
  ]) expect(change).toThrow(TypeError);
  const again = await readLadder(bank);
  expect(again.ok && again.ladder).toBe(first.ladder);
  expect(again.ok && again.ladder.length).toBe(4);
  expect(fake.calls).toEqual(["GET /rest/v1/bank_levels?0", "GET /rest/v1/bank_snapshots?0"]);
  const next = await freezeTestLevel(fake.memory, first.versions[0].levelId, { frozenBy: "Test admin" });
  if (!next.ok) throw new Error(next.problems.join("\n"));
  const updated = await readLadder(bank);
  expect(updated.ok && updated.versions[0].snapshotId).toBe(next.snapshotId);
  expect(next.snapshotId).not.toBe(first.versions[0].snapshotId);
  expect(await readLadderAtVersions(bank, first.versions)).toEqual(again);
  const other = supabaseBankStore(fakeBankSupabase().db);
  expect(await readLadderAtVersions(other, first.versions)).toMatchObject({ ok: false });
  const wrong = structuredClone(first.versions);
  wrong[0].contentHash = "0".repeat(64);
  expect(await readLadderAtVersions(bank, wrong)).toMatchObject({ ok: false });
});

it("makes the questions of each test row once per ladder, and starts on the sealed ladder without copying it", async () => {
  const fake = await frozenBank();
  const rows = [...fake.memory.tables.snapshotItems.values()].flat().filter(({ kind }) => kind === "topic")
    .flatMap(({ content }) => (Array.isArray(content.test) ? content.test : []));
  vi.mocked(checkedRow).mockClear();
  const read = await readLadder(supabaseBankStore(fake.db));
  if (!read.ok) throw new Error(read.problems.join("\n"));
  expect(rows.length).toBeGreaterThan(0);
  expect(checkedRow).toHaveBeenCalledTimes(rows.length);
  const input = { grade: 3, ladder: read.ladder, rules: DEFAULT_PLACEMENT_RULES, seed: 1 };
  expect(start(input).ladder).toBe(read.ladder);
  const own = structuredClone(read.ladder);
  expect(start({ ...input, ladder: own }).ladder).not.toBe(own);
  expect(() => start({ ...input, rules: { ...DEFAULT_PLACEMENT_RULES, probeKeyTopics: 2 } })).toThrow("key topics");
});

it("retries incomplete and failed reads and evicts old combinations", async () => {
  const fake = await frozenBank();
  const bank = supabaseBankStore(fake.db);
  const original = await readLadder(fake.memory);
  if (!original.ok) throw new Error(original.problems.join("\n"));
  const pins = original.versions;
  const id = pins[0].snapshotId;
  const items = fake.memory.tables.snapshotItems.get(id)!;
  fake.memory.tables.snapshotItems.delete(id);
  expect(await readLadderAtVersions(bank, pins)).toMatchObject({ ok: false });
  fake.memory.tables.snapshotItems.set(id, items);
  const broken = { ...bank, readSnapshotBatch: async () => { throw new Error("offline"); } };
  await expect(readLadderAtVersions(broken, pins)).rejects.toThrow("offline");
  expect(await readLadderAtVersions(bank, pins)).toEqual(original);
  for (let i = 1; i <= 8; i++) {
    const moved = pins.map(pin => ({ ...pin, position: pin.position + i }));
    expect((await readLadderAtVersions(bank, moved)).ok).toBe(true);
  }
  fake.calls.length = 0;
  expect(await readLadderAtVersions(bank, pins)).toEqual(original);
  expect(fake.calls).toHaveLength(2);
});
