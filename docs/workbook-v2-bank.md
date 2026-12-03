# Workbook v2 bank: the working copy

The working copy holds the draft content of each level in Supabase (architecture spec 9.2, UNI-241). The bank import writes a draft file into it, and reads the rows back as the same draft. Reviews approve one revision of each item, and the freeze (`freezeLevel`, UNI-242) copies an approved level into an insert-only snapshot that books are built from.

Code: `src/lib/workbook-v2-bank/`. Migrations: `20261127191913_bank_working_copy`, `20261127192640_bank_write_level_refusal`, `20261127195924_bank_working_copy_hardening`, `20261127202034_bank_child_version_trigger`, `20261127203021_bank_write_level_restore_flag`, `20261127205833_bank_freeze_snapshots`, `20261127224116_bank_freeze_review_repair`, `20261127231335_bank_freeze_integrity`, `20261127235009_bank_freeze_require_story_region`.

## Import a draft

```sh
SUPABASE_URL=... SUPABASE_SECRET_KEY=... npm run workbook:v2:bank:import -- --draft /private/folder/level-3.json
```

- The command refuses a file inside a git repository or worktree, before it reads the file. It checks the path and the path that its links lead to. Draft files hold private content, and the code repository is public.
- It checks the whole draft before it writes. A draft with a problem writes nothing, and the command lists each problem.
- It writes the level in one database call, then reads the level back and compares it with the file, field for field.

## Tables

All nine tables are service-role only: RLS is on, `PUBLIC`, `anon`, and `authenticated` have no grants, and no table has a policy. The three tables of reviews and snapshots are insert only. Statement triggers refuse updates, deletes and truncates, including statements that match no row (SQLSTATE `55000`). A snapshot and its items can be inserted only inside `bank_freeze_level`, so no item is added to a snapshot after its freeze: the function runs as the owner of the tables (security definer), and the service role can only read the two snapshot tables (`42501` on an insert, even with the freeze flag set). The service role can only read and insert reviews.

| Table | Key | Holds |
| -- | -- | -- |
| `bank_levels` | `id` | display name (the level name), position, status, `config`, `basis` of the level, `default_region` |
| `bank_topics` | `level_id`, `id` | code, position, title, `child_title`, `standards_tags`, `basis`, status |
| `bank_sheets` | `sheet_id` (in all levels) | `level_id`, `topic_id`, position in the topic, `first_page`, kind, `content` (both sides), `basis`, revision, status |
| `bank_questions` | `level_id`, `id` | position, scenario kind, regions, slots, unit, solver, difficulty, phrasings, `basis`, revision, status |
| `bank_scenarios` | `level_id`, `id` | position, interest, `level_band`, kind, `content` (place, container, thing, verb, unit, quantity limits), `basis`, revision, status |
| `bank_region_packs` | `level_id`, `id` | position, units, coins, spelling, clock and date format, grade names, `basis`, revision, status |
| `bank_reviews` | `id` (rises with each review) | `level_id`, `item_kind` (`sheet`, `question`, `scenario`, `region_pack`), `item_key`, `revision`, reviewer, decision (`approved`, `rejected`), comment, time |
| `bank_snapshots` | `id` (uuid); `level_id`, `version` | `name` (the snapshot id inside the content, such as `level-3-v1`), content hash, manifest hash, minimum engine version, item count, frozen by, frozen at |
| `bank_snapshot_items` | `snapshot_id`, `kind`, `key` | kind (`level` header, `topic`, `sheet`, `question`, `scenario`, `region_pack`), position, `content`, `hash` (SHA-256 of the canonical JSON of `content`). A check constraint refuses `basis` at any depth of `content`. |

## How a draft maps to rows

