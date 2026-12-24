-- Design content revisions (epic #1414, sub-issue #1434, decision 9, roadmap
-- #1294 step 10).
--
-- Design notes:
--
-- A teacher can carry a correction of a running activity to the library
-- design the activity was launched from (decision 4, #1420). The carry
-- merged the correction item by item into the design as it is now, so when
-- the teacher had also edited the design by hand since the launch, the
-- design ended up mixing both, and nothing checked that the mix made sense.
-- Telling a structural edit from a parameter edit, or deciding whether two
-- edits are compatible, is costly and fragile. Decision 9 (2026-12-24)
-- replaces that judgement with one rule: a correction is carried only when
-- the library design has not changed since the activity was launched, apart
-- from earlier carries from that same activity. Otherwise nothing is carried
-- (`design-changed`), and the teacher edits the design by hand. The item
-- checks of decision 4 stay as a second layer.
--
-- 1. designs.content_revision counts the changes of the design's document,
--    from 1. Only ethicapp's saveDesignContent() raises it
--    (helpers/design-update.js, the save of PATCH /designs/:id and of a
--    carry), and only when the stored document differs from the saved one
--    (jsonb comparison, which ignores key order). Writes that change only
--    columns or metadata leave it as it is: visibility, archiving, the
--    author name, tags, the creator transferred by the management console,
--    and the console's erasure of author emails from documents. Existing
--    designs start at 1.
--
-- 2. activity.design_revision is the design's content_revision when the
--    activity was launched (helpers/activity-launch-helper.js, under the
--    design row lock the launch already takes). A carry that saves the
--    design sets it to the design's new revision, so later corrections of
--    the same activity can still be carried, and a second activity launched
--    from the same design stops carrying. The carry compares the two in the
--    transaction that saves the design, locking the design row and then the
--    activity row (helpers/design-correction-carry.js).
--
-- Existing activities keep design_revision NULL, and an activity whose
-- revision is NULL never carries: nobody knows the design it was launched
-- from. Only staging has activities of the generic item model, and
-- production gets this migration with the cutover, before its first such
-- activity.
--
-- Neither column references a user, so the management console's list of
-- user references (services/user-references.js) does not change.

ALTER TABLE designs
ADD COLUMN IF NOT EXISTS content_revision integer NOT NULL DEFAULT 1;

ALTER TABLE designs
DROP CONSTRAINT IF EXISTS designs_content_revision_check;

ALTER TABLE designs
ADD CONSTRAINT designs_content_revision_check
CHECK (content_revision >= 1);

ALTER TABLE activity
ADD COLUMN IF NOT EXISTS design_revision integer NULL;
