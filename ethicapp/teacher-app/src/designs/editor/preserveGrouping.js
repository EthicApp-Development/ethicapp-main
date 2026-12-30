// The editor's own check of the "preserve" grouping (#1555, epic #1505): a
// team phase whose groups are those of an earlier team phase
// (`grouping_algorithm: "preserve"`) needs an earlier team phase that forms
// groups. Moving or deleting a phase can take that phase away; the model
// leaves the setting as it is (#1552), and the editor marks the phase at
// once, without waiting for the server's completeness errors (sub-issue 11).
//
// The rule is the server's `preserve-without-earlier-team-phase`
// (ethicapp/backend/helpers/design-completeness-rules.js, groupingErrors):
// only team phases are checked, and any earlier team phase with a grouping
// algorithm forms groups, a "preserve" phase included, even one that is
// itself marked. Both must answer the same phases; the tests compare them.
import { phasesOf } from '../model/designDocument.js';

/** The server's completeness error code for the same problem. */
export const PRESERVE_PROBLEM_CODE = 'preserve-without-earlier-team-phase';

/**
 * The team phases that keep the groups of an earlier team phase and have
 * none before them, in document order.
 * @param {object} document - An ethicapp-design/v2 document.
 * @returns {Array<{ phaseKey: string, phaseNumber: number }>}
 */
export function phasesPreservingWithoutTeamPhase(document) {
  const marked = [];
  let formsGroupsBefore = false;
  phasesOf(document).forEach((phase, index) => {
    if (phase?.mode !== 'team') {
      return;
    }
    if (phase.grouping_algorithm === 'preserve' && !formsGroupsBefore) {
      marked.push({ phaseKey: phase.key, phaseNumber: index + 1 });
    }
    // As the server reads it: anything but null forms groups.
    if (phase.grouping_algorithm !== null) {
      formsGroupsBefore = true;
    }
  });
  return marked;
}

/** The keys of those phases, as a set, for the outline's marks. */
export function preserveProblemKeys(document) {
  return new Set(phasesPreservingWithoutTeamPhase(document).map((entry) => entry.phaseKey));
}
