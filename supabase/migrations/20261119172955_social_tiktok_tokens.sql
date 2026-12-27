-- Rotating TikTok credentials are never part of the admin's social data.
-- Record of a change applied to production on 2026-11-19 (registry 20261119172955). Do not apply it again.
-- 2026-12-27: begin / set local lock_timeout and statement_timeout / commit added for the repo guard. The DDL is unchanged.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table public.social_tiktok_tokens (
  business_id text primary key,
  access_token text not null,
  refresh_token text not null,
  access_expires_at timestamptz not null
);

alter table public.social_tiktok_tokens enable row level security;
revoke all on table public.social_tiktok_tokens from public, anon, authenticated, service_role;
grant select, insert, update on table public.social_tiktok_tokens to service_role;

commit;
