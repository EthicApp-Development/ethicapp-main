import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMatchMedia } from '../../../../dashboard/page/__tests__/fakeMatchMedia.js';
import { designEntry, renderEditor, sampleDesign, SPANISH } from '../../__tests__/editorTestSupport.jsx';
import {
  catalogService,
  fakeCaseInputsApi,
  fakeExternalServicesApi,
  instanceConfiguration,
  quietPhaseServices
} from './phaseTestSupport.js';

function inspector(name = 'Settings') {
  return screen.getByRole('complementary', { name });
}

function phaseOf(store, key) {
  return store.getState().document.phases.find((phase) => phase.key === key);
}

// The sample design with phase 2's AI service settings replaced.
function designWithServices({ enabled = ['polyadic'], configurations = { polyadic: {} }, contextItemKeys } = {}) {
  const sample = sampleDesign();
  const p2 = sample.document.phases[1];
  p2.externalServices = { enabledServiceIds: enabled, configurations };
  if (contextItemKeys) {
    p2.externalServices.contextItemKeys = contextItemKeys;
  }
  return sample;
}

const POLYADIC_FIELDS = [
  {
    key: 'mode',
    label: 'Mode',
    type: 'enum',
    default: 'coverage',
    validation: { entries: [{ value: 'coverage', label: 'Content coverage' }, { value: 'devil', label: 'Devil\'s advocate' }] }
  },
  { key: 'max_interventions', label: 'Max interventions', type: 'integer', default: 3, validation: { minimum: 1, maximum: 5 } },
  { key: 'topic_hint', label: 'Topic hint', type: 'text', appliesWhen: [{ field: 'mode', in: ['coverage'] }] },
  { key: 'temperature', label: 'Temperature', type: 'number', default: 0.5, group: 'Advanced', validation: { minimum: 0, maximum: 1 } }
];

// The editor over `sample` (sampleDesign()'s shape), with its keys.
async function renderSample(sample, options = {}) {
  const view = await renderEditor({ entry: designEntry(sample.document), ...options });
  return { ...view, keys: sample.keys };
}

function servicesFixture(overrides = {}) {
  return quietPhaseServices({
    externalServices: fakeExternalServicesApi({
      services: [
        catalogService('polyadic', { label: 'Discussion agent', labelEs: 'Agente de discusión', usesLlm: true, description: 'Joins the group chat.' }),
        catalogService('tutor', { label: 'Argument tutor' })
      ],
      caseServices: [catalogService('topics', { label: 'Topic listing' })],
      configurations: { polyadic: instanceConfiguration(POLYADIC_FIELDS) },
      ...overrides
    })
  });
}

