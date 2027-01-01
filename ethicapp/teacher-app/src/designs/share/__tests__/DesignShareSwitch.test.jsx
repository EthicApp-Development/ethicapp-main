import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFakeClient,
  listedDesign,
  ok,
  refusal,
  renderAt,
  servicesOver
} from '../../library/__tests__/designsTestSupport.jsx';
import DesignShareSwitch from '../DesignShareSwitch.jsx';

const PRIVATE_CASE = Object.freeze({
  id: 5,
  title: 'The case',
  authorFirstname: 'Ana',
  authorLastname: 'Pérez',
  visibility: 'private',
  licenseCode: 'CC-BY-NC-SA-4.0',
  rightsStatus: 'own_work',
  languageCode: 'es_CL',
  tags: []
});

const LICENSES = [
  { code: 'CC-BY-4.0', name: 'CC BY 4.0' },
  { code: 'CC-BY-NC-SA-4.0', name: 'CC BY-NC-SA 4.0' }
];

// The switch in a host that keeps the design as the library does.
function Host({ initial, services, onNotice, showLabel }) {
  const [design, setDesign] = useState(initial);
  return (
    <DesignShareSwitch
      design={design}
      title={design.design.title}
      showLabel={showLabel}
      designsApi={services.designsApi}
      casesApi={services.casesApi}
      onNotice={onNotice}
      onChanged={({ visibility, associatedCase }) => setDesign((current) => ({
        ...current,
        visibility,
        ...(associatedCase ? { associatedCase } : {})
      }))}
    />
  );
}

function renderSwitch(design, handlers = {}, { onNotice, showLabel = false } = {}) {
  const store = { visibility: design.visibility, caseVisibility: design.associatedCase?.visibility ?? null };
  const fake = createFakeClient({
    [`PATCH /designs/${design.id}/toggle_public`]: () => {
      if (store.visibility !== 'public' && store.caseVisibility && store.caseVisibility !== 'public') {
        throw refusal(409, 'CASE_VISIBILITY_REQUIRED');
      }
      store.visibility = store.visibility === 'public' ? 'private' : 'public';
      return ok({ id: design.id, visibility: store.visibility, public: store.visibility === 'public' });
    },
    'GET /cases/5': () => ok({ ...PRIVATE_CASE, visibility: store.caseVisibility }),
    'GET /licenses': () => ok(LICENSES),
    'PATCH /cases/5/sharing': ({ body }) => {
      store.caseVisibility = body.visibility;
      return ok({ id: 5, ...body, public: body.visibility === 'public' });
    },
    ...handlers
  });
  const services = servicesOver(fake.client);
  const view = renderAt(
    <Host initial={design} services={services} onNotice={onNotice} showLabel={showLabel} />,
    { path: '/designs' }
  );
  return { ...view, fake, store };
}

const shareSwitch = (title) => screen.getByRole('switch', { name: `designs_share_switch_label: ${title}` });
const caseDialog = () => screen.getByRole('dialog', { name: 'case_publication_settings_modal_title' });

