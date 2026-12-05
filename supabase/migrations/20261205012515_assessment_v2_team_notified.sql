-- UNI-324: the team is told about each "Clear" v2 test exactly once, even when a digest day is missed.
-- The team digest lists every finished, claimed "Clear" test whose team_notified_at is null (no day window), and sets
-- team_notified_at only after the digest email is sent. A day with the switch off, a refused send or a capped read
-- leaves the column null, so the test comes in a later digest. Additive; service role only (as the table).
alter table public.assessment_v2_attempts add column if not exists team_notified_at timestamptz null;

comment on column public.assessment_v2_attempts.team_notified_at is
  'When the team digest told the team about this Clear result (UNI-324). Null: not told yet.';

create index if not exists assessment_v2_attempts_clear_unnotified_idx
  on public.assessment_v2_attempts (completed_at, id)
  where status = 'completed' and team_notified_at is null and parent_id is not null and (result->>'status') = 'clear';
