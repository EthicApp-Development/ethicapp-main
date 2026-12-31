// The home's launcher (#1584, epic #1503): the six cards of the AngularJS
// home (home.html, epic #1093), in its order, each with its photo and where
// it leads. The targets come from the pages' own target functions, so a
// card leads to React once its page is React: the designs and activities
// pages already are, and so is the case library (#1604); the new case page
// (src/cases/caseLinks.js) is AngularJS until epic #1504 ports it.
import { casesLibraryTarget, newCaseTarget } from '../cases/caseLinks.js';
import { designsLibraryTarget, newDesignTarget } from '../designs/designLinks.js';
import { activitiesPageTarget, activityLaunchTarget } from '../activities/model/index.js';

// The photos, served by ethicapp with the AngularJS app's images.
const CARD_IMAGES_PATH = '/assets/images/cards';

/**
 * The cards, in order: `{ id, labelKey, imageSrc, target }`, where `target`
 * is `{ kind: 'react', to }` or `{ kind: 'angular', href }` (DesignLink).
 */
export function homeCards() {
  return [
    { id: 'create-case', labelKey: 'create_case', target: newCaseTarget() },
    { id: 'search-cases', labelKey: 'search_cases', target: casesLibraryTarget() },
    { id: 'design-activity', labelKey: 'design_activity', target: newDesignTarget() },
    { id: 'search-designs', labelKey: 'search_designs', target: designsLibraryTarget() },
    { id: 'launch-activity', labelKey: 'launch_activity', target: activityLaunchTarget() },
    { id: 'search-activities', labelKey: 'view_activities', target: activitiesPageTarget({}) }
  ].map((card) => ({ ...card, imageSrc: `${CARD_IMAGES_PATH}/${card.id}.jpg` }));
}
