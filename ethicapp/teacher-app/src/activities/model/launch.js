// What the launch wizard needs from the activities (#1578, epic #1503): the
// earlier descriptions offered under the description field, from
// activitiesApi.list() as the AngularJS wizard takes them from the catalog
// (helpers/launch-previous-descriptions.js, through
// `@ethicapp/teacher-helpers`), and the message of a failed launch.
//
// launchErrorKey ports the AngularJS function of the same name, which lives
// in components/launch-activity-step.component.js rather than in a helper;
// sub-issue 05 (#1581) removes that component.
import { LAUNCH_STAGES } from '../api/activitiesApi.js';

export {
  PREVIOUS_DESCRIPTIONS_LIMIT,
  previousDescriptions
} from '@ethicapp/teacher-helpers/launch-previous-descriptions.js';

/**
 * The translation key of the wizard's message for a failed launch. `error`
 * is what activitiesApi.launch rejected with, a LaunchActivityError
 * (`stage`, `status`, `code`), or a refusal of a read before it (`status`).
 */
export function launchErrorKey(error) {
  if (error?.code === 'ACTIVITY_DESCRIPTION_REQUIRED') {
    return 'launch_wizard_error_description_required';
  }
  // A design that uses an item type not available yet (#1331), before its
  // completeness.
  if (error?.status === 409 && error.code === 'ITEM_TYPE_NOT_AVAILABLE') {
    return 'launch_wizard_error_item_type_unavailable';
  }
  // A design whose stored completeness is not true (#1325).
  if (error?.status === 409 && error.code === 'DESIGN_INCOMPLETE') {
    return 'launch_wizard_error_design_incomplete';
  }
  // The session already has an activity of another design (epic #1364).
  if (error?.status === 409 && error.code === 'SESSION_ALREADY_LAUNCHED') {
    return 'launch_wizard_error_session_launched';
  }
  if (error?.status === 404) {
    return 'launch_wizard_error_design_unavailable';
  }
  if (error?.stage === LAUNCH_STAGES.SESSION && error.status === 403) {
    return 'launch_wizard_error_not_allowed';
  }
  return 'launch_wizard_error_failed';
}
