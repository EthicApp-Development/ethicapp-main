// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppProviders } from '../../app/providers.jsx';
import { fetchUsers } from '../../api/usersApi.js';
import UsersPage from '../UsersPage.jsx';

vi.mock('../../api/usersApi.js', () => ({
  fetchUsers: vi.fn()
}));

const USERS = Object.freeze([
  {
    id: 3,
    firstname: 'Alumno',
    lastname: 'Uno',
    email: 'alumno1@example.test',
    role: 'A',
    active: true,
    emailConfirmed: true,
    status: 'active',
    isTestAccount: true,
    createdAt: '2026-03-01T12:00:00.000Z'
  },
  {
    id: 4,
    firstname: 'Ana',
    lastname: 'Real',
    email: 'ana@example.test',
    role: 'A',
    active: true,
    emailConfirmed: true,
    status: 'active',
    isTestAccount: false,
    createdAt: '2026-03-02T12:00:00.000Z'
  }
]);

let container;
let root;

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderPage() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root.render(
      <AppProviders>
        <MemoryRouter initialEntries={['/users']}>
          <Routes>
            <Route path="/users" element={<UsersPage />} />
          </Routes>
        </MemoryRouter>
      </AppProviders>
    );
  });
  await flush();
}

function byTestId(testId) {
  return document.querySelector(`[data-testid="${testId}"]`);
}

async function selectValue(select, value) {
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
  await act(async () => {
    setValue.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(fetchUsers).mockReset().mockResolvedValue({
    items: USERS,
    page: 1,
    totalPages: 1,
    total: USERS.length,
    sort: 'created_at_desc'
  });
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  document.body.innerHTML = '';
});

describe('UsersPage: test accounts (#1335)', () => {
  it('shows a badge on test accounts only', async () => {
    await renderPage();

    const rows = container.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('[data-testid="user-row-test-account"]').textContent).toBe('Test account');
    expect(rows[1].querySelector('[data-testid="user-row-test-account"]')).toBeNull();
  });

  it('filters by test account when the search is submitted', async () => {
    await renderPage();
    expect(fetchUsers).toHaveBeenLastCalledWith(expect.objectContaining({ testAccount: '' }));

    const filter = byTestId('users-test-account-filter');
    expect([...filter.options].map((option) => [option.value, option.textContent])).toEqual([
      ['', 'All accounts'],
      ['true', 'Test accounts only'],
      ['false', 'Without test accounts']
    ]);

    await selectValue(filter, 'true');
    await act(async () => {
      container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(fetchUsers).toHaveBeenLastCalledWith(expect.objectContaining({ testAccount: 'true', page: 1 }));
  });
});
