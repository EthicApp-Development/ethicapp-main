// The ids and attributes that tie a field of the case form to its messages
// (FieldMessages.jsx).

/** The id of the messages under the field with `fieldId`. */
export function messagesId(fieldId) {
  return `${fieldId}-messages`;
}

/** The props of a field with messages: invalid, and described by them. */
export function invalidProps(fieldId, messageKeys) {
  return messageKeys.length > 0
    ? { 'aria-invalid': 'true', 'aria-describedby': messagesId(fieldId) }
    : {};
}
