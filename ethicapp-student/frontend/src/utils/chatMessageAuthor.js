// The author name a group chat message carries, as PhaseChatOverlay shows it.
//
// GET /chat_rooms/:id/messages names an external service's agent in
// `author_name`: the name the room gives it, such as Polyadic's "agente" or
// the teacher's nickname for the guide (#1026). A participant's or the
// teacher's message gets no name here: the overlay names participants from
// the group's participants and anonymous masks, and the teacher by role.
export function chatMessageAuthorName(message, authorRole) {
  if (authorRole !== 'external_service') {
    return '';
  }
  const name = message?.author_name;
  return typeof name === 'string' && name.trim().length > 0 ? name.trim() : '';
}
