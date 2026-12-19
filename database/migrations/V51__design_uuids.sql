-- A stable UUID for each design (epic #1296, sub-issue #1297).
--
-- Design notes:
--
-- The takeout package names designs and their copy lineage by UUID, so that
-- they keep their identity outside this installation. Cases already have one
-- (ethical_cases.case_uuid, V3); this column follows it.
--
-- gen_random_uuid() comes from pgcrypto, enabled in V3. Because the default
-- is volatile, adding the column rewrites the table and gives every existing
-- design its own value.
--
-- No insert sets the column. A new design, a duplicate or import
-- (POST /designs/:id/duplicate) and a canonical seed each get a fresh UUID
-- from the default; a reseed updates its design in place and keeps its UUID.

ALTER TABLE designs
ADD COLUMN IF NOT EXISTS design_uuid uuid NOT NULL DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX IF NOT EXISTS idx_designs_design_uuid
ON designs (design_uuid);
