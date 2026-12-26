-- The outcome of each item an import has finished with (epic #1460,
-- sub-issue #1463), so that an import run again after its lease ended
-- records the same summary as an uninterrupted run.
--
-- Design notes:
--
-- 1. item_outcomes is an object keyed by '<kind>:<source uuid>' ('case:...',
-- and 'design:...' for #1464), whose values hold the item's summary entry
-- (outcome, reasons, dropped tags, title) and the local item it maps to.
-- ethicapp writes each case's value in the transaction that writes the case
-- (a failed case's right after its rollback), and a re-run reuses the stored
-- values and skips those items.
--
-- 2. Personal data: the same as summary (V62, note 5): titles, UUIDs, local
-- ids and stable codes, no other document text. The row, and with it this
-- column, is deleted with the import: when forgetting the account, with the
-- account, or by the retention of finished imports.

ALTER TABLE takeout_imports
ADD COLUMN IF NOT EXISTS item_outcomes jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE takeout_imports
DROP CONSTRAINT IF EXISTS takeout_imports_item_outcomes_check,
ADD CONSTRAINT takeout_imports_item_outcomes_check
CHECK (jsonb_typeof(item_outcomes) = 'object');