describe('PhaseInspector', () => {
  beforeEach(() => {
    installMatchMedia(1920);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('participation', () => {
    it('turns an individual phase into a team phase as updatePhaseMode does, and back', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();

      await user.click(within(inspector()).getByRole('radio', { name: 'Team' }));
      expect(phaseOf(store, keys.p1)).toMatchObject({
        mode: 'team', grouping_algorithm: null, stdntAmount: 3, chat: true, anonymous: true
      });
      expect(within(inspector()).getByText(/You must select a grouping mode/)).toBeInTheDocument();

      await user.selectOptions(within(inspector()).getByRole('combobox', { name: 'Grouping mode' }), 'Random grouping');
      expect(phaseOf(store, keys.p1).grouping_algorithm).toBe('random');

      await user.click(within(inspector()).getByRole('radio', { name: 'Individual' }));
      expect(phaseOf(store, keys.p1)).toMatchObject({ mode: 'individual', grouping_algorithm: null, stdntAmount: 3 });
      expect(within(inspector()).queryByRole('combobox', { name: 'Grouping mode' })).not.toBeInTheDocument();
    });

    it('marks keeping the groups in the first phase, and hides the group size', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      await user.click(within(inspector()).getByRole('radio', { name: 'Team' }));

      await user.selectOptions(within(inspector()).getByRole('combobox', { name: 'Grouping mode' }), 'Preserve previous groups');
      expect(phaseOf(store, keys.p1).grouping_algorithm).toBe('preserve');
      expect(within(inspector()).getByText('Cannot preserve groups in the first phase')).toBeInTheDocument();
      expect(within(inspector()).queryByRole('textbox', { name: 'Group size' })).not.toBeInTheDocument();
    });

    it('marks keeping the groups with no earlier team phase that forms them', async () => {
      const sample = sampleDesign();
      sample.document.phases[1].mode = 'individual';
      sample.document.phases[1].grouping_algorithm = null;
      const { store, keys } = await renderSample(sample);
      act(() => store.selectPhase(keys.p3));

      expect(within(inspector()).getByText('No previous phase has formed groups')).toBeInTheDocument();
    });

    it('stores a group size from 2 to 10, and holds saving while the field holds another', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      act(() => store.selectPhase(keys.p2));
      const field = within(inspector()).getByRole('textbox', { name: 'Group size' });

      await user.clear(field);
      await user.type(field, '12');
      expect(field).toHaveValue('12');
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(phaseOf(store, keys.p2).stdntAmount).toBe(3);
      expect(store.getState().typingProblems[`${keys.p2}:groupSize`]).toEqual({ messageKey: 'save_design_invalid_group_size' });

      await user.clear(field);
      await user.type(field, '4');
      expect(phaseOf(store, keys.p2).stdntAmount).toBe(4);
      expect(store.getState().typingProblems).toEqual({});

      await user.click(within(inspector()).getByRole('button', { name: 'Increase: Group size' }));
      expect(phaseOf(store, keys.p2).stdntAmount).toBe(5);
    });

    it('turns the chat and anonymity on and off', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      act(() => store.selectPhase(keys.p2));

      await user.click(within(inspector()).getByRole('switch', { name: 'Group chat' }));
      await user.click(within(inspector()).getByRole('switch', { name: 'Anonymity' }));
      expect(phaseOf(store, keys.p2)).toMatchObject({ chat: false, anonymous: false });
    });
  });

  describe('duration', () => {
    it('turns the duration off by deleting it, and on with 10 minutes', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      phaseOf(store, keys.p1);

      await user.click(within(inspector()).getByRole('switch', { name: 'Set duration' }));
      expect(Object.hasOwn(phaseOf(store, keys.p1), 'durationMinutes')).toBe(false);

      act(() => store.setField(['phases', keys.p1, 'durationMinutes'], undefined));
      await user.click(within(inspector()).getByRole('switch', { name: 'Set duration' }));
      expect(phaseOf(store, keys.p1).durationMinutes).toBe(10);
    });

    it('holds saving while the minutes are not from 1 to 180, until the field goes away', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      const field = within(inspector()).getByRole('textbox', { name: 'Duration' });

      await user.clear(field);
      await user.type(field, '200');
      expect(within(inspector()).getByRole('alert')).toHaveTextContent('The duration must be a whole number of minutes from 1 to 180.');
      // "2" and "20" were valid as they were typed; "200" is not, and stays in the field only.
      expect(field).toHaveValue('200');
      expect(phaseOf(store, keys.p1).durationMinutes).toBe(20);
      expect(store.getState().typingProblems[`${keys.p1}:duration`]).toEqual({ messageKey: 'save_design_invalid_phase_duration' });

      act(() => store.selectItem(keys.q1));
      await user.click(screen.getByRole('tab', { name: 'Question I1' }));
      expect(store.getState().typingProblems).toEqual({});
    });

    it('steps the minutes within their limits', async () => {
      const user = userEvent.setup();
      const sample = sampleDesign();
      sample.document.phases[0].durationMinutes = 180;
      const { store, keys } = await renderSample(sample);

      expect(within(inspector()).getByRole('button', { name: 'Increase: Duration' })).toBeDisabled();
      await user.click(within(inspector()).getByRole('button', { name: 'Decrease: Duration' }));
      expect(phaseOf(store, keys.p1).durationMinutes).toBe(179);
    });
  });

  describe('previous phases', () => {
    it('offers the earlier phases with their mode, kept in the design\'s order', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      act(() => store.selectPhase(keys.p3));

      const group = within(inspector()).getByRole('group', { name: 'Responses of previous phases' });
      expect(within(group).getByRole('checkbox', { name: 'Phase 1 · Individual' })).toBeChecked();
      await user.click(within(group).getByRole('checkbox', { name: 'Phase 1 · Individual' }));
      expect(phaseOf(store, keys.p3).prevPhasesResponse).toEqual([keys.p2]);
      await user.click(within(group).getByRole('checkbox', { name: 'Phase 1 · Individual' }));
      expect(phaseOf(store, keys.p3).prevPhasesResponse).toEqual([keys.p1, keys.p2]);
    });

    it('shows nothing for the first phase', async () => {
      await renderEditor();
      expect(within(inspector()).queryByRole('group', { name: 'Responses of previous phases' })).not.toBeInTheDocument();
    });
  });

  describe('AI services', () => {
    it('lists the catalog\'s services by label, and turns one on and off keeping its settings', async () => {
      const user = userEvent.setup();
      const sample = designWithServices({ configurations: { polyadic: { mode: 'devil' } } });
      const phaseServices = servicesFixture();
      const { store, keys } = await renderSample(sample, { phaseServices });
      act(() => store.selectPhase(keys.p2));

      const tutor = await within(inspector()).findByRole('switch', { name: 'Argument tutor' });
      expect(within(inspector()).getByText('2 available')).toBeInTheDocument();
      expect(within(inspector()).getByRole('switch', { name: 'Discussion agent' })).toBeChecked();
      expect(within(inspector()).getByText(/Uses an AI language model/)).toBeInTheDocument();
      expect(phaseServices.externalServices.catalog).toHaveBeenCalledWith({ scopes: ['response', 'chat'], locale: 'en_US' });

      await user.click(tutor);
      expect(phaseOf(store, keys.p2).externalServices.enabledServiceIds).toEqual(['polyadic', 'tutor']);
      await user.click(within(inspector()).getByRole('switch', { name: 'Discussion agent' }));
      expect(phaseOf(store, keys.p2).externalServices).toEqual({
        enabledServiceIds: ['tutor'],
        configurations: { polyadic: { mode: 'devil' } }
      });
    });

    it('keeps an unlisted service until the teacher removes it with its settings', async () => {
      const user = userEvent.setup();
      const sample = designWithServices({
        enabled: ['polyadic', 'dev-adapter', 'paused'],
        configurations: { polyadic: {}, 'dev-adapter': { level: 2 }, paused: { x: 1 } }
      });
      const phaseServices = servicesFixture({ registeredIds: ['polyadic', 'tutor', 'paused'] });
      const { store, keys } = await renderSample(sample, { phaseServices });
      act(() => store.selectPhase(keys.p2));

      const unlisted = await within(inspector()).findByTestId('unlisted-external-service');
      expect(unlisted).toHaveTextContent('dev-adapter (not available on this installation)');
      // A registered service that is not usable now is neither shown nor dropped.
      expect(within(inspector()).queryByText('paused')).not.toBeInTheDocument();

      await user.click(within(unlisted).getByRole('switch'));
      expect(phaseOf(store, keys.p2).externalServices).toEqual({
        enabledServiceIds: ['polyadic', 'paused'],
        configurations: { polyadic: {}, paused: { x: 1 } }
      });
    });

    it('shows the section for an unlisted service even when the catalog offers none', async () => {
      const sample = designWithServices({ enabled: ['gone'], configurations: {} });
      const phaseServices = quietPhaseServices({
        externalServices: fakeExternalServicesApi({ services: [], registeredIds: [] })
      });
      const { store, keys } = await renderSample(sample, { phaseServices });
      act(() => store.selectPhase(keys.p2));

      expect(await within(inspector()).findByTestId('unlisted-external-service')).toHaveTextContent('gone');
      expect(within(inspector()).queryByRole('group', { name: 'Questions the AI services receive' })).not.toBeInTheDocument();
    });

    it('shows no section for a phase without services when the catalog offers none', async () => {
      const { store, keys } = await renderEditor();
      act(() => store.selectPhase(keys.p1));
      await waitFor(() => expect(within(inspector()).queryByText('Loading the AI services...')).not.toBeInTheDocument());
      expect(within(inspector()).queryByRole('heading', { name: /AI services/ })).not.toBeInTheDocument();
    });

    it('names the services in the page\'s language', async () => {
      const sample = designWithServices();
      const phaseServices = servicesFixture();
      const { store, keys } = await renderSample(sample, { phaseServices, i18n: SPANISH });
      act(() => store.selectPhase(keys.p2));

      expect(await within(inspector('Ajustes')).findByRole('switch', { name: 'Agente de discusión' })).toBeChecked();
      expect(phaseServices.externalServices.catalog).toHaveBeenCalledWith({ scopes: ['response', 'chat'], locale: 'es_CL' });
    });
  });

  describe('a service\'s settings', () => {
    async function renderSettings(configuration = {}, overrides) {
      const sample = designWithServices({ configurations: { polyadic: configuration } });
      const phaseServices = servicesFixture(overrides);
      const view = await renderSample(sample, { phaseServices });
      act(() => view.store.selectPhase(view.keys.p2));
      await within(inspector()).findByRole('spinbutton', { name: 'Max interventions' });
      return { ...view, phaseServices };
    }

    it('builds the form from the descriptor, showing a field only while it applies', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderSettings();

      expect(within(inspector()).getByRole('textbox', { name: 'Topic hint' })).toBeInTheDocument();
      await user.selectOptions(within(inspector()).getByRole('combobox', { name: 'Mode' }), 'Devil\'s advocate');
      expect(phaseOf(store, keys.p2).externalServices.configurations.polyadic).toEqual({ mode: 'devil' });
      expect(within(inspector()).queryByRole('textbox', { name: 'Topic hint' })).not.toBeInTheDocument();
    });

    it('marks a value past its limit and holds saving, then stores a valid one', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderSettings();
      const field = within(inspector()).getByRole('spinbutton', { name: 'Max interventions' });

      await user.type(field, '9');
      expect(phaseOf(store, keys.p2).externalServices.configurations.polyadic).toEqual({ max_interventions: 9 });
      expect(within(inspector()).getByText('The maximum is 5.')).toBeInTheDocument();
      expect(store.getState().typingProblems[`${keys.p2}:service:polyadic`])
        .toEqual({ messageKey: 'save_design_invalid_service_settings' });

      await user.clear(field);
      await user.type(field, '4');
      expect(phaseOf(store, keys.p2).externalServices.configurations.polyadic).toEqual({ max_interventions: 4 });
      expect(within(inspector()).queryByText('The maximum is 5.')).not.toBeInTheDocument();
      expect(store.getState().typingProblems).toEqual({});
    });

    it('does not report a problem the stored design already had', async () => {
      const { store } = await renderSettings({ max_interventions: 9 });

      expect(within(inspector()).queryByText('The maximum is 5.')).not.toBeInTheDocument();
      expect(within(inspector()).getByText(/The service no longer accepts this value/)).toBeInTheDocument();
      expect(store.getState().typingProblems).toEqual({});
    });

    it('goes back to the default, and a service without values loses its entry', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderSettings({ mode: 'devil' });

      await user.click(within(inspector()).getByRole('button', { name: 'Use default' }));
      expect(phaseOf(store, keys.p2).externalServices.configurations).toEqual({});
    });

    it('keeps the advanced options collapsed until asked', async () => {
      const user = userEvent.setup();
      await renderSettings();

      expect(within(inspector()).queryByRole('spinbutton', { name: 'Temperature' })).not.toBeInTheDocument();
      await user.click(within(inspector()).getByRole('button', { name: 'Advanced options' }));
      expect(within(inspector()).getByRole('spinbutton', { name: 'Temperature' })).toBeInTheDocument();
    });

    it('opens the advanced options when one of their values has a notice', async () => {
      await renderSettings({ temperature: 3 });
      expect(within(inspector()).getByRole('spinbutton', { name: 'Temperature' })).toHaveValue(3);
    });

    it('lists stored values the descriptor no longer knows, to remove', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderSettings({ mode: 'devil', old_flag: true });

      expect(within(inspector()).getByText('Settings the service no longer uses.')).toBeInTheDocument();
      await user.click(within(inspector()).getByRole('button', { name: 'Remove' }));
      expect(phaseOf(store, keys.p2).externalServices.configurations.polyadic).toEqual({ mode: 'devil' });
    });

    it('shows the stored values read-only when the service does not answer', async () => {
      const sample = designWithServices({ configurations: { polyadic: { mode: 'devil' } } });
      const phaseServices = servicesFixture({ configurations: { polyadic: { serviceId: 'polyadic', available: false } } });
      const { store, keys } = await renderSample(sample, { phaseServices });
      act(() => store.selectPhase(keys.p2));

      const notice = await within(inspector()).findByText(/This service is not responding right now/);
      expect(notice).toHaveTextContent('mode: "devil"');
    });

    it('says when the service has no settings', async () => {
      const sample = designWithServices();
      const phaseServices = servicesFixture({ configurations: {} });
      const { store, keys } = await renderSample(sample, { phaseServices });
      act(() => store.selectPhase(keys.p2));

      expect(await within(inspector()).findByText('This service has no settings to adjust.')).toBeInTheDocument();
    });
  });

  describe('case inputs', () => {
    it('asks the server what the services need from the case, and shows it under the service', async () => {
      const sample = designWithServices();
      const designs = fakeCaseInputsApi({
        inputs: [
          { key: 'topics', phaseIndex: 1, serviceId: 'polyadic', status: 'absent', analysisServiceIds: ['topics'], documentSchema: 'x' },
          { key: 'other', phaseIndex: 0, serviceId: 'polyadic', status: 'ready', documentSchema: 'y' }
        ]
      });
      const phaseServices = { ...servicesFixture(), designs };
      const { store, keys } = await renderSample(sample, { phaseServices });
      act(() => store.selectPhase(keys.p2));

      const notice = await within(inspector()).findByTestId('service-case-input', {}, { timeout: 2000 });
      expect(notice).toHaveTextContent('Needs the case analysis Topic listing. The case does not have it');
      expect(designs.checkCaseInputs).toHaveBeenCalledWith({
        design: store.getState().document,
        caseId: 7,
        designId: 41
      });
    });

    it('asks nothing while no phase enables a service', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const sample = designWithServices({ enabled: [], configurations: {} });
      const phaseServices = servicesFixture();
      const { store, keys } = await renderSample(sample, { phaseServices });
      act(() => store.selectPhase(keys.p2));
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(phaseServices.designs.checkCaseInputs).not.toHaveBeenCalled();
    });
  });

  describe('the questions the agents receive', () => {
    it('lets the teacher choose them, keeping at least one', async () => {
      const user = userEvent.setup();
      const sample = designWithServices();
      const q5 = { ...sample.document.phases[0].items[0], key: 'q5key' };
      sample.document.phases[1].items.push(q5);
      const phaseServices = servicesFixture();
      const { store, keys } = await renderSample(sample, { phaseServices });
      act(() => store.selectPhase(keys.p2));

      const group = await within(inspector()).findByRole('group', { name: 'Questions the AI services receive' });
      const boxes = within(group).getAllByRole('checkbox');
      expect(boxes.map((box) => box.checked)).toEqual([true, true]);

      await user.click(boxes[1]);
      expect(phaseOf(store, keys.p2).externalServices.contextItemKeys).toEqual([keys.q3]);
      expect(within(group).getAllByRole('checkbox')[0]).toBeDisabled();

      await user.click(within(group).getAllByRole('checkbox')[1]);
      expect(Object.hasOwn(phaseOf(store, keys.p2).externalServices, 'contextItemKeys')).toBe(false);
    });
  });

  it('disables every setting of a read-only editor', async () => {
    const { store, keys } = await renderEditor();
    act(() => {
      store.selectPhase(keys.p2);
      store.setReadOnly(true);
    });
    for (const control of within(inspector()).getAllByRole('radio')) {
      expect(control).toBeDisabled();
    }
    expect(within(inspector()).getByRole('switch', { name: 'Group chat' })).toBeDisabled();
    fireEvent.click(within(inspector()).getByRole('switch', { name: 'Group chat' }));
    expect(phaseOf(store, keys.p2).chat).toBe(true);
  });
});
