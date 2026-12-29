import { act, render, renderHook, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DashboardLayout from '../DashboardLayout.jsx';
import { useDashboardLayout } from '../useDashboardLayout.js';
import { installMatchMedia } from './fakeMatchMedia.js';

// A rail with its own state, to see that it survives the breakpoint.
function Rail() {
  const [count, setCount] = useState(0);
  return <button type="button" onClick={() => setCount(count + 1)}>{`rail ${count}`}</button>;
}

function Page() {
  const { layout, railFolded } = useDashboardLayout();
  return (
    <DashboardLayout
      layout={layout}
      railFolded={railFolded}
      bar={<section aria-label="bar">bar</section>}
      rail={<Rail />}
      phasePills={<div>pills</div>}
      tabs={<div>tabs</div>}
    />
  );
}

describe('useDashboardLayout', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    [1920, 'wide'],
    [1366, 'wide'],
    [1200, 'wide'],
    [1199, 'narrow'],
    [1024, 'narrow']
  ])('is %i px wide: %s, with the rail unfolded', (width, layout) => {
    installMatchMedia(width);
    const { result } = renderHook(() => useDashboardLayout());

    expect(result.current).toEqual({ layout, railFolded: false });
  });

  it.each([
    [1920, false],
    [1600, false],
    [1599, true],
    [1366, true],
    [1200, true],
    [1199, false],
    [1024, false]
  ])('folds the rail while the side panel is open at %i px: %s', (width, folded) => {
    installMatchMedia(width);
    const { result, rerender } = renderHook(({ panelOpen }) => useDashboardLayout({ panelOpen }), {
      initialProps: { panelOpen: true }
    });

    expect(result.current.railFolded).toBe(folded);
    rerender({ panelOpen: false });
    expect(result.current.railFolded).toBe(false);
  });

  it('unfolds the rail when the window grows to 1600 px with the panel open', () => {
    const viewport = installMatchMedia(1366);
    const { result } = renderHook(() => useDashboardLayout({ panelOpen: true }));

    expect(result.current).toEqual({ layout: 'wide', railFolded: true });
    act(() => viewport.resize(1920));
    expect(result.current).toEqual({ layout: 'wide', railFolded: false });
    act(() => viewport.resize(1024));
    expect(result.current).toEqual({ layout: 'narrow', railFolded: false });
  });

  it('follows the window across 1200 px', () => {
    const viewport = installMatchMedia(1366);
    const { result } = renderHook(() => useDashboardLayout());

    act(() => viewport.resize(1024));
    expect(result.current.layout).toBe('narrow');
    act(() => viewport.resize(1920));
    expect(result.current.layout).toBe('wide');
  });
});

describe('DashboardLayout', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('puts the rail on the left of the main column from 1200 px, without the pills', () => {
    installMatchMedia(1920);
    const { container } = render(<Page />);

    const rail = screen.getByRole('complementary', { name: 'dashboard_rail_label' });
    const grid = container.querySelector('.activity-dashboard-grid');
    expect(grid).toHaveClass('activity-dashboard-two-columns');
    expect(grid.firstElementChild).toBe(rail);
    expect(screen.queryByText('pills')).toBeNull();
    // The bar is the page's own child, which it sticks in.
    expect(screen.getByRole('region', { name: 'bar' }).parentElement).toHaveClass('activity-dashboard-page');
  });

  it('puts the pills above the tabs and the rail under the main area below 1200 px', () => {
    installMatchMedia(1024);
    const { container } = render(<Page />);

    const grid = container.querySelector('.activity-dashboard-grid');
    expect(grid).toHaveClass('activity-dashboard-one-column');
    const main = container.querySelector('.activity-dashboard-main');
    expect(main).toHaveTextContent('pillstabs');
    const sections = screen.getByRole('complementary', { name: 'dashboard_sections_label' });
    expect(grid.lastElementChild).toBe(sections);
  });

  it('keeps the rail\'s state across the breakpoint', () => {
    const viewport = installMatchMedia(1366);
    render(<Page />);

    act(() => screen.getByRole('button', { name: 'rail 0' }).click());
    act(() => viewport.resize(1024));

    expect(screen.getByRole('button', { name: 'rail 1' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'dashboard_sections_label' })).toBeInTheDocument();
  });

  it('adds the side panel when given one', () => {
    const { container } = render(<DashboardLayout layout="wide" tabs={<div>tabs</div>} panel={<div>panel</div>} />);

    expect(container.querySelector('.activity-dashboard-grid')).toHaveClass('activity-dashboard-with-panel');
    expect(screen.getByText('panel')).toBeInTheDocument();
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});
