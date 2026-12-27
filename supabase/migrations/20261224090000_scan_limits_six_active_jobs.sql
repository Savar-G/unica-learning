-- Scan speed: six scan jobs per family at a time instead of two. Sent photos are then marked up to four at once, with room
-- left for page checks. The number of model calls and their cost do not change. Each call still holds its full worst-case
-- amount against the monthly cap while it runs. Additive: one value in the singleton row; the app reads it, so this can be
-- applied before or after the app deploys, and set back to 2 at any time.
update public.scan_limits set active_jobs = 6 where singleton and active_jobs = 2;
