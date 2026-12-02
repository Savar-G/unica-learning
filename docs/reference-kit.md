# Reference Photo Extraction Kit

Read photos of printed reference worksheet pages into validated reference records (`src/lib/reference-record/`), using two independent model families in parallel and a structured comparison report.

## Private Folders Only

All raw photos, prepared photos, reader outputs, final records, reports, and views must stay in private folders outside this public repository and outside any git repository. Every kit command enforces `assertOutsideRepo` and writes directories with mode `0700` and files with mode `0600`. Never copy real page text, publisher names, or people's names into this repository.

## One Command: `reference:extract`

```bash
npm run reference:extract -- \
  --photos /private/raw-photos \
  --out /private/work \
  --source <key> \
  [--reader-a codex] \
  [--reader-b claude] \
  [--model-a <id>] \
  [--model-b <id>] \
  [--allow-small] \
  [--force] \
  [--limit <n>]
```

- `--photos`: folder of raw photos (sorted by name, not recursive). Supports `.jpg`, `.jpeg`, `.png`, `.webp`, `.heic`, and `.heif` when `sharp` can decode them. Each original file is read once without following symlinks (regular files only). Unreadable files get status `unreadable_image` and do not stop the run.
- `--out`: private work folder outside any git repository.
- `--source`: source slug matching `^[A-Za-z0-9]+$`.
- `--reader-a` (default `codex`) and `--reader-b` (default `claude`): must be two different model families. Passing a `--model-a` or `--model-b` id that belongs to the other family is refused.
- `--allow-small`: read photos whose long side is under 1600 px or whose short side is under 600 px anyway.
- `--force`: run both readers again, also when valid readings exist. A new valid reading replaces the old one; a failed read keeps the old valid reading. The photo of a page that a person checked is not read again (also when the check does not count now); the run prints one line for it. A new photo of that page (another digest) is read. To be skipped, the page must have its record in `final/`.
- `--limit <n>`: read only the first `n` sorted photos in the folder. The other photos and their readings stay as they are.

Each photo is prepared, read by both readers in parallel (5-minute timeout per call, one validation retry, computed answers applied where exact, `not_stated` refused from readers), and compared once all photos finish.

The counts at the end of the run and the list of pages sent to a person hold the same pages, also a kept page with no reading or no photo in this run.

Exit code is `0` when the run completes (even if some photos fail) and `1` for a usage error or when no photo could be prepared. A reader folder that holds readings of another model family is refused; use a new `--out` folder.

Computed answers: code computes the answer of each item from its expression and writes it into the answer places (not `checkbox`, and not a `work_area` alongside another response) with `answer_source: "computed"`. When a question item's only response is a `work_area` (no answer place printed and the question does not end with "="), that `work_area` counts as answer-bearing: an exact computable item writes its computed value there, and leaving it null counts as an empty answer place. For a sole `work_area` response or a word problem, a division that is not exact (has a remainder) is not computed (it may want a decimal or a remainder); its stored answer stays and gives no `answer_differs` note (while leaving it null still counts as an empty answer place).

- Answer places of a division that are all named `quotient` or `remainder` (one each) get that part.
- One answer place gets the value. When that place names a decimal place (`ones`, `tens`, `hundreds`, `thousands`, `ten thousands`), it gets the digit of that place.
- Several answer places that each name a different decimal place get one digit each, when the value is a whole number that fits. A higher place that the value does not reach stays as it is; a "0" there is correct.
- Several answer places with no `place` (or only some with a `place`): when an `answer_boxes` scaffold that applies to the item lists as many `places`, those places are used in order for the places that have no name, provided every name that is present agrees with the scaffold (the names are not written into the record). Otherwise every place gets the value only when no `answer_boxes` scaffold of the item prints more than one box and every stored answer in those places already is the value (empty places are allowed).
- In all other cases the stored answers are kept and the report has a note. The page goes to a person, except when code cannot compute every value of the item or can prove the stored answers (see "Answers That Both Readers Can Get Wrong").
- An answer with `answer_source: "printed"` keeps its value and source; a printed answer that is not the computed value gets a note.
- A division never gets one value in several answer places with no `place`: the places can be a quotient and a remainder, so the stored answers are kept.
- One rule says which answers are equal, in answer places, checkboxes, working space and worked examples: thousands commas ("1,000"), any minus sign, leading zeros ("05"), zeros at the end of decimals ("5.0"), spaces and case at a remainder ("4r1", "4 r 1", "4 R1") and a first "=" make no difference. The kit reads numbers in the English format: a comma groups thousands and a point is the decimal mark. It is not for sheets that use a decimal comma.

