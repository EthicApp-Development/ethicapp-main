// The launch wizard (#1581, epic #1503): the React port of the AngularJS
// `#!/activities/new` and `#!/activities/new/:designId`. Step 1's list,
// search, errors line and preview; the step in the URL; step 2's
// description, earlier descriptions, AI services and time mode; the launch
// and its failures.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LAUNCH_STAGES, LaunchActivityError } from '../../api/activitiesApi.js';
import { OLDER, READY, TIMED, WITH_AI, WITH_ERRORS } from './launchFixtures.js';
import { fakeApis, refusal, renderWizard, t } from './launchTestSupport.jsx';

const heading = () => screen.findByRole('heading', { level: 2, name: t('launch_activity_title') });
const designList = () => screen.findByRole('radiogroup', { name: t('launch_wizard_designs_label') });
const designOption = (title) => screen.getByRole('radio', { name: new RegExp(title) });
const preview = () => screen.getByRole('complementary', { name: t('launch_wizard_preview') });
const nextButton = () => screen.getByRole('button', { name: t('launch_wizard_next') });
const descriptionField = () => screen.findByRole('textbox', { name: t('launch_activity_description_label') });
const launchButton = () => screen.getByRole('button', { name: t('launch_wizard_launch') });
const location = () => screen.getByTestId('location').textContent;
// "n diseños", the count the search leaves (the location probe is a status too).
const listCount = () => document.querySelector('.launch-wizard-order');

async function chooseAndContinue(title) {
  await designList();
  fireEvent.click(designOption(title));
  fireEvent.click(nextButton());
  return descriptionField();
}

