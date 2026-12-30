// @vitest-environment node
// What the launch wizard, the reports page and the home take from the model
// (#1578).
import { describe, expect, it } from 'vitest';
import { API_ERROR_KINDS, ApiError } from '../../../api/apiError.js';
import { LaunchActivityError } from '../../api/activitiesApi.js';
import {
  HOME_FINISHED_ROWS,
  HOME_ONGOING_ROWS,
  activityTables,
  homeActivitySections,
  launchErrorKey,
  previousDescriptions,
  reportDownloads
} from '../index.js';
import { ARCHIVED, FINISHED, IN_PROGRESS, NOT_STARTED, TABLE_OPTIONS, listedActivity } from './modelFixtures.js';

function failedAt(stage, status, code = null) {
  const cause = new ApiError({ kind: API_ERROR_KINDS.APPLICATION, status, code });
  return new LaunchActivityError(stage, cause, { sessionId: stage === 'activity' ? 77 : null });
}

describe('launchErrorKey', () => {
  it.each([
    [failedAt('session', 400, 'ACTIVITY_DESCRIPTION_REQUIRED'), 'launch_wizard_error_description_required'],
    [failedAt('activity', 409, 'ITEM_TYPE_NOT_AVAILABLE'), 'launch_wizard_error_item_type_unavailable'],
    [failedAt('activity', 409, 'DESIGN_INCOMPLETE'), 'launch_wizard_error_design_incomplete'],
    [failedAt('activity', 409, 'SESSION_ALREADY_LAUNCHED'), 'launch_wizard_error_session_launched'],
    [failedAt('activity', 404), 'launch_wizard_error_design_unavailable'],
    [failedAt('session', 403), 'launch_wizard_error_not_allowed'],
    [failedAt('activity', 403), 'launch_wizard_error_failed'],
    [failedAt('activity', 500), 'launch_wizard_error_failed'],
    [new LaunchActivityError('session', new Error('Unexpected answer from /sessions.')), 'launch_wizard_error_failed'],
    [{ status: 404 }, 'launch_wizard_error_design_unavailable']
  ])('reads %o as %s', (error, key) => {
    expect(launchErrorKey(error)).toBe(key);
  });
});

describe('previousDescriptions', () => {
  it('offers the latest distinct descriptions of the list, newest first', () => {
    const activities = [
      listedActivity(1, { description: 'Sección 2', time: '2026-12-01T10:00:00Z' }),
      listedActivity(2, { description: ' Sección 3 ', time: '2026-12-03T10:00:00Z' }),
      listedActivity(3, { description: 'Sección 2', time: '2026-12-02T10:00:00Z' }),
      listedActivity(4, { description: '   ', time: '2026-12-04T10:00:00Z' })
    ];

    expect(previousDescriptions(activities)).toEqual(['Sección 3', 'Sección 2']);
  });
});

describe('reportDownloads', () => {
  it('gives one responses download per item type and the chat transcript', () => {
    expect(reportDownloads(12, ['semantic-differential', 'unknown-type'])).toEqual({
      responses: [
        {
          itemType: 'semantic-differential',
          labelKey: 'activity_reports_item_type_semantic_differential',
          href: '/activity/12/full_report?item_type=semantic-differential'
        },
        {
          itemType: 'unknown-type',
          labelKey: 'activity_reports_item_type_other',
          href: '/activity/12/full_report?item_type=unknown-type'
        }
      ],
      chatTranscript: { href: '/activity/12/chat_transcript' }
    });
  });

  it('adds what phase restarts replaced when asked', () => {
    const downloads = reportDownloads(12, ['rankable-list'], { includeSuperseded: true });

    expect(downloads.responses[0].href).toBe('/activity/12/full_report?item_type=rankable-list&include_superseded=true');
    expect(downloads.chatTranscript.href).toBe('/activity/12/chat_transcript?include_superseded=true');
    expect(reportDownloads(12, undefined).responses).toEqual([]);
  });
});

describe('homeActivitySections', () => {
  it('shows the newest ongoing and finished rows of the Activities page\'s tables', () => {
    const many = Array.from({ length: HOME_ONGOING_ROWS + 2 }, (_, index) => listedActivity(index + 10));
    const finished = Array.from({ length: HOME_FINISHED_ROWS + 1 }, (_, index) => listedActivity(index + 30, {
      status: 'finished', finishedAt: '2026-12-29T20:30:00Z'
    }));
    const activities = [...many, NOT_STARTED, IN_PROGRESS, ...finished, FINISHED, ARCHIVED];
    const sections = homeActivitySections(activityTables(activities, TABLE_OPTIONS));

    expect(sections.ongoing.rows).toHaveLength(HOME_ONGOING_ROWS);
    expect(sections.ongoing.total).toBe(HOME_ONGOING_ROWS + 4);
    expect(sections.ongoing.notStarted).toBe(HOME_ONGOING_ROWS + 3);
    expect(sections.finished.rows).toHaveLength(HOME_FINISHED_ROWS);
    expect(sections.finished.viewAllKey).toBe('home_activities_view_finished_other');
    expect(sections.hasNoActivities).toBe(false);
    expect(homeActivitySections(activityTables([], TABLE_OPTIONS)).hasNoActivities).toBe(true);
  });
});
