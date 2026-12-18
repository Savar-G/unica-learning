-- Minimal stand-ins for the Supabase platform objects that the migrations reference.
-- Disposable parent-journey fixture only: synthetic rows, no scheduler, no network extension, no storage service.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role fixture_gateway login noinherit;
grant anon, authenticated, service_role to fixture_gateway;
create schema auth;
create schema extensions;
create schema storage;
create schema cron;
create schema net;
create schema vault;
create table auth.users (
  id uuid primary key, email text unique, email_confirmed_at timestamptz, encrypted_password text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  aud text default 'authenticated', role text default 'authenticated',
  raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}'
);
create table auth.identities (id uuid primary key, user_id uuid not null references auth.users on delete cascade,
  provider text not null, identity_data jsonb default '{}');
create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users on delete cascade,
  created_at timestamptz default now(), not_after timestamptz);
create function auth.jwt() returns jsonb language sql stable as
$$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as
$$ select nullif(auth.jwt()->>'sub', '')::uuid $$;
create function auth.role() returns text language sql stable as
$$ select auth.jwt()->>'role' $$;
grant usage on schema auth, storage, extensions to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets,
  name text not null, metadata jsonb, owner uuid, owner_id text, created_at timestamptz default now(),
  updated_at timestamptz default now(), unique (bucket_id, name));
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as
$$ select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
create function storage.extension(text) returns text language sql immutable as
$$ select (regexp_match($1, '\.([^.]+)$'))[1] $$;
-- DDL compatibility only. Nothing executes these jobs.
create table cron.job (jobid bigint generated always as identity primary key, jobname text unique, schedule text, command text);
create table cron.job_run_details (start_time timestamptz);
create view vault.decrypted_secrets as select null::text name, null::text decrypted_secret where false;
create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as
$$ insert into cron.job (jobname, schedule, command) values ($1, $2, $3)
   on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid $$;
create function cron.unschedule(job_name text) returns boolean language sql as
$$ with removed as (delete from cron.job where jobname = $1 returning 1) select exists (select 1 from removed) $$;
create function cron.unschedule(job_id bigint) returns boolean language sql as
$$ with removed as (delete from cron.job where jobid = $1 returning 1) select exists (select 1 from removed) $$;
create function cron.alter_job(job_id bigint, schedule text default null) returns void language sql as
$$ update cron.job set schedule = coalesce($2, cron.job.schedule) where jobid = $1 $$;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
