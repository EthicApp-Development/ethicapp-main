// The dashboard's Diseño tab (#1530): the activity's design, phase by phase,
// read-only.
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import { LOAD_STATUS } from '../../state/activityStore.js';
import { createServer, item, setupStore } from '../../state/__tests__/activityFixtures.js';
import ActivityDesignTab from '../ActivityDesignTab.jsx';
import DesignTab from '../DesignTab.jsx';

const SPANISH = Object.freeze({ locale: 'es_CL', t: createCatalogTranslator(TEACHER_CATALOGS, 'es_CL', 'en_US') });

function sd(key, text, extra = {}) {
  return {
    key,
    type: 'semantic-differential',
    definitionSchema: 'semantic-differential/v1',
    definition: { q_text: text, l_pole: 'Nada', r_pole: 'Mucho', points: 7, just_required: false, ...extra }
  };
}

const DESIGN = Object.freeze({
  schemaVersion: 'ethicapp-design/v2',
  phases: [
    {
      key: 'p1',
      mode: 'individual',
      durationMinutes: 10,
      instructions: 'Lee el **caso** completo.',
      instructionsContentType: 'text/markdown',
      items: [sd('k80', 'Snapshot Q80')]
    },
    {
      key: 'p2',
      mode: 'team',
      anonymous: true,
      chat: true,
      grouping_algorithm: 'random',
      stdntAmount: 3,
      prevPhasesResponse: ['p1'],
      items: [sd('k90', 'Snapshot Q90')]
    },
    {
      key: 'p3',
      mode: 'team',
      chat: true,
      items: [sd('s1', '¿Quién decide?', {
        just_required: true,
        justification_minimum_length_required: true,
        min_just_length: 20
      })]
    }
  ]
});

// Phase 1 finished, with its item corrected once; phase 2 in progress,
// mixing a semantic differential and a rankable list; phase 3 not started.
const DESCRIPTOR = Object.freeze({
  status: 'in_progress',
  designId: 7,
  design: DESIGN,
  currentPhase: { id: 41, number: 2 },
  phases: [
    { id: 40, number: 1, mode: 'individual', items: [{ ...item(80, 0), revision: 2 }], chatRooms: [] },
    { id: 41, number: 2, mode: 'team', items: [item(91, 1, 'rankable-list'), item(90, 0)], chatRooms: [] }
  ]
});

function renderDesign(props) {
  return render(
    <I18nContext.Provider value={SPANISH}>
      <DesignTab {...props} />
    </I18nContext.Provider>
  );
}

const phaseCards = () => screen.getAllByRole('article');

