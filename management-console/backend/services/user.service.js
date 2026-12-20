import { query } from '../config/database.js';
import { ACCOUNT_STATUS_FILTER_SQL, deriveAccountStatus } from './account-status.js';

const ALLOWED_ROLE_FILTERS = new Set(['A', 'P', 'S']);

// Sort orders the user list accepts, by the value of its `sort` parameter.
// Only these fixed clauses reach the SQL. Accounts created before V28 have no
// created_at (NULL, "unknown"); they predate every dated account, so they
// come last when the newest are first and first when the oldest are first.
// The id breaks ties and orders the undated accounts among themselves.
export const LIST_USERS_SORT_ORDERS = Object.freeze({
  created_at_desc: 'created_at DESC NULLS LAST, id DESC',
  created_at_asc: 'created_at ASC NULLS FIRST, id ASC'
});

export const DEFAULT_LIST_USERS_SORT = 'created_at_desc';

function normalizeRoleFilter(role) {
  const normalized = String(role || '').trim().toUpperCase();
  return ALLOWED_ROLE_FILTERS.has(normalized) ? normalized : null;
}

function normalizeStatusFilter(status) {
  const normalized = String(status || '').trim().toLowerCase();
  return Object.hasOwn(ACCOUNT_STATUS_FILTER_SQL, normalized) ? normalized : null;
}

// The test account filter (users.is_test_account, V53): `true` lists only
// test accounts, `false` leaves them out; any other value lists both.
// Only these fixed clauses reach the SQL.
export const TEST_ACCOUNT_FILTER_SQL = Object.freeze({
  true: 'is_test_account = true',
  false: 'is_test_account = false'
});

function normalizeTestAccountFilter(testAccount) {
  if (typeof testAccount !== 'string' && typeof testAccount !== 'boolean') {
    return null;
  }
  const normalized = String(testAccount).trim().toLowerCase();
  return Object.hasOwn(TEST_ACCOUNT_FILTER_SQL, normalized) ? normalized : null;
}

export function buildListUsersFilter({ keywords = '', role = null, status = null, testAccount = null } = {}) {
  const normalizedKeywords = String(keywords || '').trim().toLowerCase();
  const normalizedRole = normalizeRoleFilter(role);
  const normalizedStatus = normalizeStatusFilter(status);
  const normalizedTestAccount = normalizeTestAccountFilter(testAccount);
  const filterClauses = ['anonymized_at IS NULL'];
  const params = [];

  if (normalizedKeywords) {
    params.push(`%${normalizedKeywords}%`);
    const idx = params.length;

    filterClauses.push(`(
      lower(coalesce(firstname, '')) LIKE $${idx}
      OR lower(coalesce(lastname, '')) LIKE $${idx}
      OR lower(coalesce(mail, '')) LIKE $${idx}
      OR lower(coalesce(name, '')) LIKE $${idx}
    )`);
  }

  if (normalizedRole) {
    params.push(normalizedRole);
    filterClauses.push(`role = $${params.length}`);
  }

  if (normalizedStatus) {
    filterClauses.push(`(${ACCOUNT_STATUS_FILTER_SQL[normalizedStatus]})`);
  }

  if (normalizedTestAccount) {
    filterClauses.push(TEST_ACCOUNT_FILTER_SQL[normalizedTestAccount]);
  }

  return {
    whereSql: `WHERE ${filterClauses.join(' AND ')}`,
    params
  };
}

export function buildListUsersOrder(sort) {
  const normalized = String(sort || '').trim().toLowerCase();
  const safeSort = Object.hasOwn(LIST_USERS_SORT_ORDERS, normalized)
    ? normalized
    : DEFAULT_LIST_USERS_SORT;

  return {
    sort: safeSort,
    orderSql: `ORDER BY ${LIST_USERS_SORT_ORDERS[safeSort]}`
  };
}

