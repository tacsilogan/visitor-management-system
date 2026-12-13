-- Gate types and sites (GATE_TYPES.md). A campus of two sites across a street, each with its own
-- gates, where some gates are a way in only or a way out only:
--   * campus_places.gate_use: what a gate is for. both (the default, so existing gates don't
--     change), in (visitors come in here, the app never sends anyone out this way), or out.
--   * campus_places.site: which part of the campus a gate belongs to ("Old Site", "New Site").
--     Empty means not set. Only gate rows use these two columns.
--   * campus_office_sites: which site each office is on, set on the office's page in Campus map.
--     The campus outline covers both sites, so the system can't tell them apart on its own.
--   * campus_routes.office_code may be empty: a crossing between two gates (end_label names the
--     gate it ends at), recorded on the Gates page. It joins the walkways of the two sites.
--   * gate_passes: every time a guard let a visitor through a gate on the way to their next stop,
--     let them in for it, checked them in or checked them out, and at which gate.
-- Import after step_photo_originals_migration.sql. Safe to run again.
SET NAMES utf8mb4;

ALTER TABLE `campus_places`
  ADD COLUMN IF NOT EXISTS `gate_use` enum('both','in','out') NOT NULL DEFAULT 'both' AFTER `name`,
  ADD COLUMN IF NOT EXISTS `site` varchar(60) NOT NULL DEFAULT '' AFTER `gate_use`;

CREATE TABLE IF NOT EXISTS `campus_office_sites` (
  `office_code` varchar(16) NOT NULL,
  `site` varchar(60) NOT NULL,
  `updated_by_user_id` int(11) DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`office_code`),
  CONSTRAINT `fk_campus_office_sites_office` FOREIGN KEY (`office_code`) REFERENCES `offices` (`code`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_campus_office_sites_updated_by` FOREIGN KEY (`updated_by_user_id`) REFERENCES `app_users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

ALTER TABLE `campus_routes`
  MODIFY `office_code` varchar(16) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `end_label` varchar(100) NOT NULL DEFAULT '' AFTER `start_label`;

CREATE TABLE IF NOT EXISTS `gate_passes` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `appointment_id` int(11) NOT NULL,
  `visit_id` int(11) DEFAULT NULL,
  `action` enum('check_in','let_through','let_in','check_out') NOT NULL,
  `gate_name` varchar(100) NOT NULL,
  `gate_site` varchar(60) NOT NULL DEFAULT '',
  `gate_use` enum('both','in','out') NOT NULL DEFAULT 'both',
  `user_id` int(11) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_gate_passes_appointment` (`appointment_id`, `id`),
  KEY `idx_gate_passes_created` (`created_at`),
  CONSTRAINT `fk_gate_passes_appointment` FOREIGN KEY (`appointment_id`) REFERENCES `appointments` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_gate_passes_user` FOREIGN KEY (`user_id`) REFERENCES `app_users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
