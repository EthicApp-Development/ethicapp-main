// Where each role lands after signing in, and when a signed-in user opens
// the sign-in page.
const ROLE_HOMES = Object.freeze({
  A: '/student',
  P: '/teacher/',
  S: '/mng'
});

export function getRoleHome(role) {
  return Object.hasOwn(ROLE_HOMES, role) ? ROLE_HOMES[role] : null;
}

export function getPostLoginRedirect(role) {
  return getRoleHome(role) || '/login';
}
