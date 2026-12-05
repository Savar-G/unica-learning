-- UNI-322 (A17): the facts step of an Assessment v2 attempt. Additive only; no v1 table or function changes.
--   * assessment_v2_attempts.facts: the 2-minute facts step that opens the test, written while the attempt is in
--     progress (its start time, a write revision, and the facts answered with their times). Null until the step starts.
--     When the test finishes, the facts result is copied into the result column beside the placement.
--   * No name, email or other personal detail: fact answers and times only (D-348). The row's existing grants, row-level
--     security, write fences and cascades cover the column.
alter table public.assessment_v2_attempts add column if not exists facts jsonb;

comment on column public.assessment_v2_attempts.facts is
  'UNI-322: the v2 facts step in progress ({startedAt, revision, session}); null until it starts. The result record copies its result.';