- **Notes.** Every `basis` goes to a `basis` column, never into `content`. A sheet's `basis` column holds the notes of the sheet, of each side and of each row (by row id): `{ sheet, front, back, rows }`. A check constraint refuses `basis` at any depth of a sheet's `content`.
- **The draft file's own fields.** `config.draft` holds the draft `id` and `format`. The level name is `display_name`, and `position` is the level name as a number.
- **The placement ladder (UNI-312).** `level.groups` lists the level's 3 groups in order, each `{ "keyTopic": n }`: a group runs from the topic after the key topic of the group before to its own key topic (topic numbers from 1, so `7`, `14`, `20` gives topics 1–7, 8–14 and 15–20). A topic's `buildsOn` lists up to 2 topic codes that it builds on, each earlier in the ladder: a smaller topic number of the same level (`3-4`) or a topic of an earlier level (`2-18`). Both are optional draft fields that the content approver fills when the ladder is approved. `config.ladder` keeps them (`groups`, and `buildsOn` by topic id). Each import sets them from the draft, as it sets `config.draft`, so a draft without them clears them. The snapshot carries the groups in its level header and the links on each topic (`src/lib/workbook-v2-bank/ladder.ts`).
- **Sheet kind.** A sheet with a story row is `word`; any other sheet is `practice`. The draft format has no kind field yet.
- **Order.** `position` keeps the order of the topics, of the sheets in each topic, and of the questions, scenarios and region packs. The draft must list its sheets topic by topic, in the order of each topic, so the rows give the same list back.
- **Fields the draft does not hold.** `child_title`, `standards_tags`, `level_band` and the other keys of `config` belong to the admin tool. A new row starts empty; an import never changes them on a row that exists. Region conventions are optional draft fields. See [Region pack drafts](#region-pack-drafts).

## Rules of an import

`importDraft(draft, store)`:

1. Makes a plain copy, removes the notes with `contentOf`, refuses a note in another place (`misplacedNotes`), and runs `validateSnapshot`. It also refuses a note that is not an object, and sheets out of topic order. The input is never changed.
2. Reads every row of the level (retired rows too) and plans the write (`planImport`, pure).
3. An item that did not change keeps its revision and status. An item that changed gets `revision + 1` and status `draft`: an approval is for one revision. A retired item that comes back is changed.
4. An item that the draft no longer has gets status `retired` and `revision + 1`. The service role cannot delete or truncate working-copy tables.
5. Writes the level row and the changed rows with `bank_write_level`, in one transaction.

`bank_write_level` refuses, and writes nothing:

- a write whose `expected` is not the level's `updated_at` as it was read (another import came first), with SQLSTATE `PT409` (HTTP 409). Do not use `40001`: PostgREST retries that code without end;
- a sheet id that another level owns (`23505`).

## Region pack drafts

Copy the reviewed Canadian (`CA`) and US (`US`) packs into each private level draft with word problems. Use `defaultRegion: "CA"` for the Canadian default. Keep the sources with each pack in its `basis`. The print fields are `id`, `units`, `coins` and `spelling`.

A draft pack can also hold `clockFormat`, `dateFormat` and `gradeNames`. The bank stores these in the existing working-copy columns. A full level with word problems needs both launch packs, each with the length, mass, volume, money and cent units and the school conventions. Grade names use the keys `K` and `1` through `12`. Older drafts can omit the conventions on import. An omitted field keeps the working-copy value. An import that changes a convention revises the pack.

The current story filler reads unit, coin and spelling words. When authoring a clock or date lesson, use the working-copy conventions to write the phrasing. Put the calculation and any cash-rounding instruction in the question. If the question depends on a regional coin, rule or conversion factor, set its `regions` to the eligible pack ids. The freeze checks each region's eligible questions and refuses a row that has too few.

## Reviews

An approval belongs to one exact revision. An edit gives the item the next revision (see the rules of an import), so its old approval no longer counts. The write boundary enforces this: `bank_write_level` and every direct write refuse (`PT409`) a sheet, question, scenario or region pack whose revision goes down, or that changes without a higher revision. Only the status and the admin fields that no snapshot holds (`level_band`, `clock_format`, `date_format`, `grade_names`) change freely. A revised item keeps its key and level for life: an update that renames it or moves it to another level is refused, so it cannot take over the approval of another item. A row that comes back after a delete must take a revision above every review of its key; the insert check locks the row of the same key first, so a delete that another transaction has not committed yet is waited for, and the check then runs. The latest review of a revision decides: a later `rejected` takes back an approval. `reviewItem(store, review)` refuses an unknown or retired item and a revision that is not the current one, and the store checks it again when it inserts the review, under a share lock of the level row that writes and freezes lock for update (`PT409`). Topics have no revision and need no review; a freeze still compares them with the working copy.

## Freeze a level

`freezeLevel(store, levelId, { renderer, frozenBy })` writes nothing on any problem, and lists every problem in plain words:

1. The level name must be a number from 1 to 99. A level needs a default region while it has live questions, scenarios or region packs.
2. Every sheet, question, scenario and region pack that is not retired must have an approval of its current revision. Each item that does not is named, for example `Sheet "s-1" was approved at revision 1 and changed to revision 2 since: approve revision 2.` This check runs before anything is drawn.
3. The ladder (`ladderProblems`), checked on the display codes of step 4, after the approvals and before anything is drawn, with a sentence for each problem: the level has exactly 3 groups; each group holds 6 to 8 topics in a row; the last group ends at the last topic (topic 20 of a full level, so topic 20 is always a key topic); a topic has at most 2 builds-on links; and each link points down the ladder, never to the topic itself or to a later topic or level. A link to a topic that no test covers is refused from UNI-313.
4. The display codes come from the positions of the rows that are not retired: topic N is `<level name>-N` (`3-11`), and the sheets have the odd front pages 1, 3, ... 399 in topic order (topic 11, sheet 3 starts on page 205). The stored `code` and `first_page` do not count.
5. `freezeBank(..., { requireFullLevel: true })` runs every check of a full level (`docs/workbook-v2-engine.md`, "The freeze"): 20 topics of 10 sheets, every reference resolves, rows do not get easier down a side, answer kinds that marking reads, fit and own-slot ink. Its capacity report comes back with the snapshot; a row with fewer than 2 attempts without a repeat warns and does not refuse.
6. The snapshot is the content only. Its items are written with `bank_freeze_level` in one transaction, under a lock of the level row, which checks the rules again: the level has not changed since it was read, the level name is a number, the version is the next one (of two concurrent freezes, one is refused), every item is approved at its current revision, the ladder keeps its rules (`ladderStoreProblem` has the words; groups are checked when the level has a list of them, since step 2 refuses a level with none), and the items are exactly the items of the working copy. The function builds those items in SQL, the level header and topics included, as `frozenItems` builds them in TypeScript, and refuses any item that differs in kind, key, position or content. It then checks that each item hash, the manifest hash and the content hash are the hashes of the canonical JSON (`bank_canonical_json` gives the text of `canonicalJson`; a number that JavaScript writes with an exponent makes the check fail closed). The memory store makes the same checks with the same words (`snapshotWriteProblem`). Each refusal is SQLSTATE `PT409` (never `40001`).

## Read a snapshot

Snapshot names use the level ID and version when they fit in 64 characters. A longer name uses part of the level ID, the version and a 24-character hash. The level and sheet IDs stay the same.

`readSnapshot(store, snapshotId)` gives the whole snapshot. It checks each item against its hash, the items against the manifest hash, and the snapshot against its content hash, so `buildBook` gives the same record, PDF and page images as from the frozen file. `readBookSnapshot(store, snapshotId, sheetIds)` reads only the header, the topics, the word problems and the book's sheets. It also reads the manifest of the whole snapshot (every item without its content) and refuses a part unless the manifest matches the manifest hash and the item count, every item read is listed in it with the same place and hash, and every item that is not a sheet is there. Build the book with `buildBook({ snapshot: part.snapshot, book, whole: part.whole })`: `whole` is the id and hash of the whole snapshot, so the record, input hash, PDF and page images are the same as from the frozen file, and its `partHash` is the hash of the part that was checked, so `buildBook` refuses any other part (one changed after the read, say).

**Timing check:** `POST /api/workbook-v2-snapshot-read` with `Authorization: Bearer <CRON_SECRET>` and `{"snapshotId": "<uuid>", "sheetIds": [...]}` (1 to 60 different ids) reads one book's rows from Supabase inside the Vercel function. It answers `{ httpStatus, snapshotId, sheetCount, rowCount, payloadBytes, totalMs, parts: { snapshotMetaMs, itemsReadMs, assembleMs, overheadMs } }`. Each part rounds down and the total up, so the parts add up to `totalMs`. It writes nothing; 404 for an unknown snapshot, and in production unless `WORKBOOK_V2_TEST_PUBLISH=on`. A body over 8 KB answers 413 before it is parsed, and a read that takes more than 10 seconds answers 504 and is aborted: the request that runs stops, and no further page is read (a statement already running in Postgres still ends on its own).

## Stores

`BankStore` has `readLevel`, `writeLevel` and `exportLevelDraft`, and for reviews and snapshots `readReviews`, `addReview`, `readSnapshots`, `readSnapshotMeta`, `readSnapshotItems`, `readSnapshotManifest` and `writeSnapshot` (the reads take an optional abort signal). `memoryBankStore()` keeps the rules of `bank_write_level` and `bank_freeze_level` in memory, and its review and snapshot rows are frozen. `supabaseBankStore(db)` needs a client with the secret key, and reads each table in pages of 1,000 rows (the PostgREST cap).

## Tests

`bank-store.test.ts` runs one contract on the memory store and on the Supabase store over a fake PostgREST with the 1,000-row cap. The hosted SQL probes below roll back their synthetic rows. They need no service-role delete access. `import-draft.test.ts` tests the git rule and the statuses of the plan.

`freeze-level.test.ts` runs the freeze contract on the memory store and on the fake PostgREST: a synthetic full level of 200 invented sheets with a made-up source in every note, an edit that needs a new approval, the freeze, no `basis` or source in any item, and books built from the frozen file, the whole stored snapshot and one book's rows, compared byte for byte with equal records (with the pinned Typst when it is installed). It also refuses a same-revision edit, a review of another revision, every changed snapshot item, a second concurrent version, a false item, manifest or content hash, an item added or changed after the freeze, and a book part changed after its read, each ladder refusal (no groups, 2 groups, a group of 5 or 9 topics, a group with no key topic, a last group that stops short, a link to the topic itself or up the ladder, 3 links) in `freezeLevel` and in the snapshot write, and reads a snapshot of more than 1,000 items in pages. It never runs on the live project, because snapshot rows can never be deleted. Probe the live tables only inside one transaction that ends in an error or a rollback, and then count that no `synth-test-*` row is left. `supabase/tests/bank_freeze_hosted.sql` and `supabase/tests/bank_freeze_integrity_hosted.sql` are such probes. The race of a delete in flight while the same key is inserted needs two sessions, so it was checked on a local Postgres with the bank migrations: before `20261127231335` the insert went through at the approved revision with new content, and after it the insert waits for the delete and is refused (`comes back at revision 1`).
