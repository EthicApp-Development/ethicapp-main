-- Test accounts (#1335).
--
-- Design notes:
--
-- 1. users.is_test_account marks a student or teacher account that an
-- administrator set aside for trainings and tests, from the management
-- console. Until now the only signal was a naming convention in the email.
-- Every existing and new account starts unmarked (DEFAULT false), so the
-- column changes nothing until an administrator marks an account.
--
-- 2. Only students (role A) and teachers (role P) can be marked.
-- users.role is a nullable char(1) without a check of its own (V1), so the
-- check refuses a NULL role explicitly with coalesce(): `role IN ('A', 'P')`
-- alone is NULL for a row without a role, and a CHECK accepts NULL. An
-- account can still move between A and P while it is marked; the console
-- never makes an account an administrator.
--
-- 3. The scheduled student anonymization skips marked accounts, and each
-- run records how many it skipped in
-- student_anonymization_runs.skipped_test_accounts. Forgetting an account
-- from the console is an explicit request and still applies to a marked
-- account. The periodic deletion of test accounts' data is #1336.
--
-- 4. The flag holds no personal data and does not reference a user, so the
-- list of user references (management-console/backend/services/
-- user-references.js) does not name it.

ALTER TABLE users
ADD COLUMN IF NOT EXISTS is_test_account boolean NOT NULL DEFAULT false;

ALTER TABLE users
DROP CONSTRAINT IF EXISTS users_test_account_role_check;

ALTER TABLE users
ADD CONSTRAINT users_test_account_role_check
CHECK (NOT is_test_account OR coalesce(role, '') IN ('A', 'P'));

ALTER TABLE student_anonymization_runs
ADD COLUMN IF NOT EXISTS skipped_test_accounts integer NOT NULL DEFAULT 0;

ALTER TABLE student_anonymization_runs
DROP CONSTRAINT IF EXISTS student_anonymization_runs_skipped_test_accounts_check;

ALTER TABLE student_anonymization_runs
ADD CONSTRAINT student_anonymization_runs_skipped_test_accounts_check
CHECK (skipped_test_accounts >= 0);
