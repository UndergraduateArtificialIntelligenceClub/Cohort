-- A deadline's weight must be a real percent: 0 to 100, or empty when the syllabus doesn't say.
-- Run after 20261204110000_library_privacy.sql, and after the frontend from the same pull request is deployed
-- (it turns an impossible weight into "unknown" before saving, so an upload can't be refused). Safe to run twice.
--
-- Why: the app's own form already only takes 0 to 100, but the table took any number. Anyone logged in could
-- save two deadlines of their own through the API with a weight like 1e308. On Sunday mornings the week summary
-- adds up each week's weights (hell_week_for() in 20261203150000_more_notifications.sql), the sum overflowed,
-- and since every kind of notification is claimed in one step (claim_due_notifications), that step failed for
-- everyone from 10 AM to 2 PM: nobody got their week summary, and reminders and study buddy alerts were held
-- back until 2 PM. A huge negative weight did the same.
--
-- NaN and infinity are refused too: in Postgres NaN counts as bigger than every number, so it fails "<= 100".
-- Every saved deadline was between 0.5 and 40 when this was written, so adding the check refuses no saved row.
-- If it ever does fail here, find the rows with:
--   SELECT id, user_id, course, title, weight FROM public.deadlines WHERE NOT (weight >= 0 AND weight <= 100);

ALTER TABLE public.deadlines DROP CONSTRAINT IF EXISTS deadlines_weight_range;
ALTER TABLE public.deadlines
    ADD CONSTRAINT deadlines_weight_range CHECK (weight IS NULL OR (weight >= 0 AND weight <= 100));
