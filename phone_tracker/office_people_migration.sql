-- People to visit (PEOPLE_AND_WALKINS.md): the people of an office a visitor can ask for when
-- booking. They have no account. Office Personnel keep their own office's list; the Admin keeps
-- every office's. Safe to run more than once.
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS `office_people` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `office_code` varchar(16) NOT NULL,
  `full_name` varchar(100) NOT NULL,
  `position` varchar(100) NOT NULL,
  `days` varchar(13) NOT NULL DEFAULT '1,2,3,4,5' COMMENT 'Days visitors can meet them, 1 = Monday',
  `start_time` time NOT NULL DEFAULT '08:00:00',
  `end_time` time NOT NULL DEFAULT '17:00:00',
  `away_from` date DEFAULT NULL,
  `away_through` date DEFAULT NULL COMMENT 'Away until the end of this day',
  `is_shown` tinyint(1) NOT NULL DEFAULT 1 COMMENT 'Visitors can choose this person',
  `agreed_at` datetime NOT NULL COMMENT 'They agreed to have their name and position shown',
  `created_by_user_id` int(11) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_by_user_id` int(11) DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `removed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_office_people_office` (`office_code`,`removed_at`,`full_name`),
  CONSTRAINT `fk_office_people_office` FOREIGN KEY (`office_code`) REFERENCES `offices` (`code`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_office_people_created_by` FOREIGN KEY (`created_by_user_id`) REFERENCES `app_users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_office_people_updated_by` FOREIGN KEY (`updated_by_user_id`) REFERENCES `app_users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Who a visit is for. The name is kept with the visit, so past visits still say who it was after
-- the person leaves the list. person_id has no foreign key: a removed person's row stays.
ALTER TABLE `appointments`
  ADD COLUMN IF NOT EXISTS `person_id` int(11) DEFAULT NULL COMMENT 'office_people.id; NULL = anyone in the office' AFTER `subject`,
  ADD COLUMN IF NOT EXISTS `person_name` varchar(100) DEFAULT NULL AFTER `person_id`,
  ADD COLUMN IF NOT EXISTS `person_before` varchar(100) DEFAULT NULL COMMENT 'Who the visitor first asked for, when the office gave the visit to someone else' AFTER `person_name`,
  ADD KEY IF NOT EXISTS `idx_appointments_person` (`person_id`,`scheduled_start_at`);
