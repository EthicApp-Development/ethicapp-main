// Content types of teacher-written texts: canonical-schemas/rich-text/README.md.
const TEXT_PLAIN = 'text/plain';

/**
 * The instructions a phase shows (#766), with their content type. A phase
 * without instructions (`hasInstructions: false`, #1491) shows none, whatever
 * text it keeps: the server already sends such a phase with empty
 * instructions, and this check keeps a design phase passed here the same.
 * Otherwise the design's instructions win; otherwise the legacy phase
 * question is used, which is always text/plain. Missing content types are
 * text/plain.
 * @returns {{ text: string, contentType: string }}
 */
export function phaseInstructions(phase) {
  if (phase?.hasInstructions === false) {
    return { text: '', contentType: phase.instructionsContentType || TEXT_PLAIN };
  }
  if (typeof phase?.instructions === 'string' && phase.instructions.trim().length > 0) {
    return { text: phase.instructions, contentType: phase.instructionsContentType || TEXT_PLAIN };
  }
  return { text: typeof phase?.question === 'string' ? phase.question : '', contentType: TEXT_PLAIN };
}