## Running Again

A person runs the command again after a failure, after adding photos, after replacing a photo, or with `--limit`. A second run never loses earlier work:

- A reader that has a valid reading for the photo digest is not run again (unless `--force`). Only the missing reader runs.
- The photo of a page that a person checked is not read again, also with `--force`. The run output and the report say "kept: checked by a person", or "kept: a person must check this page again" when the check does not count now (see "A Checked Page Is Tied to Its Photo and Its Text"). With `--force` the line ends with "(--force does not read this photo again)". These lines come at the end of the run, after the comparison: a photo that is read later can take the page id, so a line says "checked by a person" only when the report says it too. To read the photo again, first remove the record file of the page from `final/`: this lets go of the person's record. Another photo that gives the id of a checked page (another digest than the one of the check) is read like each other photo: a normal run reads it when a reading is missing, and `--force` reads it again. When the page has no saved digest, no photo of the page is read again. Even when the photo list or the reader runs are missing, `reference:extract` finds a saved check by its photo hash, keeps the photo, and writes its page id into the photo list when that entry has none. If the photo list or a run names another page id for that photo, or two saved checks share one photo hash, the photo is still kept without guessing and any existing photo-list entry stays as it is.
- While a reader of a photo runs, that page's readings, final record, and view wait in a new private folder (mode `0700`) in the OS temp folder, and the photo is taken out of both `run.json` files. When the readers finish, every old file that a new reading did not replace goes back, also after an error. If the process is killed, the files stay in that folder (`unica-ref-shelter-*`); its `paths.json` lists where each file belongs. The record of a page that a person checked never goes there: it stays in `final/`, and the shelter stops the run when it is asked to take one. Extract never asks for it, also when a photo gives the page id in other letter case.
- `run.json` of each reader is merged by photo digest, so a run changes only the photos it selected.
- Two photos with the same bytes: the later one gets status `duplicate_photo`, is not read, and is listed in the report with both original names.
- The photos folder is the truth. At the start, every photo of the folder (not only the `--limit` selection) is prepared to learn its digest. A photo that has readings or a manifest entry but is no longer in the folder (removed, or replaced by a new photo) loses its prepared file, manifest entry, readings, final record, and view, and is listed under "Removed photos". The photo of a check (its digest is in `checked-pages.digests`) is kept with its readings while the record of the check is in `final/`, also when no other note names the photo. Another removed photo of that page is not kept. When a checked page has no saved digest, each photo of the page is kept. The record of a checked page is never removed, also when a removed photo gives its page id in other letter case. A photos folder with no readable photo deletes nothing.

## Photos From a Design Board

The team keeps the reference photos on a design board with one section for each level. The skill `reference-extract` (`.agents/skills/reference-extract/SKILL.md`) lets an AI coding session do the whole run from a board link and a level: it lists the board, downloads the photos and runs `reference:extract`.

- `npm run reference:board -- --plan --listing <file> --level <level> --out <work-folder>` reads the text listing of the board page, finds the section whose name holds "Level <level>", and writes `board-plan.json` (one entry for each photo, with a file-name stem). The source key is the word before "Level" in the section name.
- The session saves every image of each photo as `<work-folder>/downloads/<stem>__<n>`. One photo on the board can hold a full-size original and a small preview.
- `npm run reference:board -- --pick --out <work-folder>` prefers downloads that pass the size rule (at least 1600 px on the long side and 600 px on the short side) and keeps the one with the most pixels in `<work-folder>/photos-in`; only when none passes does it keep the one with the most pixels and list it as too small to read (along with photos that have no image).

## Too-Small Rule

After applying EXIF rotation, converting to JPEG (quality 90, 4:4:4), and stripping all metadata (EXIF, GPS, ICC, XMP, embedded thumbnail) with no crop and no resize, any photo whose long side is under `1600` pixels or whose short side is under `600` pixels is marked `too_small` (the same helper is used by `reference:board --pick`). It is not sent to a reader and is listed by its original file name and pixel size in `final/report.md` so a person can supply the full-size photo. Pass `--allow-small` to read it anyway.