export async function listUsers(
  {
    keywords = '',
    role = null,
    status = null,
    testAccount = null,
    sort = DEFAULT_LIST_USERS_SORT,
    page = 1,
    pageSize = 10
  },
  { queryFn = query } = {}
) {
  const safePageSize = Math.min(Math.max(Number(pageSize) || 10, 1), 50);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safePageSize;
  const { whereSql, params } = buildListUsersFilter({ keywords, role, status, testAccount });
  const { sort: safeSort, orderSql } = buildListUsersOrder(sort);

  const countResult = await queryFn(
    `
      SELECT count(*)::int AS total
      FROM users
      ${whereSql}
    `,
    params
  );

  const total = countResult.rows[0]?.total || 0;

  params.push(safePageSize);
  const limitIndex = params.length;
  params.push(offset);
  const offsetIndex = params.length;

  const rowsResult = await queryFn(
    `
      SELECT
        id,
        firstname,
        lastname,
        mail,
        role,
        active,
        is_test_account,
        email_confirmed,
        created_at
      FROM users
      ${whereSql}
      ${orderSql}
      LIMIT $${limitIndex}
      OFFSET $${offsetIndex}
    `,
    params
  );

  const items = rowsResult.rows.map((row) => ({
    id: row.id,
    firstname: row.firstname || '',
    lastname: row.lastname || '',
    email: row.mail || '',
    role: row.role || '',
    active: row.active !== false,
    emailConfirmed: row.email_confirmed !== false,
    status: deriveAccountStatus({
      active: row.active,
      emailConfirmed: row.email_confirmed
    }),
    isTestAccount: row.is_test_account === true,
    createdAt: row.created_at || null
  }));

  return {
    items,
    total,
    sort: safeSort,
    page: safePage,
    pageSize: safePageSize,
    totalPages: Math.max(Math.ceil(total / safePageSize), 1)
  };
}

export async function getUserById(userId, { queryFn = query } = {}) {
  const normalizedId = Number(userId);

  if (!Number.isInteger(normalizedId) || normalizedId <= 0) {
    return null;
  }

  const result = await queryFn(
    `
      SELECT
        id,
        firstname,
        lastname,
        sex,
        mail,
        role,
        active,
        email_confirmed,
        is_test_account,
        last_login_at,
        anonymized_at,
        created_at
      FROM users
      WHERE id = $1
      LIMIT 1
    `,
    [normalizedId]
  );

  if (result.rowCount === 0) {
    return null;
  }

  const row = result.rows[0];

  return {
    id: row.id,
    firstname: row.firstname || '',
    lastname: row.lastname || '',
    sex: row.sex || '',
    email: row.mail || '',
    role: row.role || '',
    active: row.active !== false,
    emailConfirmed: row.email_confirmed !== false,
    status: deriveAccountStatus({
      active: row.active,
      emailConfirmed: row.email_confirmed,
      anonymizedAt: row.anonymized_at
    }),
    isTestAccount: row.is_test_account === true,
    lastLoginAt: row.last_login_at || null,
    createdAt: row.created_at || null
  };
}

// A unique violation on the account email: users_mail_lower_unique (V42), or
// users_mail_unique on a schema before V42.
function isUniqueMailViolation(error) {
  return error?.code === '23505'
    && ['users_mail_lower_unique', 'users_mail_unique'].includes(error.constraint);
}