describe('LaunchWizard step 1', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists the teacher\'s launchable designs, most recently launched first, and counts those with errors', async () => {
    renderWizard();
    await heading();
    const list = await designList();

    // OLDER was launched last; READY only created. WITH_ERRORS and ARCHIVED are left out.
    expect(within(list).getAllByRole('radio').map((radio) => radio.closest('label').querySelector('.launch-design-row-title').textContent))
      .toEqual([OLDER.design.title, READY.design.title]);
    expect(listCount()).toHaveTextContent(t('launch_wizard_order_other', { count: 2 }));
    expect(screen.getByText(t('launch_wizard_errors_one', { count: 1 }), { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('launch_wizard_review_in_designs') })).toHaveAttribute('href', '/designs?status=errors');
    expect(screen.getByText(t('launch_wizard_preview_empty'))).toBeInTheDocument();
    expect(screen.getByText(t('launch_wizard_nothing_chosen'))).toBeInTheDocument();
    expect(nextButton()).toBeDisabled();
  });

  it('narrows the list by a search of the title, the case or a tag, without accents', async () => {
    const user = userEvent.setup();
    renderWizard();
    await designList();

    await user.type(screen.getByRole('searchbox', { name: t('search_designs') }), 'privacidad');
    await waitFor(() => expect(screen.queryByRole('radio', { name: /Decir la verdad/ })).toBeNull());
    expect(designOption('Privacidad en salud')).toBeInTheDocument();
    expect(listCount()).toHaveTextContent(t('launch_wizard_order_one', { count: 1 }));

    await user.type(screen.getByRole('searchbox', { name: t('search_designs') }), ' nada');
    expect(await screen.findByText(t('empty_launch_designs_search_message'))).toBeInTheDocument();
    expect(listCount()).toHaveTextContent(t('launch_wizard_order_other', { count: 0 }));
  });

  it('previews the chosen design, its phases and AI services, and links to its viewer in a new tab', async () => {
    renderWizard({ apis: fakeApis({ designs: [READY, WITH_AI] }) });
    await designList();

    fireEvent.click(designOption('Con IA'));

    expect(within(preview()).getByRole('heading', { level: 3 })).toHaveTextContent('Con IA');
    expect(preview()).toHaveTextContent(t('launch_wizard_phases_other', { count: 2 }));
    expect(preview()).toHaveTextContent(t('design_no_case_associated'));
    const phases = within(within(preview()).getByRole('list', { name: t('launch_wizard_phases_label') })).getAllByRole('listitem');
    expect(phases).toHaveLength(2);
    expect(phases[0]).toHaveTextContent(t('activity_bar_phase_mode_individual'));
    expect(phases[0]).toHaveTextContent(t('launch_wizard_questions_one', { count: 1 }));
    expect(await within(phases[0]).findByText(/Revisor/)).toBeInTheDocument();
    expect(phases[1]).toHaveTextContent(t('launch_wizard_phase_team_size', { size: 3 }));
    expect(phases[1]).toHaveTextContent(t('launch_wizard_phase_chat'));
    const viewDesign = within(preview()).getByRole('link', { name: new RegExp(`^${t('launch_wizard_view_design')}`) });
    expect(viewDesign).toHaveAttribute('href', '/teacher/designs/12');
    expect(viewDesign).toHaveAttribute('target', '_blank');
    expect(screen.getByText(t('launch_wizard_chosen'), { exact: false })).toHaveTextContent('Con IA');
    expect(nextButton()).toBeEnabled();
  });

  it('does not read the services listing for a design without AI services', async () => {
    const { apis } = renderWizard();
    await designList();

    fireEvent.click(designOption('Decir la verdad'));

    expect(within(preview()).getByRole('heading', { level: 3 })).toHaveTextContent('Decir la verdad');
    expect(apis.externalServicesApi.catalog).not.toHaveBeenCalled();
  });

  it('offers to create a design when the teacher has none to launch, with the errors line', async () => {
    renderWizard({ apis: fakeApis({ designs: [WITH_ERRORS] }) });
    await heading();

    expect(await screen.findByText(t('empty_launch_designs_message'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('empty_launch_designs_link') })).toHaveAttribute('href', '/designs/new');
    expect(screen.getByRole('link', { name: t('launch_wizard_review_in_designs') })).toHaveAttribute('href', '/designs?status=errors');
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('says when the designs cannot be read, and reads them again on retry', async () => {
    const apis = fakeApis();
    apis.designsApi.list.mockRejectedValueOnce(refusal(500));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderWizard({ apis });

    expect(await screen.findByRole('alert')).toHaveTextContent(t('launch_wizard_load_failed'));
    fireEvent.click(screen.getByRole('button', { name: t('launch_wizard_retry') }));

    expect(await designList()).toBeInTheDocument();
    expect(apis.designsApi.list).toHaveBeenCalledTimes(2);
  });

  it('lists the designs without launch dates when the activities cannot be read', async () => {
    const apis = fakeApis();
    apis.activitiesApi.list.mockRejectedValue(refusal(500));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    renderWizard({ apis });

    const list = await designList();
    expect(within(list).getAllByRole('radio')).toHaveLength(2);
    expect(designOption('Decir la verdad').closest('.launch-design-row'))
      .toBe(within(list).getAllByRole('radio')[0].closest('.launch-design-row'));
  });

  it('stays on step 1 and says so for the route of a design that cannot be launched', async () => {
    renderWizard({ path: '/activities/new/9' });
    await designList();

    expect(screen.getByRole('alert')).toHaveTextContent(t('launch_wizard_error_route_design'));
    expect(screen.queryByRole('textbox', { name: t('launch_activity_description_label') })).toBeNull();
    expect(nextButton()).toBeDisabled();
    await waitFor(() => expect(location()).toBe('/activities/new/9?step=1'));
  });

  it('starts over on step 1 for `?step=2` without a design', async () => {
    renderWizard({ path: '/activities/new?step=2' });
    await designList();

    await waitFor(() => expect(location()).toBe('/activities/new'));
    expect(nextButton()).toBeDisabled();
  });

  it('cancels back to the previous page, or home without one', async () => {
    const { assignLocation } = renderWizard();
    await designList();
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const length = vi.spyOn(window.history, 'length', 'get').mockReturnValue(3);

    fireEvent.click(screen.getByRole('button', { name: t('cancel') }));
    expect(back).toHaveBeenCalledTimes(1);

    // The home is React since #1584: the router opens it.
    length.mockReturnValue(1);
    fireEvent.click(screen.getByRole('button', { name: t('cancel') }));
    expect(location()).toBe('/');
    expect(assignLocation).not.toHaveBeenCalled();
    expect(back).toHaveBeenCalledTimes(1);
  });
});