## Reader Isolation Rule

For each photo, reader A and reader B run at the same time (`Promise.all`), each in its own fresh temporary directory containing only `page.jpg`. Original file names never enter a reader prompt or CLI argument. Both results stay in memory and are written to `<out>/reader-a/` and `<out>/reader-b/` only after both calls finish, so neither reader can see the other reader's record of the same photo while running.

- `claude` runs with `-p --output-format text --restricted --safe-mode --strict-mcp-config --no-session-persistence --disable-slash-commands --tools Read --allowedTools Read --permission-mode dontAsk` and `cwd` set to the temp folder.
- `codex` runs with `exec -i <temp>/page.jpg -s read-only -C <temp> --skip-git-repo-check --ephemeral --ignore-user-config --ignore-rules --color never` (plus `-o <temp-last-message>` and `-` for stdin prompt).

## Folder Layout (all outside any git repo)

```text
/private/work/
  prepare.json                  # too_small and unreadable photo lists
  photos/
    <12hex>.jpg                 # EXIF-rotated, metadata-stripped JPEG
    photos-manifest.json        # { version: 1, photos: [{ file, sha256, original_name, width, height, source_ref? }] }
  reader-a/
    reader.json                 # { family, model }
    run.json                    # per-photo status, photo_sha256, original_name, notes, note_details
    <source>-<level>-<sheet>.json
    <source>-<level>-<sheet>-<12hex>.json  # when another photo already has the first name
    <12hex>.invalid.json        # written only when invalid twice
  reader-b/
    reader.json
    run.json
    <source>-<level>-<sheet>.json
  final/
    <source>-<level>-<sheet>.json
    status.json                 # { "<source_ref>": "machine_read" | "agreement_accepted" | "double_read" | "human_checked" }
    checked-pages.digests       # { version: 1, pages: [{ source_ref, record_sha256, photo_sha256 }], checked_before: [source_ref] }
    report.json                 # full structured diff report
    report.md                   # human-readable review checklist
  final-view/
    <source>-<level>-<sheet>.md # rendered Markdown view per page
```

Nothing else named `*.json` is written in `final/` besides the page records, `status.json`, and `report.json`. The digest file holds JSON but its name does not end in `.json`: an older kit deletes each other `.json` file in `final/`, and an older import reads it as a page record. The digests are not in `status.json`, because that file stays a map of text.

## Page Statuses

