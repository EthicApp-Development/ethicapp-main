// The teacher app's routes: the launch wizard's static segments rank above
// the activity dashboard's `activities/:id` (#1581), the home is the index
// route (#1584), and the case library is the index of `cases` (#1604).
import { matchRoutes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { teacherRoutes } from '../index.jsx';

function leaf(pathname) {
  return (matchRoutes(teacherRoutes, pathname) ?? []).at(-1)?.route ?? null;
}

function leafPath(pathname) {
  return leaf(pathname)?.path ?? null;
}

describe('teacherRoutes', () => {
  it('gives the launch wizard its two routes and the dashboard the others', () => {
    expect(leafPath('/activities/new')).toBe('activities/new');
    expect(leafPath('/activities/new/7')).toBe('activities/new/:designId');
    expect(leafPath('/activities/42')).toBe('activities/:id');
  });

  it('opens the home at the index, and sends a path no page holds there', () => {
    expect(leaf('/')?.index).toBe(true);
    expect(leafPath('/no/such/page')).toBe('*');
    expect(leaf('/no/such/page').element.props).toEqual({ to: '/', replace: true });
  });

  it('gives the case library the index of cases (#1604)', () => {
    expect(leaf('/cases')?.index).toBe(true);
    expect(matchRoutes(teacherRoutes, '/cases').at(-2).route.path).toBe('cases');
  });

  it('gives the profile page its route (#1583)', () => {
    expect(leafPath('/profile')).toBe('profile');
    expect(leafPath('/dev/takeout')).toBe('*');
  });
});
