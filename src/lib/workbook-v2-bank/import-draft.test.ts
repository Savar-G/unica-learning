// The import command's file rule (B1-5) and the import plan's statuses (B1-4).
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import level3Approvals from "../../../docs/workbook-v2-levels/level-3/approvals.json";
import { titleFit } from "@/lib/workbook-v2/build/freeze-bank";
import { checkDraft, draftFromRows } from "./draft";
import { testOnlyDraft } from "./freeze.fixtures";
import { assertOutsideGitRepo, formatImport, importDraft, planImport, runBankImport } from "./import-draft";
import { memoryBankStore } from "./memory-store";
import { synthDraft } from "./store.fixtures";

type Rec = Record<string, unknown>;

describe("assertOutsideGitRepo", () => {
  let root: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "bank-guard-")));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const file = (...parts: string[]) => {
    const path = join(root, ...parts);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, JSON.stringify(synthDraft("guard")));
    return path;
  };

  it("accepts a file in a private folder outside every repository, including via a relative path from inside this repo", () => {
    const outside = file("private", "draft.json");
    expect(() => assertOutsideGitRepo(outside)).not.toThrow();
    expect(() => assertOutsideGitRepo(relative(process.cwd(), outside))).not.toThrow();
  });

  it("refuses a file in a repository root, in its subfolder, and in a worktree whose .git is a file", () => {
    mkdirSync(join(root, "repo", ".git"), { recursive: true });
    mkdirSync(join(root, "worktree"), { recursive: true });
    writeFileSync(join(root, "worktree", ".git"), "gitdir: /tmp/example-gitdir\n");
    for (const path of [file("repo", "draft.json"), file("repo", "deep", "er", "draft.json"), file("worktree", "sub", "draft.json")]) {
      expect(() => assertOutsideGitRepo(path)).toThrow(/inside a git repository/);
    }
  });

  it("refuses a link outside a repository that leads into one, a link inside a repository that leads out, and an intermediate link inside a worktree that leads out", () => {
    mkdirSync(join(root, "repo", ".git"), { recursive: true });
    mkdirSync(join(root, "worktree"), { recursive: true });
    writeFileSync(join(root, "worktree", ".git"), "gitdir: /tmp/example-gitdir\n");
    const inside = file("repo", "draft.json");
    const outside = file("private", "draft.json");
    symlinkSync(inside, join(root, "private", "link-in.json"));
    symlinkSync(outside, join(root, "repo", "link-out.json"));
    symlinkSync(join(root, "repo"), join(root, "repo-folder-link"));
    symlinkSync(join(root, "private"), join(root, "worktree", "link-dir"));
    // Symlink bounce: private/entry -> repo/sub, repo/sub/exit -> private (bounces through repo and back outside).
    mkdirSync(join(root, "repo", "sub"), { recursive: true });
    symlinkSync(join(root, "repo", "sub"), join(root, "private", "entry"));
    symlinkSync(join(root, "private"), join(root, "repo", "sub", "exit"));
    for (const path of [
      join(root, "private", "link-in.json"),
      join(root, "repo", "link-out.json"),
      join(root, "repo-folder-link", "draft.json"),
      join(root, "worktree", "link-dir", "draft.json"),
      join(root, "private", "entry", "exit", "draft.json"),
    ]) {
      expect(() => assertOutsideGitRepo(path)).toThrow(/inside a git repository/);
    }
  });

  it("refuses a file inside this repository, and the import writes nothing", async () => {
    const store = memoryBankStore();
    const result = await runBankImport(fileURLToPath(import.meta.url), store);
    expect(result).toMatchObject({ ok: false, problems: [expect.stringMatching(/inside a git repository/)] });
    expect(store.tables.levels.size + store.tables.topics.size + store.tables.sheets.size + store.tables.questions.size).toBe(0);
  });
});

describe("planImport", () => {
  it("keeps an approved item that did not change, and sends a changed one back to draft with the next revision", async () => {
    const store = memoryBankStore();
    const draft = synthDraft("plan");
    await importDraft(draft, store);
    for (const row of store.tables.questions.values()) row.status = "approved";
    for (const row of store.tables.topics.values()) {
      row.status = "approved";
      row.child_title = "Kept title";
    }
    const edited = structuredClone(draft);
    ((edited.questions as Rec[])[0] as Rec).difficulty = 3;
    const checked = checkDraft(edited);
    if (!checked.ok) throw new Error(checked.problems.join("\n"));
    const { write, counts } = planImport(await store.readLevel(String((draft.level as Rec).id)), checked.rows);
    expect(write.questions.map((q) => [q.id, q.status, q.revision])).toEqual([["muffin-boxes", "draft", 2]]);
    expect(write.topics).toEqual([]);
    expect(counts).toEqual({ added: 0, changed: 1, unchanged: 19, retired: 0 });
    expect((await importDraft(edited, store)).ok).toBe(true);
    const topic = [...store.tables.topics.values()][0];
    expect([topic.status, topic.child_title]).toEqual(["approved", "Kept title"]);
  });
});

