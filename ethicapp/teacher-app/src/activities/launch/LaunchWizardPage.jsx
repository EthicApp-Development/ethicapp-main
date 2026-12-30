import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { designsApi as defaultDesignsApi } from '../../designs/api/designsApi.js';
import { externalServicesApi as defaultExternalServicesApi } from '../../designs/api/externalServicesApi.js';
import { followTarget } from '../../designs/designLinks.js';
import { useDebouncedValue } from '../../designs/library/useDebouncedValue.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { TEACHER_SECTIONS, entryTarget } from '../../shell/navigation.js';
import { activitiesApi as defaultActivitiesApi } from '../api/activitiesApi.js';
import { activityDashboardTarget } from '../model/activityLinks.js';
import { previousDescriptions } from '../model/launch.js';
import ChooseDesignStep from './ChooseDesignStep.jsx';
import LaunchActivityStep from './LaunchActivityStep.jsx';
import LaunchStepper from './LaunchStepper.jsx';
import {
  designPreview,
  designRowId,
  findDesign,
  launchList,
  previewNeedsServiceNames,
  serviceNamer
} from './launchDesigns.js';
import {
  CHOOSE_STEP,
  LAUNCH_STEP,
  chooseStepParam,
  routeDesignIdOf,
  stepFromSearch,
  withStep
} from './launchSteps.js';
import { LAUNCH_DATA_STATUS, useLaunchData } from './useLaunchData.js';
import { useServiceListing } from './useServiceListing.js';
import './launch-wizard.scss';

const DEFAULT_APIS = Object.freeze({
  designsApi: defaultDesignsApi,
  activitiesApi: defaultActivitiesApi,
  externalServicesApi: defaultExternalServicesApi
});

// As the AngularJS search's debounce.
const SEARCH_DELAY_MS = 150;

const HOME_SECTION = TEACHER_SECTIONS.find((section) => section.id === 'home');

// Where each step shows: step 1 where the teacher left it (the first time,
// with the chosen row in view), step 2 at the top.
function useStepScroll(step, ready, selectedId) {
  const shown = useRef({ step: null, chooseScrollY: 0 });

  useEffect(() => {
    if (!ready) {
      return;
    }
    const previous = shown.current.step;
    if (previous === step) {
      return;
    }
    if (step === LAUNCH_STEP) {
      if (previous === CHOOSE_STEP) {
        shown.current.chooseScrollY = window.scrollY || 0;
      }
      window.scrollTo?.(0, 0);
    } else if (previous === LAUNCH_STEP) {
      window.scrollTo?.(0, shown.current.chooseScrollY);
    } else if (selectedId !== null) {
      document.getElementById(designRowId(selectedId))?.scrollIntoView?.({ block: 'nearest' });
    }
    shown.current.step = step;
  }, [step, ready, selectedId]);
}

/**
 * The launch wizard (#1581, epic #1503): the React port of the AngularJS
 * `#!/activities/new` and `#!/activities/new/:designId`
 * (launch-activity-wizard.controller.js, activity.new.html, the
 * `launch-design-preview` and `launch-activity-step` components; epic #965).
 * Step 1 chooses one of the teacher's launchable designs (ChooseDesignStep);
 * step 2 identifies the activity and launches it (LaunchActivityStep), then
 * opens its dashboard.
 *
 * It owns the wizard's state, so going back to step 1 and returning keeps the
 * search, the choice and the description. The step is in the URL
 * (launchSteps.js): Back and Forward move between the steps. A route that
 * names a design preselects it and opens on step 2; one that names a design
 * that cannot be launched stays on step 1 and says so.
 *
 * - `designParam`: the route's `:designId`, undefined on the plain route;
 * - `apis`: `{ designsApi, activitiesApi, externalServicesApi }`, the pages'
 *   by default.
 */