describe('DesignTab', () => {
  it('lists each phase with its mode and where it stands', () => {
    renderDesign({ design: DESIGN, descriptor: DESCRIPTOR });

    const phases = phaseCards();
    expect(phases).toHaveLength(3);
    expect(within(phases[0]).getByRole('heading', { level: 4 })).toHaveTextContent('Fase 1 · Individual');
    expect(phases[0]).toHaveTextContent('finalizada');
    expect(within(phases[1]).getByRole('heading', { level: 4 })).toHaveTextContent('Fase 2 · Grupal');
    expect(phases[1]).toHaveTextContent('en curso');
    expect(phases[1]).toHaveClass('is-current');
    expect(phases[2]).toHaveTextContent('sin iniciar');
  });

  it('shows a phase\'s parameters and instructions', () => {
    renderDesign({ design: DESIGN, descriptor: DESCRIPTOR });
    const [first, second] = phaseCards();

    expect(within(first).getByText('Duración').closest('div')).toHaveTextContent('10 min');
    expect(within(first).getByText('caso', { selector: 'strong' })).toBeInTheDocument();
    expect(within(second).getByText('Anonimato').closest('div')).toHaveTextContent('Activado');
    expect(within(second).getByText('Tamaño de grupos').closest('div')).toHaveTextContent('3');
    expect(within(second).getByText('Mostrar respuestas de fases anteriores').closest('div')).toHaveTextContent('1');
    expect(within(first).queryByText('Anonimato')).toBeNull();
  });

  it('says a phase has no instructions, showing none of the text it keeps (#1491)', () => {
    const design = structuredClone(DESIGN);
    design.phases[0].hasInstructions = false;
    renderDesign({ design, descriptor: { ...DESCRIPTOR, design } });
    const [first] = phaseCards();

    expect(within(first).getByText('Esta fase no tiene instrucciones.')).toBeInTheDocument();
    expect(within(first).queryByText('caso', { selector: 'strong' })).toBeNull();
  });

  it('keeps "Edit" on a phase without instructions, so the teacher can turn them on (#1491)', () => {
    const design = structuredClone(DESIGN);
    design.phases[2].hasInstructions = false;
    const onEditInstructions = vi.fn();
    const actions = { onEditInstructions, onEditQuestions: vi.fn(), onEditItem: vi.fn() };
    renderDesign({ design, descriptor: { ...DESCRIPTOR, design }, actions });
    const third = phaseCards()[2];

    expect(within(third).getByText('Esta fase no tiene instrucciones.')).toBeInTheDocument();
    within(third).getByRole('button', { name: 'Editar las instrucciones de la fase 3' }).click();
    expect(onEditInstructions).toHaveBeenCalledWith(expect.objectContaining({ number: 3, hasInstructions: false }));
  });

  it('shows a started phase\'s items as the activity runs them, corrected items marked', () => {
    renderDesign({ design: DESIGN, descriptor: DESCRIPTOR });
    const [first, second, third] = phaseCards();

    // Phase 1's instance, edited once, instead of the snapshot's text.
    const corrected = within(first).getByRole('listitem');
    expect(corrected).toHaveTextContent('I1');
    expect(corrected).toHaveTextContent('Q80');
    expect(within(first).queryByText('Snapshot Q80')).toBeNull();
    expect(within(corrected).getByText(/Editada/)).toHaveAttribute('title', 'Pregunta editada (revisión 2)');

    // Phase 2: the semantic differential, the rankable list counted apart.
    const items = within(second).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('Q90');
    expect(within(items[0]).queryByText(/Editada/)).toBeNull();
    expect(second).toHaveTextContent('Esta fase tiene preguntas de un tipo que todavía no está disponible (1)');

    // Phase 3, not started: the snapshot's item, its scale and justification.
    const pending = within(third).getByRole('listitem');
    expect(pending).toHaveTextContent('¿Quién decide?');
    expect(pending).toHaveTextContent('Nada – Mucho · 1-7 · pide justificación (Mínimo de palabras: 20)');
  });

  it('shows the snapshot without statuses for a design outside an activity', () => {
    renderDesign({ design: DESIGN });
    const [first] = phaseCards();

    expect(within(first).getByRole('listitem')).toHaveTextContent('Snapshot Q80');
    expect(screen.queryByText('finalizada')).toBeNull();
    expect(screen.queryByText('sin iniciar')).toBeNull();
  });

  it('adds what the design viewer gives at the end of each phase and under each item', () => {
    const renderPhaseFooter = vi.fn((phase) => <p>{`Pie de la fase ${phase.number}`}</p>);
    const renderItemFooter = vi.fn((phase, item) => <span>{`Tipología de ${item.key} en la fase ${phase.number}`}</span>);
    renderDesign({ design: DESIGN, renderPhaseFooter, renderItemFooter });
    const [first, second, third] = phaseCards();

    expect(first.querySelector('.card-body').lastElementChild).toHaveTextContent('Pie de la fase 1');
    expect(second).toHaveTextContent('Pie de la fase 2');
    expect(third).toHaveTextContent('Pie de la fase 3');
    expect(within(first).getByRole('listitem')).toHaveTextContent('Tipología de k80 en la fase 1');
    expect(within(third).getByRole('listitem')).toHaveTextContent('Tipología de s1 en la fase 3');
    expect(renderPhaseFooter).toHaveBeenCalledWith(expect.objectContaining({ number: 2, key: 'p2', designPhase: DESIGN.phases[1] }));
    expect(renderItemFooter).toHaveBeenCalledWith(
      expect.objectContaining({ number: 1 }),
      expect.objectContaining({ key: 'k80', number: 1 })
    );
  });

  it('adds nothing to the phases and items without the viewer\'s footers', () => {
    renderDesign({ design: DESIGN });
    const [first] = phaseCards();

    expect(first.querySelector('.card-body').lastElementChild).toHaveClass('dashboard-design-item-list');
    expect(within(first).getByRole('listitem').lastElementChild).toHaveClass('dashboard-design-item-details');
  });

  it('says it is loading before the design arrives', () => {
    renderDesign({ design: null });

    expect(screen.getByRole('status')).toHaveTextContent('Cargando');
  });
});

describe('ActivityDesignTab', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('follows the activity\'s store: a phase start moves the phase in progress', async () => {
    const server = createServer();
    server.descriptor = { ...server.descriptor, design: DESIGN };
    const { store, socket } = setupStore({ server });
    // The design's case, which the rail reads too: none here.
    const fetch = vi.fn(async () => new Response(JSON.stringify({ status: 'ok', result: null }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    }));
    vi.stubGlobal('fetch', fetch);
    store.start();
    render(
      <I18nContext.Provider value={SPANISH}>
        <ActivityDesignTab store={store} />
      </I18nContext.Provider>
    );
    await waitFor(() => expect(store.getState().status).toBe(LOAD_STATUS.READY));
    expect(phaseCards()[1]).toHaveTextContent('en curso');
    expect(phaseCards()[2]).toHaveTextContent('sin iniciar');

    server.startPhase3();
    act(() => socket.serverEmit('onPhaseTransition', { sessionId: 10, phaseId: 42, phaseNumber: 3, reason: 'teacher' }));

    await waitFor(() => expect(phaseCards()[2]).toHaveTextContent('en curso'));
    expect(phaseCards()[1]).toHaveTextContent('finalizada');
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/designs/7/case'), expect.anything());
  });
});
