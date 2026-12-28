-- Walk-in times (PEOPLE_AND_WALKINS.md): a walk-in takes the office's next free time, so other
-- visitors no longer see that time as free. It is kept for 15 minutes for the guard's scan and
-- opens again when nobody comes. Safe to run more than once.
SET NAMES utf8mb4;

ALTER TABLE `appointments`
  ADD COLUMN IF NOT EXISTS `time_start_at` datetime DEFAULT NULL COMMENT 'The office time a walk-in takes' AFTER `scheduled_end_at`,
  ADD COLUMN IF NOT EXISTS `time_end_at` datetime DEFAULT NULL AFTER `time_start_at`,
  ADD COLUMN IF NOT EXISTS `time_kept_until` datetime DEFAULT NULL COMMENT 'NULL = sure: the visitor is at the office' AFTER `time_end_at`,
  ADD COLUMN IF NOT EXISTS `time_lost_at` datetime DEFAULT NULL COMMENT 'When the kept time opened to others again' AFTER `time_kept_until`,
  ADD COLUMN IF NOT EXISTS `time_after_scan` tinyint(1) NOT NULL DEFAULT 0 COMMENT 'No time and no word to the office before the guard scans the pass' AFTER `time_lost_at`,
  ADD COLUMN IF NOT EXISTS `walk_in_device` char(64) DEFAULT NULL COMMENT 'Hash of the phone that made the walk-in' AFTER `device_name`,
  ADD KEY IF NOT EXISTS `idx_appointments_office_time` (`office_code`,`time_start_at`),
  ADD KEY IF NOT EXISTS `idx_appointments_walk_in_device` (`walk_in_device`,`created_at`);
