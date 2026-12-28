-- One visit, many offices (ONE_VISIT.md): a visitor who is inside can go on to more offices with
-- no other pass and no other scan at the gate. Import after walk_in_times_migration.sql and
-- gate_types_migration.sql. Safe to run more than once.
SET NAMES utf8mb4;

ALTER TABLE `appointments`
  ADD COLUMN IF NOT EXISTS `added_by` enum('visitor','office','guard') DEFAULT NULL COMMENT 'Who added this office while the visitor was inside' AFTER `stop_number`,
  ADD COLUMN IF NOT EXISTS `added_by_office` varchar(16) DEFAULT NULL COMMENT 'The office that sent the visitor on' AFTER `added_by`,
  ADD COLUMN IF NOT EXISTS `done_how` varchar(24) DEFAULT NULL COMMENT 'Done by itself: next:CODE = that office received them, gate = they left this site' AFTER `completed_by_user_id`;

ALTER TABLE `visits`
  ADD COLUMN IF NOT EXISTS `paused_at` datetime DEFAULT NULL COMMENT 'Out for now: they come back today for a later office' AFTER `checked_in_by_user_id`;

ALTER TABLE `gate_passes`
  MODIFY `action` enum('check_in','let_through','let_in','check_out','out_for_now','back') NOT NULL;

-- What a visit looked like before a tap that staff can take back for a few minutes.
CREATE TABLE IF NOT EXISTS `visit_undo` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `visit_id` int(11) NOT NULL,
  `action` varchar(20) NOT NULL COMMENT 'received, done or sent',
  `user_id` int(11) DEFAULT NULL,
  `before_json` longtext NOT NULL,
  `after_json` longtext NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `undone_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_visit_undo_visit` (`visit_id`,`id`),
  CONSTRAINT `fk_visit_undo_visit` FOREIGN KEY (`visit_id`) REFERENCES `visits` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_visit_undo_user` FOREIGN KEY (`user_id`) REFERENCES `app_users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
