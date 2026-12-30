// The teacher app's routes: the launch wizard's static segments rank above
// the activity dashboard's `activities/:id` (#1581).
import { matchRoutes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { teacherRoutes } from '../index.jsx';

function leafPath(pathname) {
  const matches = matchRoutes(teacherRoutes, pathname) ?? [];
  return matches.at(-1)?.route.path ?? null;
}

describe('teacherRoutes', () => {
  it('gives the launch wizard its two routes and the dashboard the others', () => {
    expect(leafPath('/activities/new')).toBe('activities/new');
    expect(leafPath('/activities/new/7')).toBe('activities/new/:designId');
    expect(leafPath('/activities/42')).toBe('activities/:id');
  });

  it('gives the profile page its route (#1583)', () => {
    expect(leafPath('/profile')).toBe('profile');
    expect(leafPath('/dev/takeout')).toBe('*');
  });
});
