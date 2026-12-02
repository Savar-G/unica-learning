# ADR 0008: Compute the struggle list on read

- Status: Implemented in UNI-244.
- Date: 2026-12-01
- Source: Workbook generator v2 architecture spec 9.3 and product spec 7.3 and 7.5.

## Decision for architecture spec 9.3

Compute the child's struggle list on each read. Use the issued sheets, stored first-try sheet results, printed answer records and effective first-try marks. Storing a separate list would require another update after each mark change and could leave old results in the review.

The caller gives the child's current bank level. The read uses both the recorded workbook level and the bank's stable sheet IDs. Earlier snapshots of the same level can contribute, including sheets that the bank has since retired. Select the first workbook for each issued attempt before counting evidence.

List a sheet after two issued repeats due to a fail. Use the saved issue reason. For a legacy row without a reason, use the previous attempt's result. A reissue for a missing scan does not count toward this threshold. Include each attempt's result in the list. Separately count distinct sheets with three or more failed attempts, regardless of the review thresholds.

List an item shape after three wrong first tries on that shape. Join the canonical marks to the stored answer records by workbook, printed revision, page and item. Check the sheet and attempt when the mark has a teaching reference. Use the printed shape ID and count a confirmed blank as wrong. An unreadable or pending result contributes no mark. A team decision replaces the effective first try. A child's correction belongs to the second-try record.

The level's `bank_levels.config.struggle` can set `sheetRepeats` and `itemWrongAnswers` independently. A missing setting uses the default. Propagate failed reads. If marking changes during the read, or the stored sheet result is behind its marks, return an error so the caller can wait for current evidence.
