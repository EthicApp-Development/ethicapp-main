import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import DashboardTabs from '../DashboardTabs.jsx';

function renderTabs(props = {}) {
  return render(
    <DashboardTabs
      responses={<p>responses content</p>}
      caseMaterial={<p>case content</p>}
      design={<p>design content</p>}
      participants={<p>participants content</p>}
      participantCount={28}
      {...props}
    />
  );
}

describe('DashboardTabs', () => {
  it('opens on the responses, in a named tab list', () => {
    renderTabs();

    expect(screen.getByRole('tablist', { name: 'dashboard_main_tabs_label' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'responses_title_text', 'activity_case_tab_title', 'activity_design_tab_title', 'dashboard_participants_tab'
    ]);
    const responses = screen.getByRole('tab', { name: 'responses_title_text' });
    expect(responses).toHaveAttribute('aria-selected', 'true');
    expect(responses).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('tabpanel', { name: 'responses_title_text' })).toHaveTextContent('responses content');
    expect(screen.getByText('design content')).not.toBeVisible();
  });

  it('shows the tab clicked and keeps every panel mounted', () => {
    renderTabs();

    fireEvent.click(screen.getByRole('tab', { name: 'activity_design_tab_title' }));

    expect(screen.getByRole('tabpanel', { name: 'activity_design_tab_title' })).toHaveTextContent('design content');
    expect(screen.getByText('responses content')).not.toBeVisible();
    expect(screen.getByRole('tab', { name: 'responses_title_text' })).toHaveAttribute('tabindex', '-1');
  });

  it('moves with the arrow keys, Home and End', () => {
    renderTabs();
    const tab = (name) => screen.getByRole('tab', { name });

    tab('responses_title_text').focus();
    fireEvent.keyDown(tab('responses_title_text'), { key: 'ArrowRight' });
    expect(tab('activity_case_tab_title')).toHaveFocus();
    expect(tab('activity_case_tab_title')).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(tab('activity_case_tab_title'), { key: 'End' });
    expect(tab('dashboard_participants_tab')).toHaveFocus();
    fireEvent.keyDown(tab('dashboard_participants_tab'), { key: 'ArrowRight' });
    expect(tab('responses_title_text')).toHaveFocus();
    fireEvent.keyDown(tab('responses_title_text'), { key: 'ArrowLeft' });
    expect(tab('dashboard_participants_tab')).toHaveFocus();
    fireEvent.keyDown(tab('dashboard_participants_tab'), { key: 'Home' });
    expect(tab('responses_title_text')).toHaveAttribute('aria-selected', 'true');
  });

  it('leaves the case tab out for an activity without a case', () => {
    renderTabs({ caseMaterial: null, selectedTab: 'case' });

    expect(screen.queryByRole('tab', { name: 'activity_case_tab_title' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'responses_title_text' })).toHaveAttribute('aria-selected', 'true');
  });

  it('follows the selection the page keeps', () => {
    const onSelectTab = vi.fn();
    const { rerender } = renderTabs({ selectedTab: 'participants', onSelectTab });

    expect(screen.getByRole('tab', { name: 'dashboard_participants_tab' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'activity_design_tab_title' }));
    expect(onSelectTab).toHaveBeenCalledWith('design');
    // Not selected until the page says so.
    expect(screen.getByRole('tab', { name: 'dashboard_participants_tab' })).toHaveAttribute('aria-selected', 'true');

    rerender(<DashboardTabs selectedTab="design" onSelectTab={onSelectTab} design={<p>design content</p>} />);
    expect(screen.getByRole('tab', { name: 'activity_design_tab_title' })).toHaveAttribute('aria-selected', 'true');
  });
});
