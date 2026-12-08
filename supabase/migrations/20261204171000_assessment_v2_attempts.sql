-- UNI-316 (A11): the Assessment v2 attempt tracer. Additive only; no v1 table or function changes.
--   * assessment_v2_attempts: one placement test taken on the v2 engine. Before a parent claims it, a row holds only the
--     grade, the pinned rules and ladder, the result and team-only flags (D-348: no first name, no email, ever). The
--     opaque attempt token lives in the browser; only its SHA-256 hash is stored.
--   * assessment_v2_answers: one row per answered question, in order. A question is asked at most once per attempt.
--   * Claimed rows carry parent_id and child_id; family and child deletion remove them through cascades and the write
--     fences. Unclaimed rows (parent_id null) are deleted after 7 days by a later job (A13), using the started_at index.
--   * children.country / children.subdivision: the child's region for A13 (nullable, filled later).
--   * Service role only: row-level security on, no browser grants, no browser policies.

create table public.assessment_v2_attempts (
  id uuid primary key default gen_random_uuid(),
  access_token_hash text not null check (access_token_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'in_progress' check (status in ('in_progress', 'completed', 'expired')),
  grade integer not null check (grade between 3 and 12),
  seed integer not null,
  rules_version text not null,
  rules jsonb not null,
  ladder_versions jsonb not null,
  started_at timestamptz not null default now(),
  last_answer_at timestamptz,
  resume_until timestamptz not null,
  completed_at timestamptz,
  result jsonb,
  flags jsonb,
  parent_id uuid references public.parents (id) on delete cascade,
  child_id uuid,
  claimed_at timestamptz,
  report_only boolean not null default false,
  constraint assessment_v2_attempts_child_fkey foreign key (child_id, parent_id) references public.children (id, parent_id) on delete cascade,
  constraint assessment_v2_attempts_owner_check check ((parent_id is null and child_id is null) or (parent_id is not null and child_id is not null)),
  constraint assessment_v2_attempts_completed_check check (status <> 'completed' or (completed_at is not null and result is not null))
);
create index assessment_v2_attempts_unclaimed_started_idx on public.assessment_v2_attempts (started_at) where parent_id is null;
create index assessment_v2_attempts_parent_child_idx on public.assessment_v2_attempts (parent_id, child_id, started_at desc) where parent_id is not null;

create table public.assessment_v2_answers (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.assessment_v2_attempts (id) on delete cascade,
  position integer not null check (position >= 0),
  level_id text not null,
  topic_id text not null,
  question_id text not null,
  boxes jsonb not null check (jsonb_typeof(boxes) = 'array'),
  "right" boolean not null,
  time_ms integer not null check (time_ms >= 0),
  away_count integer not null default 0 check (away_count >= 0),
  away_ms integer not null default 0 check (away_ms >= 0),
  answered_at timestamptz not null default now(),
  constraint assessment_v2_answers_position_key unique (attempt_id, position),
  constraint assessment_v2_answers_question_key unique (attempt_id, question_id)
);

-- The family and child write fences (both skip a row whose parent_id and child_id are null).
create trigger fence_family_write before insert or update on public.assessment_v2_attempts for each row execute function public.fence_family_write();
create trigger fence_child_delete_write before insert or update on public.assessment_v2_attempts for each row execute function public.fence_child_delete_write();

alter table public.assessment_v2_attempts enable row level security;
alter table public.assessment_v2_answers enable row level security;
revoke all on public.assessment_v2_attempts, public.assessment_v2_answers from public, anon, authenticated;
grant all on public.assessment_v2_attempts, public.assessment_v2_answers to service_role;

-- A13: the child's region (Canada or the United States, and the province or state).
alter table public.children add column if not exists country text null check (country in ('CA', 'US'));
alter table public.children add column if not exists subdivision text null;
