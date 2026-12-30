// The launch wizard's two steps in the URL (#1581, epic #1503), as the
// AngularJS wizard kept them (launch-activity-wizard.controller.js, #971):
// `?step=2` for step 2, and `?step=1` for step 1 on the design's route,
// `/activities/new/:designId`, which opens on step 2. The browser's Back and
// Forward then move between the steps.

export const CHOOSE_STEP = 1;
export const LAUNCH_STEP = 2;

/** The route's design id, a positive integer, or null when it is none. */
export function routeDesignIdOf(param) {
  if (typeof param !== 'string' || !/^\d+$/.test(param)) {
    return null;
  }
  const id = Number(param);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * The step the URL asks for: `?step=` when it names one, else step 2 on the
 * design's route and step 1 on the plain one.
 * @param {URLSearchParams} searchParams
 * @param {boolean} hasRouteDesign
 */
export function stepFromSearch(searchParams, hasRouteDesign = false) {
  const step = Number(searchParams?.get('step'));
  if (step === LAUNCH_STEP || step === CHOOSE_STEP) {
    return step;
  }
  return hasRouteDesign ? LAUNCH_STEP : CHOOSE_STEP;
}

/**
 * The `?step=` value of step 1: none on the plain route, `1` on the
 * design's, whose default is step 2.
 */
export function chooseStepParam(hasRouteDesign) {
  return hasRouteDesign ? String(CHOOSE_STEP) : null;
}

/** `current` with `step` set, or removed when null. */
export function withStep(current, step) {
  const next = new URLSearchParams(current);
  if (step === null || step === undefined) {
    next.delete('step');
  } else {
    next.set('step', String(step));
  }
  return next;
}
