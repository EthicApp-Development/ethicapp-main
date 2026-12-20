// Test accounts (users.is_test_account, #1335): who can be marked, and how
// a refused change is reported.

// Roles that can be marked as test accounts; the backend refuses any other.
export const TEST_ACCOUNT_ROLES = Object.freeze(['A', 'P']);

// The users list filter values, in the order of its options. The empty
// value lists every account.
export const TEST_ACCOUNT_FILTERS = Object.freeze(['true', 'false']);

// Whether an account with `role` can be marked or unmarked.
export function canMarkTestAccount({ role, anonymized }) {
  return TEST_ACCOUNT_ROLES.includes(role) && !anonymized;
}

// Refusals of the backend with the console's own text. All of them mean
// the account changed meanwhile, so the page reloads it.
const TEST_ACCOUNT_ERROR_KEYS = Object.freeze({
  ACCOUNT_ANONYMIZED: 'pages.userShow.testAccount.errors.accountAnonymized',
  TEST_ACCOUNT_ROLE_NOT_ALLOWED: 'pages.userShow.testAccount.errors.roleNotAllowed',
  USER_NOT_FOUND: 'pages.userShow.testAccount.errors.userNotFound'
});

// { message, changed } for a failed change of the mark.
export function describeTestAccountError(error, t) {
  const key = TEST_ACCOUNT_ERROR_KEYS[error?.code ?? error?.message];
  return key
    ? { message: t(key), changed: true }
    : { message: t('pages.userShow.testAccount.error'), changed: false };
}
