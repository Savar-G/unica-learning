-- UNI-284: founder sign-off of a reference level's curriculum, and the opening sheets the team still has to photograph.
-- Service-role only, like bank_reference_topic_methods: browser roles (anon, authenticated) have no access. Written by
-- POST /api/admin/curriculum after the admin check.

-- One row for each founder's approval: of one topic, of the whole level, or of skipping the steps of the topics that
-- review an earlier level. topic_number is 0 for the two level-wide scopes, so the primary key has no null.
create table public.bank_curriculum_signoffs (
  level text not null check (level ~ '^[0-9A-Z]{1,8}$'),
  scope text not null check (scope in ('topic', 'level', 'prior_review_skip')),
  topic_number integer not null check (
    (scope = 'topic' and topic_number between 1 and 99)
    or (scope in ('level', 'prior_review_skip') and topic_number = 0)
  ),
  founder text not null check (founder in ('savar', 'cedric')),
  approved boolean not null default false,
  note text not null default '' check (char_length(note) <= 500),
  updated_by uuid not null references auth.users(id),
  updated_by_email text not null default '',
  updated_at timestamptz not null default now(),
  primary key (level, scope, topic_number, founder)
);

alter table public.bank_curriculum_signoffs enable row level security;
revoke all on public.bank_curriculum_signoffs from public, anon, authenticated;
grant all on public.bank_curriculum_signoffs to service_role;

-- A missing opening sheet of a level: still needed, or photographed and sent to the team.
create table public.bank_curriculum_missing_sheets (
  level text not null check (level ~ '^[0-9A-Z]{1,8}$'),
  sheet_code text not null check (sheet_code ~ '^[0-9]{1,4}[ab]$'),
  status text not null default 'needed' check (status in ('needed', 'sent')),
  updated_by uuid not null references auth.users(id),
  updated_by_email text not null default '',
  updated_at timestamptz not null default now(),
  primary key (level, sheet_code)
);

alter table public.bank_curriculum_missing_sheets enable row level security;
revoke all on public.bank_curriculum_missing_sheets from public, anon, authenticated;
grant all on public.bank_curriculum_missing_sheets to service_role;
