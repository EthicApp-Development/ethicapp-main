// @vitest-environment node
// What each row action does, as the AngularJS ActivityRowActionsService
// (#1578).
import { describe, expect, it } from 'vitest';
import { ROW_ACTION_KINDS, activityTables, rowActionPlan, rowActionTarget } from '../index.js';
import { ARCHIVED, BARE, FINISHED, IN_PROGRESS, TABLE_OPTIONS } from './modelFixtures.js';

const ALL_REACT = Object.freeze({ activities: true, reports: true, launchWizard: true });
const tables = activityTables([IN_PROGRESS, FINISHED, ARCHIVED, BARE], TABLE_OPTIONS);
const ongoing = tables.ongoing.find((row) => row.id === 2);
const finished = tables.finished[0];
const archived = tables.archived[0];
const bare = tables.ongoing.find((row) => row.id === 5);

function entry(row, id) {
  return [row.primary, ...row.menu].find((action) => action.id === id);
}

function plans(row, pages) {
  return Object.fromEntries([row.primary, ...row.menu].map((action) => [action.id, rowActionPlan(row, action, pages)]));
}

describe('rowActionPlan', () => {
  it('opens pages and copies the code from "En curso"', () => {
    expect(plans(ongoing)).toEqual({
      'open-dashboard': { kind: ROW_ACTION_KINDS.NAVIGATE, target: { kind: 'react', to: '/activities/2' } },
      'copy-code': { kind: ROW_ACTION_KINDS.COPY_CODE, code: 'k002c' },
      reports: { kind: 'navigate', target: { kind: 'angular', href: '/home#!/activities/2/reports' } },
      'view-design': { kind: 'navigate', target: { kind: 'react', to: '/designs/42' } },
      'view-case': { kind: 'navigate', target: { kind: 'angular', href: '/home#!/cases/7' } }
    });
  });

  it('launches again and archives from "Terminadas"', () => {
    expect(plans(finished)).toMatchObject({
      reports: { kind: 'navigate', target: { kind: 'angular', href: '/home#!/activities/3/reports' } },
      'launch-again': { kind: 'navigate', target: { kind: 'angular', href: '/home#!/activities/new/43' } },
      archive: {
        kind: ROW_ACTION_KINDS.SET_ARCHIVED, sessionId: 3, archived: true, title: 'Privacidad en apps de salud · Sección 3'
      }
    });
  });

  it('restores from "Archivadas"', () => {
    expect(rowActionPlan(archived, archived.primary)).toEqual({
      kind: 'set-archived', sessionId: 4, archived: false, title: 'Privacidad en apps de salud · Sección 4'
    });
  });

  it('leads to the React reports page and launch wizard once their flags are on', () => {
    expect(rowActionTarget(finished, entry(finished, 'reports'), ALL_REACT)).toEqual({ kind: 'react', to: '/activities/3/reports' });
    expect(rowActionTarget(finished, entry(finished, 'launch-again'), ALL_REACT)).toEqual({ kind: 'react', to: '/activities/new/43' });
  });

  it('has no plan for a disabled, unknown or missing entry', () => {
    expect(rowActionPlan(bare, entry(bare, 'copy-code'))).toBeNull();
    expect(rowActionPlan(bare, entry(bare, 'view-case'))).toBeNull();
    expect(rowActionPlan(bare, entry(bare, 'view-design'))).toBeNull();
    expect(rowActionPlan(bare, { id: 'view-case' })).toBeNull();
    expect(rowActionPlan(ongoing, { id: 'delete' })).toBeNull();
    expect(rowActionPlan(ongoing, { id: 'toString' })).toBeNull();
    expect(rowActionPlan(ongoing, null)).toBeNull();
    expect(rowActionPlan(null, ongoing.primary)).toBeNull();
  });

  it('gives a target only for an entry that opens a page', () => {
    expect(rowActionTarget(ongoing, entry(ongoing, 'copy-code'))).toBeNull();
    expect(rowActionTarget(archived, archived.primary)).toBeNull();
    expect(rowActionTarget(ongoing, ongoing.primary)).toEqual({ kind: 'react', to: '/activities/2' });
  });
});
