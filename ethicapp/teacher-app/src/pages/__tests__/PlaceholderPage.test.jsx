import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import PlaceholderPage from '../PlaceholderPage.jsx';

// A smoke test of the Vitest setup (#1512): the page renders inside a router
// on happy-dom, and the jest-dom matchers are registered.
function renderAt(path) {
  const router = createMemoryRouter([{ path: '*', element: <PlaceholderPage /> }], {
    initialEntries: [path]
  });
  return render(<RouterProvider router={router} />);
}

describe('PlaceholderPage', () => {
  it('shows the current route and a link back to the AngularJS app', () => {
    renderAt('/activities/42');

    expect(screen.getByRole('heading', { level: 1, name: 'EthicApp' })).toBeInTheDocument();
    expect(screen.getByText('/activities/42')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to EthicApp' })).toHaveAttribute('href', '/home');
  });
});
