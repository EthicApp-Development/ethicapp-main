// The home's launcher (#1584, epic #1503): the six cards of the AngularJS
// home (home.html, epic #1093), in its order, each with its photo and where
// it leads. The targets come from the pages' own target functions
// (designLinks.js, activities/model/activityLinks.js, cases/caseLinks.js),
// all of them React routes.
import { casesLibraryTarget, newCaseTarget } from '../cases/caseLinks.js';
import { designsLibraryTarget, newDesignTarget } from '../designs/designLinks.js';
import { activitiesPageTarget, activityLaunchTarget } from '../activities/model/index.js';
// The photos (#1621): Vite gives each a fingerprinted URL under /teacher/.
import createCaseImage from '../assets/images/cards/create-case.jpg';
import designActivityImage from '../assets/images/cards/design-activity.jpg';
import launchActivityImage from '../assets/images/cards/launch-activity.jpg';
import searchActivitiesImage from '../assets/images/cards/search-activities.jpg';
import searchCasesImage from '../assets/images/cards/search-cases.jpg';
import searchDesignsImage from '../assets/images/cards/search-designs.jpg';

/**
 * The cards, in order: `{ id, labelKey, imageSrc, target }`, where `target`
 * is `{ kind: 'react', to }` or `{ kind: 'angular', href }` (DesignLink).
 */
export function homeCards() {
  return [
    { id: 'create-case', labelKey: 'create_case', imageSrc: createCaseImage, target: newCaseTarget() },
    { id: 'search-cases', labelKey: 'search_cases', imageSrc: searchCasesImage, target: casesLibraryTarget() },
    { id: 'design-activity', labelKey: 'design_activity', imageSrc: designActivityImage, target: newDesignTarget() },
    { id: 'search-designs', labelKey: 'search_designs', imageSrc: searchDesignsImage, target: designsLibraryTarget() },
    {
      id: 'launch-activity',
      labelKey: 'launch_activity',
      imageSrc: launchActivityImage,
      target: activityLaunchTarget()
    },
    {
      id: 'search-activities',
      labelKey: 'view_activities',
      imageSrc: searchActivitiesImage,
      target: activitiesPageTarget({})
    }
  ];
}
