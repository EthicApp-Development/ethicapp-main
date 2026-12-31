// The claim typology in the design viewer (#1554, epic #1505): the panel's
// generation state and "Generate again", and each tutor question's typology
// under its item, as the AngularJS claim-typology-panel and
// claim-typology-questions show them (#849, #865, #870).
import { fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fakeApis, refusal, renderViewer } from '../../__tests__/viewerTestSupport.jsx';
import { ITEM_KEYS, ownDesign, sharedDesign } from '../../__tests__/viewerFixtures.js';
import { useClaimTypology } from '../useClaimTypology.js';

const SERVICE_ID = 'case-analyst-claim-typology';

function readyAnalysis(fields = {}) {
  return {
    status: 'ready',
    stale: false,
    generatedAt: '2026-12-20T10:30:00',
    errorCode: null,
    errorMessage: null,
    document: {
      schema: 'claim-typology/v1',
      typologies: [{
        questionId: ITEM_KEYS.first,
        questionTextHash: 'hash-1',
        focalAction: 'Decirle la verdad al cliente',
        types: [
          {
            id: 'T1',
            label: 'Honestidad',
            description: 'Siempre se dice la verdad.',
            stance: 'in_favor',
            exampleStatement: 'Hay que decirla.',
            relatedEvidenceIds: ['F1']
          },
          { id: 'T2', label: 'Lealtad', description: 'Primero el equipo.', stance: 'against', relatedEvidenceIds: [] }
        ]
      }]
    },
    ...fields
  };
}

// GET /designs/:id/analyses/case-analyst-claim-typology.
function selection(fields = {}) {
  return {
    analysis: readyAnalysis(),
    units: [{ id: ITEM_KEYS.first, phaseNumber: 1, questionNumber: 1, text: '¿Dirías la verdad?', textHash: 'hash-1' }],
    unitsReason: null,
    producerUsable: true,
    tutorModes: { [ITEM_KEYS.first]: { mode: 'basic', reason: 'no-typology' } },
    tutorPhases: [{ phaseNumber: 2, reason: 'basic-selected' }],
    ...fields
  };
}

const INVENTORY = { status: 'ready', document: { facts: [{ id: 'F1', statement: 'El informe tenía errores.' }] } };

const panel = () => screen.findByTestId('claim-typology-panel');
const items = () => screen.getAllByRole('article').map((phase) => within(phase).getAllByRole('listitem')[0]);

