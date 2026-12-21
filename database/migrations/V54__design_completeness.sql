-- The stored completeness of each design (epic #1321, sub-issue #1325).
--
-- Design notes:
--
-- Saving a design validates its ethicapp-design/v2 document at two levels
-- (decision B). A malformed document is refused; a well-formed one is saved
-- with its completeness, which the server computes on every save
-- (ethicapp/backend/helpers/design-validation.js). Launch and design
-- analyses read these columns instead of the document's `valid` flag, which
-- the v1 editor computed and the server stored as sent.
--
-- complete is true when the document has no completeness error and false
-- otherwise; completeness_errors is the JSON array of those errors, each
-- `{ code, path, ... }` with a JSON Pointer path into the document, empty
-- when complete is true.
--
-- Both stay NULL for an existing design until the cutover script converts its
-- v1 document to v2, and for a copy of a design that has not been converted.
-- Launch refuses a design whose completeness is NULL.
--
-- The check keeps the two columns consistent: both NULL, or a JSON array that
-- is empty exactly when complete is true. The first condition is never NULL,
-- so a row with only one of the two columns set is refused; CASE keeps
-- jsonb_array_length() away from a value that is not an array.

ALTER TABLE designs
ADD COLUMN IF NOT EXISTS complete boolean NULL,
ADD COLUMN IF NOT EXISTS completeness_errors jsonb NULL;

ALTER TABLE designs
ADD CONSTRAINT designs_completeness_check CHECK (
    (complete IS NULL) = (completeness_errors IS NULL)
    AND (
        complete IS NULL
        OR CASE
            WHEN jsonb_typeof(completeness_errors) = 'array'
                THEN complete = (jsonb_array_length(completeness_errors) = 0)
            ELSE FALSE
        END
    )
);