describe('LaunchWizard steps in the URL', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('moves to step 2 with `?step=2`, and "Change design" goes back with the choice kept', async () => {
    renderWizard();
    const field = await chooseAndContinue('Decir la verdad');

    expect(location()).toBe('/activities/new?step=2');
    await waitFor(() => expect(field).toHaveFocus());
    expect(screen.getAllByText('Decir la verdad').length).toBeGreaterThan(0);
    fireEvent.change(field, { target: { value: 'Sección 4' } });

    fireEvent.click(screen.getByRole('button', { name: t('launch_wizard_change_design') }));

    await designList();
    expect(location()).toBe('/activities/new');
    expect(designOption('Decir la verdad')).toBeChecked();
    fireEvent.click(nextButton());
    expect(await descriptionField()).toHaveValue('Sección 4');
  });

  it('opens the route of a design on step 2, and its step 1 is a new history entry', async () => {
    renderWizard({ path: '/activities/new/7' });

    expect(await descriptionField()).toBeInTheDocument();
    expect(location()).toBe('/activities/new/7');
    const stepper = screen.getByRole('navigation', { name: t('launch_wizard_steps_label') });
    fireEvent.click(within(stepper).getByRole('button'));

    await designList();
    expect(location()).toBe('/activities/new/7?step=1');
    expect(designOption('Decir la verdad')).toBeChecked();
  });

  it('moves on with a double click on a row', async () => {
    renderWizard();
    await designList();

    fireEvent.doubleClick(designOption('Decir la verdad').closest('label'));

    expect(await descriptionField()).toBeInTheDocument();
    expect(location()).toBe('/activities/new?step=2');
  });
});

