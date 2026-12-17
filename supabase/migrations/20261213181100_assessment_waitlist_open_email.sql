-- One opening notice per address, even if it joined for both grades or later rejoins.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table public.assessment_waitlist_open_email_claims (
  recipient_hash text primary key,
  claimed_at timestamptz not null default now(),
  provider_email_id text
);

alter table public.assessment_waitlist_open_email_claims enable row level security;
revoke all on table public.assessment_waitlist_open_email_claims from public, anon, authenticated, service_role;

commit;