export async function updateUserById(userId, payload, { queryFn = query } = {}) {
  const normalizedId = Number(userId);

  if (!Number.isInteger(normalizedId) || normalizedId <= 0) {
    throw new Error('INVALID_USER_ID');
  }

  const firstname = String(payload.firstname || '').trim();
  const lastname = String(payload.lastname || '').trim();
  const sex = String(payload.sex || '').trim().toUpperCase();
  const email = String(payload.email || '').trim().toLowerCase();
  const emailConfirmation = String(payload.email_confirmation || '').trim().toLowerCase();
  const role = String(payload.role || '').trim().toUpperCase();

  if (!firstname || !lastname || !sex || !email || !role) {
    throw new Error('MISSING_REQUIRED_FIELDS');
  }

  if (!['F', 'M', 'O'].includes(sex)) {
    throw new Error('INVALID_GENDER');
  }

  if (!['A', 'P', 'S'].includes(role)) {
    throw new Error('INVALID_ROLE');
  }

  if (email !== emailConfirmation) {
    throw new Error('EMAIL_CONFIRMATION_MISMATCH');
  }

  const currentResult = await queryFn(
    `
      SELECT id, role, mail, active, anonymized_at
      FROM users
      WHERE id = $1
      LIMIT 1
    `,
    [normalizedId]
  );

  if (currentResult.rowCount === 0) {
    throw new Error('USER_NOT_FOUND');
  }

  const currentUser = currentResult.rows[0];

  // An anonymized account names no one and must stay disabled: editing it
  // could give it a real email or reactivate it. The UPDATE below repeats the
  // condition, for an account forgotten after this read.
  if (currentUser.anonymized_at) {
    throw new Error('ACCOUNT_ANONYMIZED');
  }
  const active = Object.prototype.hasOwnProperty.call(payload, 'active')
    ? payload.active === true || payload.active === 'true' || payload.active === 'on'
    : currentUser.active !== false;
  const isRoleChanged = (currentUser.role || '') !== role;
  const isActiveChanged = (currentUser.active !== false) !== active;
  const validTransition =
    (currentUser.role === 'A' && role === 'P') ||
    (currentUser.role === 'P' && role === 'A') ||
    !isRoleChanged;

  if (!validTransition) {
    throw new Error('INVALID_ROLE_TRANSITION');
  }

  const duplicatedEmailResult = await queryFn(
    `
      SELECT id
      FROM users
      WHERE lower(mail) = $1
        AND id <> $2
      LIMIT 1
    `,
    [email, normalizedId]
  );

  if (duplicatedEmailResult.rowCount > 0) {
    throw new Error('EMAIL_ALREADY_EXISTS');
  }

  const fullName = `${firstname} ${lastname}`.trim();

  // users_mail_lower_unique (V42) backs the check above: an account that
  // takes the email after it makes this update fail, answered the same way.
  const updateResult = await queryFn(
    `
      UPDATE users
      SET firstname = $1,
          lastname = $2,
          name = $3,
          sex = $4,
          mail = $5,
          role = $6,
          active = $7,
          email_confirmed = CASE WHEN $7 = true THEN true ELSE email_confirmed END,
          session_version = CASE
            WHEN $9 = true THEN session_version + 1
            ELSE session_version
          END
      WHERE id = $8
        AND anonymized_at IS NULL
      RETURNING id, firstname, lastname, sex, mail, role, active, email_confirmed
    `,
    [
      firstname,
      lastname,
      fullName,
      sex,
      email,
      role,
      active,
      normalizedId,
      isRoleChanged || isActiveChanged
    ]
  ).catch((error) => {
    throw isUniqueMailViolation(error) ? new Error('EMAIL_ALREADY_EXISTS') : error;
  });

  // No row: the account was forgotten, or deleted, after the read above.
  // PostgreSQL re-checks the condition on the latest version of a row that a
  // concurrent transaction changed, so the forgetting always wins.
  if (updateResult.rowCount === 0) {
    const stillThere = await queryFn('SELECT 1 FROM users WHERE id = $1', [normalizedId]);
    throw new Error(stillThere.rowCount > 0 ? 'ACCOUNT_ANONYMIZED' : 'USER_NOT_FOUND');
  }

  const row = updateResult.rows[0];

  return {
    id: row.id,
    firstname: row.firstname || '',
    lastname: row.lastname || '',
    sex: row.sex || '',
    email: row.mail || '',
    role: row.role || '',
    active: row.active !== false,
    emailConfirmed: row.email_confirmed !== false
  };
}