export function LaunchWizard({ designParam, apis = DEFAULT_APIS }) {
  const { t, locale } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const hasRouteDesign = designParam !== undefined;
  const routeDesignId = routeDesignIdOf(designParam);
  const data = useLaunchData(apis, { routeDesignId, hasRouteDesign });
  const [search, setSearch] = useState('');
  const [description, setDescription] = useState('');
  const query = useDebouncedValue(search, SEARCH_DELAY_MS);
  // Whether step 2 was reached from step 1 in this page, so leaving it can
  // go back in the history instead of adding an entry.
  const cameFromChooseStep = useRef(false);

  const ready = data.status === LAUNCH_DATA_STATUS.READY;
  const list = useMemo(
    () => launchList(data.designs, data.activities, { query, locale }),
    [data.designs, data.activities, query, locale]
  );
  const design = findDesign(data.designs, data.selectedId);
  const requestedStep = stepFromSearch(searchParams, hasRouteDesign);
  const step = ready && requestedStep === LAUNCH_STEP && design ? LAUNCH_STEP : CHOOSE_STEP;

  const needsServiceNames = useMemo(() => design !== null && previewNeedsServiceNames(design), [design]);
  const services = useServiceListing(apis.externalServicesApi, locale, needsServiceNames || step === LAUNCH_STEP);
  const serviceName = useMemo(() => serviceNamer(services.listing, locale), [services.listing, locale]);
  const preview = useMemo(
    () => designPreview(design, list.stats, { locale, serviceName }),
    [design, list.stats, locale, serviceName]
  );
  const earlierDescriptions = useMemo(() => previousDescriptions(data.activities), [data.activities]);

  // Step 2 needs a design: a reload of `?step=2` without one, or the route
  // of a design that cannot be launched, starts over on step 1.
  useEffect(() => {
    if (ready && requestedStep === LAUNCH_STEP && !design) {
      setSearchParams((current) => withStep(current, chooseStepParam(hasRouteDesign)), { replace: true });
    }
  }, [ready, requestedStep, design, hasRouteDesign, setSearchParams]);

  useStepScroll(step, ready, data.selectedId);

  const changeSearch = (text) => {
    setSearch(text);
    data.resetVisible();
  };

  const goToLaunchStep = useCallback((designId = data.selectedId) => {
    if (designId === null) {
      return;
    }
    cameFromChooseStep.current = true;
    setSearchParams((current) => withStep(current, LAUNCH_STEP));
  }, [data.selectedId, setSearchParams]);

  const chooseAndContinue = (designId) => {
    data.select(designId);
    goToLaunchStep(designId);
  };

  const goToChooseStep = () => {
    if (cameFromChooseStep.current) {
      // The history already holds step 1 just before this one.
      cameFromChooseStep.current = false;
      navigate(-1);
    } else if (hasRouteDesign) {
      // Opened on step 2 from the design: step 1 is a new entry, so Back
      // returns to step 2.
      setSearchParams((current) => withStep(current, CHOOSE_STEP));
    } else {
      setSearchParams((current) => withStep(current, null), { replace: true });
    }
  };

  // "Cancel" goes to the previous page, else home.
  const cancel = () => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      followTarget(entryTarget(HOME_SECTION), navigate);
    }
  };

  const openDashboard = useCallback(
    (sessionId) => followTarget(activityDashboardTarget(sessionId), navigate),
    [navigate]
  );

  return (
    <div className="launch-wizard">
      <header className="launch-wizard-head">
        <h2 className="launch-wizard-title">
          <i className="fa-brands fa-space-awesome me-2" aria-hidden="true" />
          {t('launch_activity_title')}
        </h2>
        <LaunchStepper
          step={step}
          chosenTitle={preview?.title ?? ''}
          usesAiServices={preview?.usesAiServices === true}
          onChooseStep={goToChooseStep}
        />
      </header>

      {step === CHOOSE_STEP ? (
        <ChooseDesignStep
          status={data.status}
          list={list}
          visibleRows={list.rows.slice(0, data.visibleCount)}
          hasMore={list.rows.length > data.visibleCount}
          onShowMore={data.showMore}
          search={search}
          onSearch={changeSearch}
          selectedId={data.selectedId}
          selectedTitle={preview ? preview.title : null}
          preview={preview}
          routeDesignUnavailable={data.routeDesignUnavailable}
          onSelect={data.select}
          onChooseAndContinue={chooseAndContinue}
          onCancel={cancel}
          onNext={() => goToLaunchStep()}
          onRetry={data.reload}
        />
      ) : (
        <LaunchActivityStep
          key={design.id}
          design={design}
          preview={preview}
          description={description}
          onDescriptionChange={setDescription}
          previousDescriptions={earlierDescriptions}
          serviceName={serviceName}
          listingSettled={services.settled}
          apis={apis}
          onBack={goToChooseStep}
          onLaunched={openDashboard}
        />
      )}
    </div>
  );
}

/** The routes `activities/new` and `activities/new/:designId` (#1581). */
export default function LaunchWizardPage() {
  const { designId } = useParams();

  // Another design's route is a new wizard.
  return <LaunchWizard key={designId ?? 'new'} designParam={designId} />;
}
