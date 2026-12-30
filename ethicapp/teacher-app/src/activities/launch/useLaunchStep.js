// The launch wizard's second step (#1581, epic #1503), as the AngularJS
// `launch-activity-step` component did it (#972): which of the design's AI
// services can run (GET /designs/:id/ai-services, the names from the
// listing, the installation's registered ids, #1458), the AI services switch
// (#970), the time mode (#1109), and the launch: GET /designs/:id/valid,
// then activitiesApi.launch (POST /sessions, POST /activities). A failure
// keeps the step, with its message (launchErrorKey).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { normalizeActivityDescription } from '@ethicapp/common/activity-description.js';
import {
  AI_SERVICES_STATE,
  launchAiServicesFlag,
  launchAiServicesView
} from '@ethicapp/teacher-helpers/launch-ai-services.js';
import {
  DEFAULT_LAUNCH_TIME_MODE,
  launchTimeModeField,
  launchTimeModeView
} from '@ethicapp/teacher-helpers/launch-time-mode.js';
import { launchErrorKey } from '../model/launch.js';

const CHECKING = Object.freeze({ loading: true, failed: false, services: [], registeredIds: null });

async function registeredIdsOrNull(externalServicesApi) {
  try {
    return await externalServicesApi.registeredIds();
  } catch (error) {
    console.warn('[LaunchWizard] Registered service ids unavailable.', error);
    return null;
  }
}

/**
 * @param {{
 *   design: object|null,
 *   preview: object|null,
 *   description: string,
 *   serviceName: (serviceId: string) => string|null,
 *   listingSettled: boolean,
 *   apis: { designsApi: object, activitiesApi: object, externalServicesApi: object },
 *   onLaunched: (sessionId: number) => void,
 * }} options `design` is the chosen design as GET /designs lists it.
 */
export function useLaunchStep({ design, preview, description, serviceName, listingSettled, apis, onLaunched }) {
  const designId = design?.id ?? null;
  const { designsApi, activitiesApi, externalServicesApi } = apis;
  const [check, setCheck] = useState(CHECKING);
  const [aiServicesEnabled, setAiServicesEnabled] = useState(true);
  const [timeMode, setTimeMode] = useState(DEFAULT_LAUNCH_TIME_MODE);
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState(null);

  // The step is drawn again for another design (its `key`), so the check
  // starts from CHECKING.
  useEffect(() => {
    let current = true;
    Promise.all([
      designsApi.aiServices(designId).then((services) => ({ services }), (failure) => ({ failure })),
      registeredIdsOrNull(externalServicesApi)
    ]).then(([result, registeredIds]) => {
      if (!current) {
        return;
      }
      if (result.failure) {
        console.warn('[LaunchWizard] Could not check the design\'s AI services.', result.failure);
        setCheck({ loading: false, failed: true, services: [], registeredIds });
        if (result.failure?.status === 404) {
          setError('launch_wizard_error_design_unavailable');
        }
        return;
      }
      setCheck({ loading: false, failed: false, services: result.services, registeredIds });
    });
    return () => {
      current = false;
    };
  }, [designsApi, externalServicesApi, designId]);

  const aiServices = useMemo(() => launchAiServicesView({
    services: check.services,
    loading: check.loading || !listingSettled,
    failed: check.failed,
    enabled: aiServicesEnabled,
    serviceName,
    registeredServiceIds: check.registeredIds
  }), [check, listingSettled, aiServicesEnabled, serviceName]);

  const timeModeView = useMemo(() => launchTimeModeView(preview?.plannedDuration), [preview]);
  const hasDescription = normalizeActivityDescription(description) !== '';
  const canLaunch = !launching && hasDescription && aiServices.state !== AI_SERVICES_STATE.LOADING;

  const launch = useCallback(async () => {
    if (!canLaunch) {
      return;
    }
    setLaunching(true);
    setError(null);
    let launched = false;
    try {
      if (!await designsApi.isValid(designId)) {
        setError('faulty_design');
        return;
      }
      const { sessionId } = await activitiesApi.launch(design, normalizeActivityDescription(description), {
        aiServices: launchAiServicesFlag(aiServices),
        timeMode: launchTimeModeField(timeModeView, timeMode)
      });
      launched = true;
      onLaunched(sessionId);
    } catch (failure) {
      console.error('[LaunchWizard] Could not launch the activity.', failure);
      setError(launchErrorKey(failure));
    } finally {
      // After a launch the button says "Preparing the dashboard…" until the
      // dashboard replaces the wizard.
      if (!launched) {
        setLaunching(false);
      }
    }
  }, [
    canLaunch, designsApi, activitiesApi, designId, design, description, aiServices, timeModeView, timeMode, onLaunched
  ]);

  return {
    aiServices,
    aiServicesEnabled,
    setAiServicesEnabled,
    timeModeView,
    timeMode,
    setTimeMode,
    launching,
    error,
    clearError: () => setError(null),
    canLaunch,
    launch
  };
}
