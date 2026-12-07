-- Prune pg_cron history and cap future growth (cron.job_run_details grew to 39 MB / ~30k rows
-- because pg_cron never deletes historical run rows by default). Also align scan-photo-expiry
-- with the 15-minute scan-photo-cleanup cadence (which already calls expire_scan_photos() too).

delete from cron.job_run_details
where start_time < now() - interval '7 days';

do $$
declare
  v_jobid bigint;
begin
  select jobid into v_jobid from cron.job where jobname = 'prune-cron-job-run-details';
  if v_jobid is not null then
    perform cron.unschedule(v_jobid);
  end if;
end $$;

select cron.schedule(
  'prune-cron-job-run-details',
  '0 9 * * *',
  $$delete from cron.job_run_details where start_time < now() - interval '7 days';$$
);

do $$
declare
  v_jobid bigint;
begin
  select jobid into v_jobid from cron.job where jobname = 'scan-photo-expiry';
  if v_jobid is not null then
    perform cron.alter_job(v_jobid, schedule := '*/15 * * * *');
  end if;
end $$;