describe('DesignShareSwitch', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shares a design without a case, and stops sharing it', async () => {
    const { fake } = renderSwitch(listedDesign({ id: 1, title: 'Plain' }));

    expect(shareSwitch('Plain')).not.toBeChecked();
    fireEvent.click(shareSwitch('Plain'));
    await waitFor(() => expect(shareSwitch('Plain')).toBeChecked());
    fireEvent.click(shareSwitch('Plain'));
    await waitFor(() => expect(shareSwitch('Plain')).not.toBeChecked());
    expect(fake.callsTo('PATCH', '/designs/1/toggle_public')).toHaveLength(2);
    expect(fake.calls.some((call) => call.path.startsWith('/cases'))).toBe(false);
  });

  it('has no visible label unless asked, as in the library', () => {
    renderSwitch(listedDesign({ id: 1, title: 'Plain' }));

    expect(shareSwitch('Plain')).toBeInTheDocument();
    expect(screen.queryByText('designs_share_switch_label')).toBeNull();
  });

  it('is disabled with its reason for a design with errors or an archived one', () => {
    renderSwitch(listedDesign({ id: 1, title: 'Broken', complete: false }));
    expect(shareSwitch('Broken')).toBeDisabled();
    expect(shareSwitch('Broken')).toHaveAccessibleDescription('designs_sharing_disabled_errors');
  });

  it('asks to publish a private case, says it cannot be fully undone, and cancelling changes nothing', async () => {
    const { fake } = renderSwitch(listedDesign({ id: 2, title: 'With case', caseId: 5, associatedCase: PRIVATE_CASE }));

    fireEvent.click(shareSwitch('With case'));
    const dialog = await screen.findByRole('dialog', { name: 'case_publication_settings_modal_title' });
    expect(dialog).toHaveTextContent('case_publication_notice_body');
    expect(dialog).toHaveTextContent('case_publication_notice_private_later');
    expect(await within(dialog).findByRole('combobox', { name: 'visibility' })).toHaveValue('private');
    expect(dialog).toHaveTextContent('The case');
    expect(dialog).toHaveTextContent('Ana Pérez');
    expect(within(dialog).getByRole('link', { name: /open_case_in_new_tab/ })).toHaveAttribute('href', '/teacher/cases/5');

    fireEvent.click(within(dialog).getAllByRole('button', { name: 'cancel' }).at(-1));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(shareSwitch('With case')).toBeEnabled());
    expect(shareSwitch('With case')).not.toBeChecked();
    expect(fake.callsTo('PATCH', '/cases/5/sharing')).toHaveLength(0);
    expect(fake.callsTo('PATCH', '/designs/2/toggle_public')).toHaveLength(0);
  });

  it('keeps the dialog open while the case stays private', async () => {
    renderSwitch(listedDesign({ id: 2, title: 'With case', caseId: 5, associatedCase: PRIVATE_CASE }));

    fireEvent.click(shareSwitch('With case'));
    const dialog = await screen.findByRole('dialog', { name: 'case_publication_settings_modal_title' });
    await within(dialog).findByRole('combobox', { name: 'visibility' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'save_and_publish_design' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('case_publication_settings_not_public');
    expect(caseDialog()).toBeInTheDocument();
  });

  it('publishes the case with its rights, then shares the design', async () => {
    const { fake } = renderSwitch(listedDesign({ id: 2, title: 'With case', caseId: 5, associatedCase: PRIVATE_CASE }));

    fireEvent.click(shareSwitch('With case'));
    const dialog = await screen.findByRole('dialog', { name: 'case_publication_settings_modal_title' });
    fireEvent.change(await within(dialog).findByRole('combobox', { name: 'visibility' }), { target: { value: 'public' } });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'rights_status' }), { target: { value: 'open_license' } });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'license' }), { target: { value: 'CC-BY-4.0' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'attribution_text' }), { target: { value: 'Ana Pérez, 2026' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'save_and_publish_design' }));

    await waitFor(() => expect(shareSwitch('With case')).toBeChecked());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fake.callsTo('PATCH', '/cases/5/sharing')[0].body).toEqual({
      visibility: 'public',
      licenseCode: 'CC-BY-4.0',
      attributionText: 'Ana Pérez, 2026',
      rightsStatus: 'open_license',
      licenseNotes: '',
      permissionStatement: '',
      commercialSource: ''
    });
    expect(fake.callsTo('PATCH', '/designs/2/toggle_public')).toHaveLength(1);
  });

  it('asks for the case when the list thought it public and the server refuses', async () => {
    const stale = { ...PRIVATE_CASE, visibility: 'public' };
    const { fake, store } = renderSwitch(listedDesign({ id: 2, title: 'Stale', caseId: 5, associatedCase: stale }));
    store.caseVisibility = 'private';

    fireEvent.click(shareSwitch('Stale'));
    const dialog = await screen.findByRole('dialog', { name: 'case_publication_settings_modal_title' });
    expect(await within(dialog).findByRole('combobox', { name: 'visibility' })).toHaveValue('private');
    expect(fake.callsTo('PATCH', '/designs/2/toggle_public')).toHaveLength(1);
  });

  it('reads the case of a design without its list fields', async () => {
    const design = listedDesign({ id: 2, title: 'From viewer', caseId: 5 });
    delete design.associatedCase;
    const { fake } = renderSwitch(design, { 'GET /designs/2/case': () => ok(PRIVATE_CASE) });

    fireEvent.click(shareSwitch('From viewer'));
    await screen.findByRole('dialog', { name: 'case_publication_settings_modal_title' });
    expect(fake.callsTo('GET', '/designs/2/case')).toHaveLength(1);
  });

  it('reports a failed change as a notice, or under itself without one', async () => {
    const onNotice = vi.fn();
    const failing = { 'PATCH /designs/1/toggle_public': () => { throw refusal(500, null); } };
    const { unmount } = renderSwitch(listedDesign({ id: 1, title: 'Failing' }), failing, { onNotice });

    fireEvent.click(shareSwitch('Failing'));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(expect.objectContaining({
      messageKey: 'design_visibility_update_error', tone: 'danger'
    })));
    unmount();

    renderSwitch(listedDesign({ id: 1, title: 'Failing' }), failing);
    fireEvent.click(shareSwitch('Failing'));
    expect(await screen.findByRole('alert')).toHaveTextContent('design_visibility_update_error');
  });

  describe('with its visible label (#1638)', () => {
    const label = () => screen.getByText('designs_share_switch_label', { selector: 'label' });

    it('shows the label for the switch, whose accessible name starts with it', () => {
      renderSwitch(listedDesign({ id: 1, title: 'Plain' }), {}, { showLabel: true });

      expect(label()).toBeVisible();
      expect(label()).toHaveAttribute('for', shareSwitch('Plain').id);
      expect(shareSwitch('Plain')).toHaveAccessibleName('designs_share_switch_label: Plain');
    });

    it('shares the design when the label is clicked', async () => {
      const { fake } = renderSwitch(listedDesign({ id: 1, title: 'Plain' }), {}, { showLabel: true });

      fireEvent.click(label());
      await waitFor(() => expect(shareSwitch('Plain')).toBeChecked());
      expect(fake.callsTo('PATCH', '/designs/1/toggle_public')).toHaveLength(1);
    });

    it('keeps the reason of a disabled switch as its title and description', () => {
      const { fake } = renderSwitch(listedDesign({ id: 1, title: 'Archived', archived: true }), {}, { showLabel: true });

      expect(shareSwitch('Archived')).toBeDisabled();
      expect(shareSwitch('Archived')).toHaveAccessibleDescription('designs_sharing_disabled_archived');
      expect(label().closest('[title]')).toHaveAttribute('title', 'designs_sharing_disabled_archived');
      fireEvent.click(label());
      expect(fake.callsTo('PATCH', '/designs/1/toggle_public')).toHaveLength(0);
    });
  });
});
