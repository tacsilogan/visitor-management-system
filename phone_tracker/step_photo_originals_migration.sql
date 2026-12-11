-- Step photos that can be edited again (INDOOR_DIRECTIONS.md, "Step photos"). Admin > Campus map >
-- Inside the building crops, turns, mirrors and straightens a step's photo in the browser. Visitors
-- get only the finished 4:3 picture (photo_path). Kept beside it for the administrator:
--   * photo_original_path: the photo as it was chosen, the right way up and at most 2048 pixels,
--     in uploads/directions like the pictures. Empty for a photo saved before this update; the
--     editor then starts from the picture itself.
--   * photo_edit: how the picture was made from it, as JSON: q quarter turns clockwise, f mirrored,
--     a straightened by degrees, mode fill | whole | free, and the crop's centre and size.
-- Import after indoor_directions_migration.sql. Safe to run again.
SET NAMES utf8mb4;

ALTER TABLE `office_direction_steps`
  ADD COLUMN IF NOT EXISTS `photo_original_path` varchar(120) NOT NULL DEFAULT '' AFTER `photo_path`,
  ADD COLUMN IF NOT EXISTS `photo_edit` varchar(255) NOT NULL DEFAULT '' AFTER `photo_original_path`,
  ADD KEY IF NOT EXISTS `idx_direction_steps_original` (`photo_original_path`);
