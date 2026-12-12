-- Push when new ATP / Challenger tournaments are added to the schedule.
-- One switch per account (alert_subscribers, applies to all of its phones) and
-- per signed-out phone (push_devices). On for new people (they can turn it off
-- in the app's Alerts settings); everyone who existed before was switched on
-- by the one-time announcement. Deduped per person and edition
-- in alert_sends / push_device_sends with "push:newtour:<edition id>" keys.
--
-- Also applied lazily at runtime by ensureSubscriberTables() and
-- ensurePushTables(), so applying this file by hand is optional.

alter table alert_subscribers add column if not exists new_tournament_push boolean not null default false;
alter table push_devices add column if not exists new_tournament_push boolean not null default false;
alter table alert_subscribers alter column new_tournament_push set default true;
alter table push_devices alter column new_tournament_push set default true;