describe('LaunchWizard step 2', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('needs a description, and offers the teacher\'s earlier ones', async () => {
    renderWizard({ path: '/activities/new/7' });
    const field = await descriptionField();

    await waitFor(() => expect(launchButton()).toBeDisabled());
    const earlier = within(screen.getByRole('list', { name: t('launch_wizard_used_before') })).getAllByRole('button');
    expect(earlier.map((button) => button.textContent)).toEqual(['Sección 3', 'Sección 2']);

    fireEvent.click(earlier[0]);
    expect(field).toHaveValue('Sección 3');
    expect(launchButton()).toBeEnabled();
    fireEvent.change(field, { target: { value: '   ' } });
    expect(launchButton()).toBeDisabled();
    // No AI service and no phase duration: neither card.
    expect(screen.queryByRole('group', { name: t('launch_wizard_time_title') })).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('launches with the trimmed description, then opens the React dashboard', async () => {
    const { apis, assignLocation } = renderWizard({ path: '/activities/new/7' });
    const field = await descriptionField();
    await waitFor(() => expect(apis.designsApi.aiServices).toHaveBeenCalledWith(7));

    fireEvent.change(field, { target: { value: '  Sección 4  ' } });
    fireEvent.click(launchButton());

    await waitFor(() => expect(location()).toBe('/activities/77'));
    expect(apis.designsApi.isValid).toHaveBeenCalledWith(7);
    expect(apis.activitiesApi.launch).toHaveBeenCalledWith(READY, 'Sección 4', { aiServices: undefined, timeMode: undefined });
    expect(assignLocation).not.toHaveBeenCalled();
  });

  it('sends the time mode of a design with phase durations', async () => {
    const { apis } = renderWizard({ path: '/activities/new/11', apis: fakeApis({ designs: [TIMED] }) });
    await descriptionField();

    const group = screen.getByRole('group', { name: t('launch_wizard_time_title') });
    expect(group).toHaveTextContent(t('launch_wizard_time_phases_all', { minutes: 20, timed: 2, total: 2 }));
    expect(within(group).getByRole('radio', { name: new RegExp(`^${t('launch_wizard_time_soft')}`) })).toBeChecked();
    fireEvent.click(within(group).getByRole('radio', { name: new RegExp(`^${t('launch_wizard_time_hard')}`) }));

    fireEvent.change(await descriptionField(), { target: { value: 'Sección 1' } });
    await waitFor(() => expect(launchButton()).toBeEnabled());
    fireEvent.click(launchButton());

    await waitFor(() => expect(apis.activitiesApi.launch).toHaveBeenCalled());
    expect(apis.activitiesApi.launch.mock.calls[0][2]).toEqual({ aiServices: undefined, timeMode: 'hard' });
  });

  it('shows the AI services that can run, and the switch turns them off for the activity', async () => {
    const apis = fakeApis({
      designs: [WITH_AI],
      aiServices: [{ phaseNumber: 1, serviceId: 'mock-ai-response-review', canRun: true }]
    });
    renderWizard({ path: '/activities/new/12', apis });
    await descriptionField();

    const toggle = await screen.findByRole('switch', { name: t('launch_wizard_ai_switch') });
    const card = screen.getByRole('region', { name: t('launch_wizard_ai_switch') });
    expect(toggle).toBeChecked();
    expect(card).toHaveTextContent(t('launch_wizard_ai_switch_on_help'));
    expect(card).toHaveTextContent(t('launch_wizard_phase_label', { number: 1 }));
    expect(card).toHaveTextContent('Revisor');
    expect(card).toHaveTextContent(t('launch_wizard_ai_available'));
    expect(screen.getByText(t('launch_wizard_ai_summary_one', { count: 1 }), { exact: false })).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(card).toHaveTextContent(t('launch_wizard_ai_switch_off_help'));
    expect(card).toHaveTextContent(t('launch_wizard_ai_off_note'));

    fireEvent.change(await descriptionField(), { target: { value: 'Sección 1' } });
    fireEvent.click(launchButton());
    await waitFor(() => expect(apis.activitiesApi.launch).toHaveBeenCalled());
    expect(apis.activitiesApi.launch.mock.calls[0][2]).toEqual({ aiServices: false, timeMode: undefined });
  });

  it('says which AI services cannot run, by id when the installation does not register them', async () => {
    const apis = fakeApis({
      designs: [WITH_AI],
      aiServices: [{ phaseNumber: 1, serviceId: 'retired-service', canRun: false }]
    });
    renderWizard({ path: '/activities/new/12', apis });
    await descriptionField();

    const card = screen.getByRole('region', { name: t('launch_wizard_ai_title') });
    expect(await within(card).findByText(t('activity_services_not_running_text'))).toBeInTheDocument();
    expect(card).toHaveTextContent('retired-service');
    expect(card).toHaveTextContent(t('external_services_unlisted_note'));
    expect(card).toHaveTextContent(t('launch_wizard_ai_unlisted_remove'));
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('says a design is no longer available when its AI services check answers 404', async () => {
    const apis = fakeApis({ designs: [WITH_AI] });
    apis.designsApi.aiServices.mockRejectedValue(refusal(404));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    renderWizard({ path: '/activities/new/12', apis });
    await descriptionField();

    expect(await screen.findByRole('alert')).toHaveTextContent(t('launch_wizard_error_design_unavailable'));
    expect(screen.getByRole('region', { name: t('launch_wizard_ai_title') })).toHaveTextContent(t('launch_wizard_ai_check_failed'));
  });

  it('refuses a design that is no longer valid', async () => {
    const apis = fakeApis({ valid: false });
    renderWizard({ path: '/activities/new/7', apis });
    fireEvent.change(await descriptionField(), { target: { value: 'Sección 1' } });
    await waitFor(() => expect(launchButton()).toBeEnabled());

    fireEvent.click(launchButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(t('faulty_design'));
    expect(apis.activitiesApi.launch).not.toHaveBeenCalled();
    expect(launchButton()).toBeEnabled();
  });

  it.each([
    [LAUNCH_STAGES.SESSION, refusal(403), 'launch_wizard_error_not_allowed'],
    [LAUNCH_STAGES.SESSION, refusal(500), 'launch_wizard_error_failed'],
    [LAUNCH_STAGES.ACTIVITY, refusal(404), 'launch_wizard_error_design_unavailable'],
    [LAUNCH_STAGES.ACTIVITY, refusal(409, 'DESIGN_INCOMPLETE'), 'launch_wizard_error_design_incomplete'],
    [LAUNCH_STAGES.ACTIVITY, refusal(409, 'SESSION_ALREADY_LAUNCHED'), 'launch_wizard_error_session_launched']
  ])('says why a launch failed at the %s stage (%s), and stays on step 2', async (stage, cause, key) => {
    const apis = fakeApis();
    apis.activitiesApi.launch.mockRejectedValueOnce(new LaunchActivityError(stage, cause));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderWizard({ path: '/activities/new/7', apis });
    fireEvent.change(await descriptionField(), { target: { value: 'Sección 1' } });
    await waitFor(() => expect(launchButton()).toBeEnabled());

    await act(async () => {
      fireEvent.click(launchButton());
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(t(key));
    expect(location()).toBe('/activities/new/7');
    expect(launchButton()).toBeEnabled();

    // The same step launches once the requests answer again.
    fireEvent.click(launchButton());
    await waitFor(() => expect(location()).toBe('/activities/77'));
  });
});