describe('the claim typology panel', () => {
  it('shows the typology\'s state, and each tutor question\'s typology under its item', async () => {
    const apis = fakeApis({ analysis: selection(), inventory: INVENTORY });
    renderViewer({ apis });

    const found = await panel();
    expect(within(found).getByRole('heading', { name: 'Tipología de respuestas' })).toBeInTheDocument();
    expect(found).toHaveTextContent('Listo');
    expect(found).toHaveTextContent('Generado el 2026-12-20 10:30');
    expect(found).toHaveTextContent('Cada pregunta del tutor muestra su tipología en su fase');

    const [first, second] = items();
    const typology = await within(first).findByRole('region', { name: 'Tipología de respuestas' });
    expect(typology).toHaveTextContent('Acción en juego: Decirle la verdad al cliente');
    expect(within(typology).getByText('A favor')).toHaveClass('badge', 'text-bg-success');
    expect(within(typology).getByText('En contra')).toHaveClass('text-bg-danger');
    expect(typology).toHaveTextContent('Ejemplo: Hay que decirla.');
    await waitFor(() => expect(typology).toHaveTextContent('F1: El informe tenía errores.'));
    expect(within(typology).getByTestId('tutor-mode-note')).toHaveAttribute('data-tutor-mode', 'basic');
    expect(within(second).queryByRole('region', { name: 'Tipología de respuestas' })).toBeNull();

    expect(screen.getByTestId('tutor-mode-phase-note')).toHaveAttribute('data-phase-number', '2');
    expect(apis.analysesApi.get).toHaveBeenCalledWith(7, SERVICE_ID);
    expect(apis.caseAnalysesApi.get).toHaveBeenCalledWith(3, 'case-analyst-evidence-inventory');
  });

  it('asks before generating the typology again, then reads it again', async () => {
    const apis = fakeApis({ analysis: selection() });
    renderViewer({ apis });
    const found = await panel();

    fireEvent.click(within(found).getByRole('button', { name: 'Generar de nuevo' }));
    const confirmation = within(found).getByRole('group', { name: 'Generar de nuevo' });
    expect(confirmation).toHaveTextContent('¿Generar de nuevo la tipología de respuestas?');
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Generar de nuevo' }));

    await waitFor(() => expect(apis.analysesApi.generate).toHaveBeenCalledWith(7, SERVICE_ID));
    await waitFor(() => expect(apis.analysesApi.get).toHaveBeenCalledTimes(2));
    expect(within(found).queryByRole('group')).toBeNull();
  });

  it('can be cancelled before generating', async () => {
    const apis = fakeApis({ analysis: selection() });
    renderViewer({ apis });
    const found = await panel();

    fireEvent.click(within(found).getByRole('button', { name: 'Generar de nuevo' }));
    fireEvent.click(within(found).getByRole('button', { name: 'Cancelar' }));

    expect(within(found).queryByRole('group')).toBeNull();
    expect(apis.analysesApi.generate).not.toHaveBeenCalled();
  });

  it('says why the server refused a generation', async () => {
    const apis = fakeApis({ analysis: selection() });
    apis.analysesApi.generate.mockRejectedValue(refusal(409, 'DESIGN_ANALYSIS_PROCESSING'));
    renderViewer({ apis });
    const found = await panel();

    fireEvent.click(within(found).getByRole('button', { name: 'Generar de nuevo' }));
    fireEvent.click(within(found).getByRole('group').querySelector('.btn-primary'));

    expect(await within(found).findByRole('alert')).toHaveTextContent('El análisis ya se está generando');
  });

  it('opens its confirmation from a question\'s "Generate the typology again"', async () => {
    const apis = fakeApis({ analysis: selection() });
    renderViewer({ apis });
    const found = await panel();
    const scrollIntoView = vi.fn();
    found.scrollIntoView = scrollIntoView;

    fireEvent.click(await screen.findByTestId('tutor-mode-generate'));

    expect(within(found).getByRole('group', { name: 'Generar de nuevo' })).toBeInTheDocument();
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('shows the pending state in the panel and under the question', async () => {
    renderViewer({
      apis: fakeApis({ analysis: selection({ analysis: readyAnalysis({ status: 'processing', document: null }) }) })
    });
    const found = await panel();

    expect(found).toHaveTextContent('Se está generando la tipología de respuestas');
    expect(within(found).queryByRole('button', { name: /Generar/ })).toBeNull();
    expect(items()[0]).toHaveTextContent('Se está generando la tipología.');
  });

  it('says why it covers no question', async () => {
    renderViewer({
      apis: fakeApis({ analysis: selection({ analysis: null, units: [], unitsReason: 'consumers-unusable' }) })
    });
    const found = await panel();

    expect(within(found).getByTestId('claim-typology-units-reason'))
      .toHaveTextContent('Los servicios que usan la tipología de respuestas');
  });

  it('offers to read it again when it cannot', async () => {
    const apis = fakeApis({ analysis: selection() });
    apis.analysesApi.get.mockRejectedValueOnce(new Error('down'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderViewer({ apis });
    const found = await panel();

    fireEvent.click(within(found).getByRole('button', { name: 'Reintentar' }));

    await waitFor(() => expect(found).toHaveTextContent('Listo'));
    expect(within(found).queryByText('No se pudo cargar el análisis.')).toBeNull();
    error.mockRestore();
  });

  it('is not read for another teacher\'s design', async () => {
    const apis = fakeApis({ designs: [sharedDesign()], analysis: selection() });
    renderViewer({ designId: 9, apis });
    await screen.findByRole('heading', { level: 2 });

    expect(apis.analysesApi.get).not.toHaveBeenCalled();
    expect(screen.queryByTestId('claim-typology-panel')).toBeNull();
  });
});

describe('useClaimTypology', () => {
  const design = ownDesign();
  const logger = { error: vi.fn() };

  it('reads the typology again while a generation is in flight', async () => {
    const analysesApi = {
      get: vi.fn()
        .mockResolvedValueOnce(selection({ analysis: readyAnalysis({ status: 'processing' }) }))
        .mockResolvedValue(selection()),
      generate: vi.fn()
    };
    const caseAnalysesApi = { get: vi.fn(async () => INVENTORY) };
    const { result } = renderHook(() => useClaimTypology(design, {
      analysesApi,
      caseAnalysesApi,
      pollIntervalMs: 200,
      logger
    }));

    await waitFor(() => expect(result.current.state).toBe('pending'));
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(analysesApi.get).toHaveBeenCalledTimes(2);
    // The same document's facts are read once.
    expect(caseAnalysesApi.get).toHaveBeenCalledTimes(1);
  });

  it('gives each question by its item\'s key, and each basic-selected phase\'s note', async () => {
    const analysesApi = { get: vi.fn(async () => selection()), generate: vi.fn() };
    const caseAnalysesApi = { get: vi.fn(async () => null) };
    const { result } = renderHook(() => useClaimTypology(design, { analysesApi, caseAnalysesApi, logger }));

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.questionFor(ITEM_KEYS.first)).toMatchObject({ questionNumber: 1, outOfDate: false });
    expect(result.current.questionFor(ITEM_KEYS.second)).toBeNull();
    expect(result.current.phaseNote(2)).toEqual({ reason: 'basic-selected', reasonKey: 'tutor_mode_basic_selected_note' });
    expect(result.current.phaseNote(1)).toBeNull();
    expect(result.current.canGenerate).toBe(true);
  });
});