describe("level names of a draft", () => {
  /** The synthetic draft (one topic, 3-20) with its level named `name` and its topic code made from that name. */
  const named = (name: string) => {
    const draft = synthDraft("names");
    (draft.level as Rec).name = name;
    for (const topic of draft.topics as Rec[]) {
      topic.code = `${name}-${String(topic.code).split("-")[1]}`;
      // A longer code leaves the title less room in the heading: "Calc 1-20" leaves 168.75 points.
      topic.title = "Column multiplication";
    }
    return checkDraft(draft);
  };

  it.each([["3", 3], ["12", 12], ["Calc 1", 13], ["Calc 2", 14]] as const)("keeps level %s at ladder place %i, with its topic code from its name", (name, position) => {
    const checked = named(name);
    if (!checked.ok) throw new Error(checked.problems.join("\n"));
    expect(checked.rows.level).toMatchObject({ display_name: name, position });
    expect(checked.rows.topics.at(-1)?.code).toBe(`${name}-20`);
  });

  it("refuses a name that is not a level, and a topic code longer than 12 characters", () => {
    expect(named("Calc 3")).toMatchObject({ ok: false, problems: expect.arrayContaining(['level.name "Calc 3" must be a number from 1 to 99, Calc 1 or Calc 2.']) });
    expect(named("0")).toMatchObject({ ok: false });
    const long = synthDraft("names");
    (long.topics as Rec[])[0].code = "Calc 1-1-xyz";
    expect(checkDraft(long)).toMatchObject({ ok: false });
  });

  it("refuses a title that is wider than its place on a first page of a day, before it writes anything", async () => {
    // The synthetic topic is "Multiplying 2 digits by 1 digit", which fits beside "3-20" and not beside "Calc 1-20".
    const draft = synthDraft("title");
    (draft.level as Rec).name = "Calc 1";
    for (const topic of draft.topics as Rec[]) topic.code = `Calc 1-${String(topic.code).split("-")[1]}`;
    const title = String((draft.topics as Rec[])[0].title);
    expect(checkDraft(draft)).toEqual({ ok: false, problems: [`Topic "Calc 1-20": the title "${title}" is 201.19 points wide by the advances of its letters and its place on a first page of a day is 168.75, more than 3% less.`] });
    const store = memoryBankStore();
    expect(await importDraft(draft, store)).toMatchObject({ ok: false });
    expect(store.tables.levels.size + store.tables.topics.size).toBe(0);
  });

  it("finds that every approved title of Level 3 fits its place", () => {
    const titles = Object.entries(level3Approvals.topics).map(([code, { title }]) => ({ code, title }));
    expect(titles).toHaveLength(20);
    expect(titleFit({ topics: titles }).problems).toEqual([]);
  });

  it("imports a title within 3% of its place with a warning that the drawn check of the freeze decides", async () => {
    // The approved title of 4-13 sums to 214.66 points for a place of 213.75, and Typst draws it at 211.11.
    const draft = synthDraft("near");
    (draft.topics as Rec[])[0].title = "Dividing by any 2-digit number";
    const warning = `Topic "${String((draft.topics as Rec[])[0].code)}": the title "Dividing by any 2-digit number" is 214.66 points wide by the advances of its letters and its place on a first page of a day is 213.75, within 3%: the drawn check of the freeze decides whether it fits.`;
    expect(checkDraft(draft)).toMatchObject({ ok: true, warnings: [warning] });
    const result = await importDraft(draft, memoryBankStore());
    expect(result).toMatchObject({ ok: true, warnings: [warning] });
    expect(formatImport(result)).toContain(`
Warning: ${warning}`);
  });

  it("takes a draft with no sheet whatever its titles: it prints no workbook page, as freezeTestLevel draws none", async () => {
    const draft = testOnlyDraft("titles");
    for (const topic of draft.topics as Rec[]) topic.title = "Starting division: missing factors";
    expect(titleFit(draft).problems).not.toEqual([]);
    expect(checkDraft(draft)).toMatchObject({ ok: true, warnings: [] });
    const store = memoryBankStore();
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    expect(store.tables.topics.size).toBe((draft.topics as Rec[]).length);
  });
});

describe("region pack conventions", () => {
  it("imports a profile, keeps it on an older draft import, and revises the pack when it changes", async () => {
    const store = memoryBankStore();
    const older = synthDraft("profiles");
    const draft = structuredClone(older);
    const [pack] = draft.regionPacks as Rec[];
    const profile = { clockFormat: "Test clock", dateFormat: "Test date", gradeNames: { K: "Test kindergarten" } };
    Object.assign(pack, profile);

    const imported = await importDraft(draft, store);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    const { levelId } = imported;
    expect(draftFromRows(await store.readLevel(levelId))?.regionPacks).toEqual(draft.regionPacks);
    expect(await importDraft(older, store)).toMatchObject({ ok: true, counts: { changed: 0 } });

    pack.dateFormat = "New date format";
    expect(await importDraft(draft, store)).toMatchObject({ ok: true, counts: { changed: 1 } });
    expect((await store.readLevel(levelId)).regionPacks[0]).toMatchObject({ date_format: "New date format", revision: 2 });
  });

  it("rejects a malformed convention before writing the draft", async () => {
    const store = memoryBankStore();
    const draft = synthDraft("bad-profile");
    Object.assign((draft.regionPacks as Rec[])[0], { gradeNames: { K: 0 } });
    expect(await importDraft(draft, store)).toEqual({
      ok: false, problems: ['Region pack "CA": gradeNames must map grade keys to non-empty names.'],
    });
    expect(store.tables.levels.size).toBe(0);
  });
});