- **`machine_read`** (sent to a person): Only one valid reading exists, both readers used the same model family, the two readings came from different photo digests, the readers disagree on which page the photo is (`readers disagree on the page`: any difference in `source_ref` or `kind` at any agreement percentage; still counts as one disagreement in the agreement count), a stored answer conflicts with the answer computed from its expression (`answer_differs`, for item responses and for the shown answers, answer steps and remainder steps of a worked example; these are never overwritten and are not checked by `reference:check`), either reader gave a concrete answer that differs from the computed answer (`a reader's answer differs from the computed answer`, kept in `run.json` `note_details` with a fallback to the `notes` text for older runs, plus any reader-only worked-example conflict), the stored answers of an item do not fit the computed answer (`stored answers do not fit the computed answer`), a printed line does not say what the expression says (`printed line differs from the expression`), an answer place is empty (`empty_answer`), the two readers disagree on any answer (`readers disagree on an answer`: any difference on an answer-bearing item `answer`, a worked-example `shown_answer`, a worked-example `answer` or `remainder` step, a one-sided entry that contains an answer, or an `"unclear"` answer that code replaced with a computed value at read time from either reader, recorded as `unclear_filled` in `run.json` `note_details` with no text fallback for older runs, at any agreement percentage; `checkbox` and secondary `work_area` slots are not answers; an empty answer place that code filled is not a disagreement), the two readers disagree on any expression (`readers disagree on an expression`: any difference on any part of an item `expr` or worked-example part `expr` except `wording` on `notation.figure`, which counts as agreement, or any one-sided entry that contains an expression even when it has no answer, at any agreement percentage), a person edited the final record and has not checked it yet, a person checked the page and the check does not count now, there are no compared fields, or the readers have differences and agree on under 90% of compared fields.
- **`agreement_accepted`** (accepted by the 90% rule): Two valid readings from two different model families read the exact same prepared photo digest (`photo_sha256`), agree on at least 90% of compared fields (after the normalisers, using exact integer comparison `agreed * 10 >= compared * 9`), and have at least one difference. None of the stop rules apply (no page identity disagreement on `source_ref` or `kind`, no `answer_differs` on the final record or from either reader on item answers or worked examples, no stored answers that do not fit, no printed line that differs from the expression, no `empty_answer`, no reader disagreement on an answer, no reader disagreement on an expression, and not edited by a person; the stop rules do not change the agreement count). Pages with worked examples or prose (`needs_person_read`) are accepted at 90% or above like any other page; the flag is advisory in the report only. `both_unclear` and `once_read` count as disagreements; `wording` counts as agreement; the item order check counts as one compared field (in both matching and differing order) for each item list in which the two readers share at least two items; with fewer shared items there is no order to compare and nothing is counted. Reader A's values are kept, and the final record lists the JSON paths of the differing fields in `single_read` so downstream tools and the Markdown view show them as not checked. When a differing entry is absent from the final record, `single_read` stores the path of the existing containing list or object (for example `sections[0].items` or `topics`), never an index into it or `[]`. Every `single_read` path resolves to an existing node of the final record. The report still lists every difference on the page.
- **`double_read`**: Two valid readings from two different model families read the exact same prepared photo digest (`photo_sha256`) and agree on 100% of compared fields with no open differences, no `one_unclear` or `both_unclear` fields, no once-read teaching fields, no `answer_differs` conflict on the final record or from either reader (including worked examples), no stored answers that do not fit, no printed line that differs from the expression, no `unclear_filled` read-time answer from either reader, no reader disagreement on an expression, and no empty answer places. Differences in the reader's own wording (`wording`), including on `notation.figure`, count as agreement and do not block `double_read`: reader A's words are kept and both values are listed in the report.
- **Step alignment and wording differences**: Worked-example steps are aligned by longest common subsequence of equal normalized printed text (breaking ties in favour of equal `shows`) before field comparison, with remaining steps between anchors paired in order and leftovers reported as `once_read`. Reader B leftovers carry their insertion index (`insert_before`, with `final_path` pointing to the element to insert before, or `[]` at the end of the list). Reader B's mark `step` numbers are mapped through the alignment to reader A's numbering before marks are compared and in reported reader-B-only marks; a reader B mark on an unmatched step stays unmatched (`once_read`, keeping reader B's step number with `missing_step: true` so the report notes that the step must be added first). Fields that hold words chosen by the reader (mark `description` when `kind` is not `label` or `arrow`, scaffold `description` for `helper_digit`/`partial_working`/`worked_item`/`other`, step `shows_other`, caption `target`, `table_read_aloud.caption_style`, `notation.figure`, and `answer_boxes.places` entries when neither side is a known decimal place, including whole-number and fractional places such as `tenths`/`hundredths`/`thousandths`) produce `wording` differences only when both sides have concrete values that differ and hold the same combined sequence of numbers and math symbols in order (`+`, `-`, `−`, `×`, `÷`, `/`, `=`, `<`, `>`, `≤`, `≥`, `≠`, `%`, `^`, `√`, treating `-` and `−` as one symbol and `≤`/`<=` and `≥`/`>=` as one; differing tokens or order are `value`). Direction fields (`arrow` scaffold `from`/`to` and `arrow` example mark `description`) and printed-text fields stay blocking (`value`); one-sided fields stay `once_read`; a value against `"unclear"` stays `one_unclear`.
- **Pairing of examples, sections and parts**: sections pair by `instruction` and the parts of an example by `caption`. Entries with the same name pair first. The others pair in order, and the pairs never cross. Examples pair by `label`, then by equal content, then in order. Two entries with different names never pair (names are compared after the normalisers; a missing or `"unclear"` name differs from nothing). Two examples at `top` and `foot` never pair. An example that one reader calls `inline` and the other reader calls `top` or `foot` pairs when the labels are the same, or when no value of the two differs. Each entry with no partner is `once_read` (`sections[b:1]` is reader B's second section). It stops the page when it contains an answer or an expression. An entry that only reader B has gets a place in the final record only when it comes right after all entries of reader A and each of these is the same in both readings; otherwise the report gives its neighbours in reader B's own list. When the readers give entries in another order, the report can list an entry as missing that only moved.
- **Place of an answer**: the place name on the response, or else the one that the `answer_boxes` scaffold of the item gives. When the readers give different places (ones, tens, tenths, quotient, remainder, numerator, denominator), they disagree on an answer. A name that only one reader writes is no difference when the scaffold of both readers gives it.
- An **empty answer place** (`empty_answer`) is an answer-bearing response of a question item (`expr` not null) in the final record that holds no answer and no `"unclear"` marker after computed answers are applied (the same rule as `reference:check`). A `checkbox`, or a `work_area` alongside another response, is not answer-bearing; a sole `work_area` response on a question item is answer-bearing. For a record that a person edited or checked, the kept record on disk is used. A higher decimal place that the computed value does not reach is not an empty answer place.
- **`human_checked`**: Set only by `reference:check --photo-compared` after a person reviews and validates a specific page. It stays across future `reference:compare` runs while the record and the photo stay the same, and the check removes any `single_read` list from the record.

The final record holds reader A's content, or reader B's when reader A has none. It applies computed answers by the same rule as `reference:check` so the written file, empty-answer list, and page status agree. When both readers read the same photo, its `readers` list names both readers, reader A first. A question-linked printed working scaffold read only by B can be included on an accepted page with its own `single_read` path. Other B-only entries stay in the report. Each row of `report.json` records `final_photo_sha256`, the hash of the photo that supplied the final text. For a kept record that a person edited or checked, the hash is `null`.

A final record that a person changed by hand is never overwritten with reader A's content. Until the person runs `reference:check` for that page, the page stays `machine_read` and the report says that the file was changed and kept. If the edited record still carries a stale `single_read` list from an earlier accepted run, compare removes `single_read` from the kept record, rewrites its Markdown view from the kept record, and computes answer conflicts and empty answers from the kept record. A checked record that is no longer a valid record is also kept, and the report names it. The report keeps the old hash of an edited record, so `reference:import` refuses an edited page, before and after the next compare, until the person checks it.

### Equivalent notation

The comparison normalizes conventional superscripts, subscripts, roots, inequality symbols, fractions and equation-system delimiters. It preserves grouping and the order of equations. An assignment can match a bare numeric answer when both question readings identify the same single variable. Generic answer slots may split a delimited list differently, with the same values in the same order.

New readings and fresh final records use Unicode powers where the exponent has a Unicode spelling, and `≤` and `≥` for inequalities. Equation solutions include the variable, such as `q = 7`. When the question identifies a single unknown, the kit can add the variable to an unambiguous bare value from an older reading.

The reader transcribes the publisher's printed question and scaffolds. It checks each handwritten final answer against the printed question and stores the correct value. Handwritten working stays out of the record. Printed partial working belongs in `partial_working.printed`, linked to its question. Records with this field require the updated record schema. The schema also accepts older scaffolds with only a description. If rolling back to an older kit, use the matching record outputs from before the upgrade. Compare moves a recognizable legacy `[Sol]` suffix from the question into that scaffold. The shared question can agree even when only one reader supplies the scaffold. When both supply the same printed working, the scaffold also agrees. Trailing empty answer boxes can be optional when they are outside the expression.

A work area alongside answer slots holds no answer. Compare clears any value stored there and repairs the actual answer slots when the printed question and slot layout determine their values. A value in extra work space supplies no evidence for assigning it to a named slot. A sole work-area response still holds the final answer when the page provides no separate slot.

Description-only differences are accepted at any agreement percentage if the evidence checks pass. Conflicting printed questions, expressions, answers or scaffold maths still require review.

### Answers That Both Readers Can Get Wrong

Two readers can agree on a wrong answer. Code checks what it can compute and sends the page to a person at any agreement percentage. Each check looks at the final record and at the reading of each reader. No check stops a page when code cannot compute or read the value (notation, words, units, fractions, mixed signs, a decimal comma).

- **Stored answers that do not fit the computed answer**: code can compute every value of the item, but the values have no place, and code cannot prove the stored answers. They are proved when they are the answers in order (a division may hold its quotient and then its remainder in two places; a linked pair its parts in order), or when each place with no place name holds the whole value, each named decimal place holds its digit (a tenths place "0"), and no digit is missing. Nothing is proved by order when an `answer_boxes` scaffold prints more than one box; the places of a division need an order or names. An item with no answer place at all is listed too. An unexpected number in a checkbox can also be listed. Compare clears misplaced work-area values before running these checks. When the question is stored as notation, its printed line (see below) gives the answer, if that is exact and the stored answers are numbers.
- **Shown answers with several values**: the shown answer of a chain or a linked pair is listed when it is a list of whole numbers and not all the answers in order or the whole chain. One number alone must be one of the answers; a printed term of the chain is not.
- **Answer steps and remainder steps**: a step of kind `answer` (or `remainder`) must print an answer (or remainder) of one of the parts. These forms are read: a number, `= number`, `number = number` (each side must be the answer), an equation that ends with a number, a list for a chain, and `R 2`, `r2`, `R = 2` for a remainder. For a division with remainder, the quotient alone is also right. Nothing is listed when no part can be computed, or when the step can belong to a part that code cannot compute (its shown answer holds that number, or it shows no answer). An equation with two unequal sides is listed with the value of its left side.
- **Printed line differs from the expression**: code reads a printed line only when the whole line is numbers and blanks joined by one and the same sign (`+`, `-`, `×`, `x` with spaces, `*`, `÷`), then `=` that a blank, a quotient blank and a remainder blank, or one number may follow; the same with no `=` and no blank when the form is `vertical` or `bracket`; a chain of three or more numbers and blanks (with `, ` or an arrow between them); or `divisor) dividend` when the form is `bracket`. A blank is `□` or two or more `_`. It never reads a date, a number with more than 15 digits, or an item that a `table_read_aloud` scaffold names. A line that it reads is compared with the expression by structure (another order or another form is not equal), also when the expression is notation that is such a line, and a printed result must be the one that code computes. A line with no expression is listed when it asks for something (it is not printed already solved). In a worked example, the `setup` steps are the printed lines: each one that code reads, in the form of a part, must say what one of the parts says. They are not checked when code cannot read every part, or in an example with relation `table`. When the only part of an example has no expression (or notation), its one setup line gives the answer for the checks above.

What the person does: look at the photo, then correct the printed line, the expression, the answer places or the answers, and run `reference:check`. Answers that are right stay as they are: `reference:check` does not use these checks (only its own rules stop it). A page that a person checked is not changed by them. A page that a person edited stays `machine_read` as before, and its report lists what these checks find in the edited record and in the readings.

### A Checked Page Is Tied to Its Photo and Its Text

`reference:check --photo-compared` saves two SHA-256 digests in `final/checked-pages.digests`: the digest of the record file that it wrote, and the digest of the prepared photo that the photo list names for the page. The command reads and writes no file through a link: a link, a folder or a pipe in the place of a file that it reads or writes, or a link in the place of `final/`, `final-view/` or `photos/`, stops it. It looks at each place that it writes before the first write. The command also stops and writes nothing when the record or the photo changes while it runs, when the photo list names no photo or two photos for the page, when the photo file is missing, or when the photo file does not match the photo list. It writes the record, the view, the digests and then the status, so that a stop at any write leaves a page that is not checked (a page whose record and photo did not change stays as it was).

`human_checked` counts only when both digests still match. `reference:compare` and `reference:import` look each time. When the check does not count, compare gives the page `machine_read`, keeps the record as it is (it never writes over, moves or deletes it), and lists the page under **Pages sent to a person** with one or more of these reasons:

- `record changed after the check`
- `photo changed after the check`
- `photo of the check is missing`
- `photo does not match the photo list` (the prepared photo has other bytes than the photo list gives for it; the page has no photo then, as in the import)
- `checked before the photo check was saved` (the page was checked with an older kit; compare saves no digest for it)
- `check does not count any more (check the page again)` (both digests match, but `status.json` does not say `human_checked`; compare never raises a page to `human_checked`)

`reference:import` refuses the whole run while the text or the photo of such a page does not match its check, also when its status is `machine_read`.

What the person does:

1. When the reason is `photo does not match the photo list`, put the source photo in the photos folder and run `reference:extract`: it makes the prepared photo again. `reference:check` refuses the photo before that.
2. Compare the record with the photo and correct the record.
3. Run `reference:check --photo-compared` for the page. It saves new digests, and the page is `human_checked` again.

In a folder from an older kit, do these steps for each page that was checked before.

When a checked page has no photo any more, put its photo (or a new photo of the same page) in the photos folder, run `reference:extract`, and do steps 2 and 3. If the page still has no photo, run `reference:extract --force`. If that does not help, remove the record file of the page from `final/` and run `reference:extract --force` again: the person's record is then gone, and the page starts from a new reading.

To let go of a checked record, the person first keeps a private backup of its file and then deletes the file in `final/`. The next `reference:compare` writes a new record only when the page has usable readings in `reader-a/` or `reader-b/`. When it has none, put the source photo in the photos folder and run `reference:extract --force`.

When `checked-pages.digests`, `status.json`, `report.json` or the photo list (`photos-manifest.json`) is damaged, `reference:check`, `reference:compare`, `reference:extract` and `reference:import` stop, name the file and write nothing. They read each of these files in one way: a regular file (no link), UTF-8, JSON, with the right shape, with page ids that are valid `source_ref` values and with known statuses. (The import also refuses text that the database cannot store, and two entries of the photo list for one page; compare gives a page id to one entry.) A damaged file never counts as a missing file. Restore it from a copy. When there is no copy, remove the photo list and run `reference:extract`, which makes it again. A missing digest file is an older folder; a `report.json` without `pages` is an older report.

`reference:extract` and `reference:compare` also stop, before any write, when `run.json` or `reader.json` of a reader is damaged or has wrong links: two entries name one file, an entry and its reading give different page ids, a photo name does not match its digest, or the two notes give different model families. `run.json` holds machine readings only: remove it to read the photos again. A damaged record in `final/` counts as a record that a person changed: compare keeps it and sends the page to a person, or stops and names the file when it cannot be matched to a page.

Two page ids that differ only in letter case name one file on some disks. `reference:compare` stops when both have a record file; when one has none, compare takes that id out of `status.json`. `reference:check` stops while `status.json` lists both.

When a person replaces the photo of a checked page in the photos folder, the old prepared photo stays in the work folder. The rule in "Same Page Id for Two Photos" decides which photo has the page id. If the old photo has it, the page keeps its check with the old photo and its text, and the report lists the new photo. If the new photo has it, the page is sent to a person. When the readings name no photo (a `run.json` is lost), the page keeps the photo that it has in the photo list.

One work folder belongs to one `--source` key. A run with another key is refused; use the same key or a new `--out` folder.

## Same Page Id for Two Photos

The compare step uses every valid reading in `reader-a/` and `reader-b/`, not only the photos of the last run, and never stops for content. The page id of a photo is reader A's id (reader B's when reader A has none). When several photos claim one page id, the photo where both readers give that id wins the final record; when several such photos exist (or none), the first by original name wins. Each other photo is listed under "Same page id for two photos" with its original name and both readers' ids. It gets no final record and no `source_ref` in the manifest, and it keeps its readings. The manifest holds at most one entry for each `source_ref`.

## What the Report Shows and Next Steps

`final/report.md` starts with a summary table showing every page, its original photo name, status, agreement percentage (`agreed/compared`), result (`double read`, `accepted by the 90% rule`, `sent to a person` with reason, or `checked by a person`), difference count, wording count, once-read count, both-unclear count, empty-answer count, and whether the page has worked examples or prose (advisory). It ends with **Pages sent to a person**, a short list (also printed to the console at the end of each `reference:compare` and `reference:extract` run) showing each page id, agreement percentage, difference count, and any non-percentage stop reason (or saying plainly when the list is empty). It also lists:

- **Too small to read**: original file names and pixel sizes below 1600 px on the long side or 600 px on the short side.
- **Could not be read**: unreadable images and photos where neither reader produced a valid record, with reasons.
- **Duplicate photos**, **Removed photos**, and **Same page id for two photos**: see "Running Again" and "Same Page Id for Two Photos".
- **Unnamed teaching marks**: every `other` example step, example mark, and practice scaffold with its description, so a person sees what the fixed lists did not name.
- **Kept: checked by a person** and **Removed stale pages**: existing `human_checked` records kept on re-compare and stale non-checked pages cleaned up.
- **Per-page details**: differences (for a numbered page item or contents topic that only reader B has, its neighbours in reader B's own list via `reader_b_after` / `reader_b_before` in `report.json` and `reader b has it after item X and before item Y` in `report.md`, with the same text on every status and no `final_path` or `insert_before`), wording differences (where both readers describe the same thing in other words; reader A's words are kept, or the edited record when a person edited or checked the page; no action needed), once-read teaching fields (including steps, marks, and scaffolds), both-unclear fields, empty answer places (with both readers' answers, or "not available" when the place cannot be found in a reading: its section has no partner and its item number is not unique in both pages), answer conflicts (labelled `final record`), stored answers that do not fit the computed answer, printed lines that differ from the expression (each with the page element, both values and what to do), reader answer conflicts (always listing `reader b`, and listing `reader a` whenever the final record does not already hold reader A's fresh conflicting answer), answer disagreements (listing the answer paths when the readers disagree on an answer), expression disagreements (listing the expression paths when the readers disagree on an expression), reader answer notes, and an advisory note (`Has worked examples or prose...`) whenever a page has an example, example step, word problem, scaffold caption, or figure. On `agreement_accepted`, `double_read`, and `human_checked` pages, no review instructions are shown, with one documented exemption: when a kept `human_checked` file on disk is no longer a valid record and cannot be read, the report asks the person to correct it and run `reference:check`.
- **Locations in the report**: a final-record location is given only where it is exact by construction. On a fresh final record (= reader A's record), entries reader A has keep their exact `final_path`, and once-read scaffolds, examples, steps (with `insert_before` from step alignment, shown as `insert before` on `machine_read` pages), and marks keep their JSON paths (`[]` means the end of that list). A numbered item or contents topic that only reader B has gives no `final_path` and no `insert_before`, and names its neighbours in reader B's own list instead. When the final record is a kept record on disk (person-edited, `human_checked`, or invalid), no `final_path` or `insert_before` is given for any difference; person-edited `machine_read` pages tell the person to find the place in that record, while non-`machine_read` pages show no review instruction.
- **Both-unclear fields**: a person looks at the photo and writes the value, or keeps `"unclear"` and marks the page checked.

What a person does next:

1. Re-run comparison without reading if needed:
   ```bash
   npm run reference:compare -- --work /private/work
   ```
2. Compare each page in `/private/work/final/<slug>.json` with its photo, and edit any page that has open differences, unclear fields, empty answer places, or prose to verify. Then validate and mark it individually (`--page all` is refused):
   ```bash
   npm run reference:check -- --work /private/work --page <source_ref> --photo-compared
   ```
   `--photo-compared` states that a person compared the record with the photo. It ties the page to that photo and that record: after a later change of one of them, the person compares the page and runs this command again. Without it the command changes nothing, names the photo of the page, and exits with an error. The command also changes nothing and lists the items when a stored concrete answer is not what code would write in that place (correct the expression so that it gives the right answer, or correct the answer), or when an answer place is empty (write the answer from the photo, or `"unclear"`). Stored answers that do not fit the computed answer are kept and do not stop the check. It never writes a computed answer over a stored one.

   When an AI compares the full final record with the prepared photo and settles the differences, use `--ai-photo-compared`. This records the exact record and photo digests in `ai-checked-pages.digests`. The record and its transcript status stay as written. Import requires the same photo and record bytes. The human photo check still applies to pages previously checked by a person.
3. Import the finished records and prepared photos into Supabase:
   ```bash
   SUPABASE_URL=... SUPABASE_SECRET_KEY=... npm run reference:import -- \
     --records /private/work/final \
     --photos /private/work/photos
   ```
   A page that is already in the table is not changed. To load a corrected page again, add `--replace`. Run it with `--dry-run --replace` first and read the `replaced:`, `status_lowered:`, and `leftover_photo:` lines. `--replace` never deletes a row or a photo (see `docs/reference-records.md`).
