// What the launch wizard's first step shows (#1581, epic #1503): the list of
// the teacher's launchable designs and the preview of the chosen one, built
// as the AngularJS wizard builds them (launch-activity-wizard.controller.js,
// #971) from the plain helpers it shares with the remaining AngularJS pages,
// through `@ethicapp/teacher-helpers`: launch-design-list.js, listed-design.js,
// phase-duration.js and service-configuration-summary.js.
import {
  LAUNCH_LIST_PAGE_SIZE,
  buildLaunchList,
  describeDesignPhases,
  formatLaunchDate,
  isLaunchableDesign,
  launchSummary,
  phaseCountKey
} from '@ethicapp/teacher-helpers/launch-design-list.js';
import { listedDesignPhases, listedDesignTitle } from '@ethicapp/teacher-helpers/listed-design.js';
import { plannedDesignDuration, plannedDurationListText } from '@ethicapp/teacher-helpers/phase-duration.js';
import { serviceDisplayName } from '@ethicapp/teacher-helpers/service-configuration-summary.js';

export { LAUNCH_LIST_PAGE_SIZE, isLaunchableDesign };

/** The id of a design's row, which the wizard scrolls into view. */
export function designRowId(designId) {
  return `launch-design-${designId}`;
}

/** A date as the list and the preview write it, in the UI language. */
export function launchDateFormatter(locale) {
  return (value) => formatLaunchDate(value, locale);
}

/**
 * A service's name in the UI language, from the listing of GET
 * /external-services (null while it is not loaded), or null without one:
 * the page then shows a generic name.
 */
export function serviceNamer(listing, locale) {
  return (serviceId) => {
    const listed = Array.isArray(listing) ? listing.find((service) => service.id === serviceId) ?? null : null;
    return serviceDisplayName(listed, locale);
  };
}

/**
 * The list of step 1: `{ stats, total, designsWithErrors, rows }`, the
 * launchable designs, most recently launched or created first, narrowed by
 * `query` (buildLaunchList).
 */
export function launchList(designs, activities, { query = '', locale }) {
  return buildLaunchList(designs, activities, { query, formatDate: launchDateFormatter(locale) });
}

/** The design of `designId` among the listed designs, or null. */
export function findDesign(designs, designId) {
  if (designId === null || designId === undefined) {
    return null;
  }
  return (Array.isArray(designs) ? designs : []).find((design) => design?.id === designId) ?? null;
}

/** Whether a phase of the design enables an AI service. */
export function previewNeedsServiceNames(design) {
  return describeDesignPhases(design).some((phase) => phase.services.length > 0);
}

/**
 * The preview of `design`, or null without one: its title, phases (mode,
 * group size, chat, questions, duration and AI services, named by
 * `serviceName`), case, planned duration (for step 2's time mode, #1109, and
 * as a chip), creation date and last launch.
 */
export function designPreview(design, stats, { locale, serviceName = () => null }) {
  if (!design) {
    return null;
  }
  const formatDate = launchDateFormatter(locale);
  const phases = describeDesignPhases(design, serviceName);
  const listedPhases = listedDesignPhases(design);
  const entry = stats?.get(design.id);
  return {
    id: design.id,
    title: listedDesignTitle(design),
    phaseCount: phases.length,
    phaseCountKey: phaseCountKey(phases.length),
    usesAiServices: design.usesAiServices === true,
    associatedCase: design.associatedCase || null,
    phases,
    plannedDuration: plannedDesignDuration(listedPhases),
    plannedDurationText: plannedDurationListText(listedPhases),
    createdDate: formatDate(design.createdAt),
    launch: entry?.count > 0 ? launchSummary(design, stats, formatDate) : null
  };
}

/**
 * The design the route names, when it can be launched, and how many rows
 * the list must show for its row to be visible: `{ designId, visibleCount }`,
 * or `{ designId: null }` when it cannot be launched.
 */
export function routePreselection(designs, rows, routeDesignId) {
  const design = findDesign(designs, routeDesignId);
  if (!isLaunchableDesign(design)) {
    return { designId: null, visibleCount: LAUNCH_LIST_PAGE_SIZE };
  }
  const index = rows.findIndex((row) => row.id === routeDesignId);
  const pages = index >= LAUNCH_LIST_PAGE_SIZE ? Math.ceil((index + 1) / LAUNCH_LIST_PAGE_SIZE) : 1;
  return { designId: routeDesignId, visibleCount: pages * LAUNCH_LIST_PAGE_SIZE };
}
