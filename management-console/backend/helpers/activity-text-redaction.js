// The text a participant wrote in an activity of the generic item, response
// and chat model (V56, epic #1364, #1370): the free text of their responses
// and the content of their chat messages, which the per-account step
// replaces with the placeholder (student-anonymization-helper.js). The
// legacy tables keep their own statements there until #1380 drops them.
//
// Response bodies. A response's body follows its response schema
// (`<type>-response/v<n>`, canonical-schemas/items/), and only some of its
// strings are free text: semantic-differential-response/v1 holds a `value`
// (an integer) and an optional `justification` (plain text). The console
// cannot import ethicapp's item type registry, since its image is built
// from management-console/ only, so it keeps its own list of the free-text
// fields of each response schema, RESPONSE_TEXT_FIELDS. The step replaces
// those fields where they hold a string and leaves the rest of the body as
// it is, so the body still follows its schema: the value stays and the
// justification becomes the placeholder.
//
// A body whose schema the list does not name is left as it is: replacing
// every string would break types whose strings are not free text, such as
// the element keys of a rankable list. The test
// __tests__/activity-text-redaction.node-test.mjs compares the list with
// the response schemas in canonical-schemas/items/ and fails while a schema
// is missing from it, or names a free-text string the list does not, so the
// change that adds an item type's response schema has to say how its free
// text is anonymized.

/**
 * The free-text fields of each response schema: top-level properties whose
 * value is a string the participant wrote.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const RESPONSE_TEXT_FIELDS = Object.freeze({
    "semantic-differential-response/v1": Object.freeze(["justification"]),
});

// The account's responses of the listed schemas, with their free text
// replaced: each listed field the body has as a string, like
// jsonb_set(body, '{justification}', to_jsonb(placeholder)) where
// body ? 'justification'. $1 is the placeholder, $2 the account and $3
// RESPONSE_TEXT_FIELDS as JSON. Only rows whose body changes are written and
// counted: a response without a justification has nothing to replace.
// Responses are append-only, but the rows are locked as they are read, so
// the body computed is the one replaced.
export const REDACT_RESPONSE_BODIES_SQL = `
    WITH redacted AS (
        SELECT response.id,
               response.body || coalesce((
                   SELECT jsonb_object_agg(field.name, to_jsonb($1::text))
                   FROM jsonb_array_elements_text($3::jsonb -> response.response_schema)
                       AS field (name)
                   WHERE jsonb_typeof(response.body -> field.name) = 'string'
               ), '{}'::jsonb) AS body
        FROM responses AS response
        WHERE response.user_id = $2
          AND $3::jsonb ? response.response_schema
        FOR UPDATE
    )
    UPDATE responses AS response
    SET body = redacted.body
    FROM redacted
    WHERE response.id = redacted.id
      AND response.body IS DISTINCT FROM redacted.body
`;

// The account's chat messages. The placeholder is plain text: in Markdown,
// a line of asterisks would render as a horizontal rule.
export const REDACT_CHAT_MESSAGES_SQL = `
    UPDATE chat_messages
    SET content = $1,
        content_type = 'text/plain'
    WHERE user_id = $2
`;

/**
 * Replaces the free text of the account's responses and chat messages
 * with the placeholder, inside the caller's transaction.
 * @param {{ query: Function }} client
 * @param {number} userId
 * @param {string} placeholderText
 * @returns {Promise<{ responseBodies: number, chatMessageContents: number }>}
 *     Rows changed.
 */
export async function redactActivityTexts(client, userId, placeholderText) {
    const responses = await client.query(REDACT_RESPONSE_BODIES_SQL, [
        placeholderText,
        userId,
        JSON.stringify(RESPONSE_TEXT_FIELDS),
    ]);
    const messages = await client.query(REDACT_CHAT_MESSAGES_SQL, [placeholderText, userId]);

    return {
        responseBodies: responses.rowCount || 0,
        chatMessageContents: messages.rowCount || 0,
    };
}
