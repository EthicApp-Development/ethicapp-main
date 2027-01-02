// The phase's "Edit questions" and "Edit instructions" dialogs (#1534): what
// each sends, the restart's confirmation, and every refusal
// correctionOutcomes.js maps, with its catalog text.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CORRECTION_ERROR_KEYS } from '../correctionOutcomes.js';
import PhaseInstructionsDialog from '../PhaseInstructionsDialog.jsx';
import PhaseItemsDialog from '../PhaseItemsDialog.jsx';
import {
  ENGLISH,
  SPANISH,
  correctionsServer,
  designView,
  refuse,
  renderIn,
  setupCorrections
} from './correctionsTestSupport.jsx';

const button = (name) => screen.getByRole('button', { name });

async function openItems({ phaseNumber = 3, setup } = {}) {
  const current = setup ?? await setupCorrections();
  const phase = designView(current.store).phases[phaseNumber - 1];
  const onClose = vi.fn();
  renderIn(SPANISH, (
    <PhaseItemsDialog
      store={current.store}
      api={current.api}
      phase={phase}
      designId={7}
      designPhases={current.store.getState().descriptor.design.phases}
      onClose={onClose}
    />
  ));
  return { ...current, phase, onClose, dialog: screen.getByRole('dialog') };
}

async function openInstructions({ phaseNumber = 2, setup, i18n = SPANISH } = {}) {
  const current = setup ?? await setupCorrections();
  const phase = designView(current.store).phases[phaseNumber - 1];
  const onClose = vi.fn();
  renderIn(i18n, (
    <PhaseInstructionsDialog
      store={current.store}
      api={current.api}
      phase={phase}
      designId={7}
      designPhases={current.store.getState().descriptor.design.phases}
      onClose={onClose}
    />
  ));
  return { ...current, phase, onClose, dialog: screen.getByRole('dialog') };
}

describe('the questions dialog', () => {
  it('adds, removes and reorders, and sends the list of a later phase', async () => {
    const setup = await setupCorrections();
    setup.answer('PUT /activities/10/phases/p3/items', { status: 'corrected', phaseId: null, phaseNumber: 3 });
    const { dialog, sent, onClose } = await openItems({ setup });

    expect(dialog).toHaveAccessibleName('Editar las preguntas de la fase 3');
    expect(button('Guardar cambios')).toBeDisabled();
    expect(within(dialog).getByText('Q95')).toBeInTheDocument();

    fireEvent.click(button('Agregar pregunta'));
    expect(within(dialog).getByText('Pregunta nueva')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Texto de pregunta'), { target: { value: '¿Es justo?' } });
    fireEvent.change(screen.getByLabelText('Polo izquierdo'), { target: { value: 'No' } });
    fireEvent.change(screen.getByLabelText('Polo derecho'), { target: { value: 'Sí' } });
    // A new question moved up does not reorder the questions kept.
    fireEvent.click(button('Subir la pregunta 2'));
    expect(within(dialog).getByRole('status')).toHaveTextContent(/^Preguntas agregadas: 1 · quitadas: 0\.$/);
    fireEvent.click(button('Guardar cambios'));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ phaseNumber: 3 })));
    expect(sent).toHaveLength(1);
    const { items, restart, reason } = sent[0].body;
    expect([restart, reason]).toEqual([false, null]);
    expect(items.map((entry) => entry.definition.q_text)).toEqual(['¿Es justo?', 'Q95']);
    expect(items[0]).toMatchObject({
      type: 'semantic-differential',
      definition: { l_pole: 'No', r_pole: 'Sí', points: 7 }
    });
  });

  it('keeps at least one question, and removes the others', async () => {
    const { dialog } = await openItems();

    expect(button('Quitar la pregunta 1')).toBeDisabled();
    fireEvent.click(button('Agregar pregunta'));
    fireEvent.click(button('Quitar la pregunta 1'));

    expect(within(dialog).queryByText('Q95')).toBeNull();
    expect(within(dialog).getByText('Preguntas agregadas: 1 · quitadas: 1.')).toBeInTheDocument();
  });

  it('asks before restarting the phase in progress, with a note, then sends restart: true', async () => {
    const setup = await setupCorrections();
    setup.answer('PUT /activities/10/phases/p2/items', { status: 'corrected', restarted: true, phaseId: 41, phaseNumber: 2 });
    const { dialog, sent, onClose } = await openItems({ setup, phaseNumber: 2 });

    // The rankable list keeps its place in the list; it cannot be edited here.
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(button('Bajar la pregunta 1'));
    fireEvent.click(button('Agregar una nota'));
    fireEvent.change(screen.getByLabelText('Nota (opcional)'), { target: { value: 'Orden' } });
    fireEvent.click(button('Guardar cambios'));

    expect(sent).toEqual([]);
    expect(dialog).toHaveTextContent('Este cambio reinicia la fase 2.');
    await waitFor(() => expect(button('Reiniciar la fase y guardar')).toBeEnabled());
    expect(dialog).toHaveTextContent('Respuestas que pasan a la ronda reemplazada: 2');
    fireEvent.click(button('Reiniciar la fase y guardar'));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ restarted: true })));
    expect(sent[0].body).toMatchObject({
      restart: true,
      reason: 'Orden',
      expectedStartedAt: '2026-12-29T10:00:00.000Z'
    });
    expect(sent[0].body.items.map((entry) => entry.key)).toEqual(['k91', 'k90']);
  });

  it('says why the server refused', async () => {
    const setup = await setupCorrections();
    setup.answer('PUT /activities/10/phases/p3/items', refuse(422, 'CONTEXT_ITEMS_REMOVED'));
    await openItems({ setup });

    fireEvent.click(button('Agregar pregunta'));
    fireEvent.click(button('Guardar cambios'));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'El cambio quita todas las preguntas que reciben los servicios de IA de la fase. Conserva al menos una.'
    );
  });
});

describe('the instructions dialog', () => {
  it('sends the instructions, keeping their content type, and closes with what was saved', async () => {
    const setup = await setupCorrections();
    setup.answer('PATCH /activities/10/phases/p2/instructions', { status: 'corrected', phaseId: 41, phaseNumber: 2 });
    const { dialog, sent, onClose } = await openInstructions({ setup });

    expect(dialog).toHaveAccessibleName('Editar las instrucciones de la fase 2');
    const text = screen.getByLabelText('Instrucciones');
    expect(text).toHaveValue('Discutan.');
    expect(button('Guardar cambios')).toBeDisabled();
    fireEvent.change(text, { target: { value: ' ' } });
    expect(button('Guardar cambios')).toBeDisabled();
    fireEvent.change(text, { target: { value: 'Discutan en grupo.' } });
    fireEvent.click(button('Guardar cambios'));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ savedKey: 'corrections_saved' })));
    expect(sent).toEqual([{
      call: 'PATCH /activities/10/phases/p2/instructions',
      body: { instructions: 'Discutan en grupo.', hasInstructions: true, applyToDesign: false }
    }]);
  });

  it('turns the instructions off, keeping their text (#1491)', async () => {
    const setup = await setupCorrections();
    setup.answer('PATCH /activities/10/phases/p2/instructions', { status: 'corrected', phaseId: 41, phaseNumber: 2 });
    const { sent, onClose } = await openInstructions({ setup });

    const checkbox = screen.getByRole('checkbox', { name: 'Esta fase tiene instrucciones' });
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    expect(screen.queryByLabelText('Instrucciones')).not.toBeInTheDocument();
    expect(screen.getByText(/Los participantes no verán instrucciones en esta fase/)).toBeInTheDocument();
    fireEvent.click(button('Guardar cambios'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent).toEqual([{
      call: 'PATCH /activities/10/phases/p2/instructions',
      body: { instructions: 'Discutan.', hasInstructions: false, applyToDesign: false }
    }]);
  });

  it('turns the instructions of a phase without them on, only with text (#1491)', async () => {
    const server = correctionsServer();
    Object.assign(server.descriptor.design.phases[1], { instructions: '', hasInstructions: false });
    const setup = await setupCorrections({ server });
    setup.answer('PATCH /activities/10/phases/p2/instructions', { status: 'corrected', phaseId: 41, phaseNumber: 2 });
    const { sent, onClose } = await openInstructions({ setup });

    const checkbox = screen.getByRole('checkbox', { name: 'Esta fase tiene instrucciones' });
    expect(checkbox).not.toBeChecked();
    expect(screen.queryByLabelText('Instrucciones')).not.toBeInTheDocument();
    expect(button('Guardar cambios')).toBeDisabled();

    fireEvent.click(checkbox);
    expect(screen.getByLabelText('Instrucciones')).toHaveValue('');
    expect(button('Guardar cambios')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Instrucciones'), { target: { value: 'Discutan en parejas.' } });
    fireEvent.click(button('Guardar cambios'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent).toEqual([{
      call: 'PATCH /activities/10/phases/p2/instructions',
      body: { instructions: 'Discutan en parejas.', hasInstructions: true, applyToDesign: false }
    }]);
  });

  it('says "no change" when the activity already had it', async () => {
    const setup = await setupCorrections();
    setup.answer('PATCH /activities/10/phases/p2/instructions', {
      status: 'unchanged', phaseId: 41, phaseNumber: 2, design: { applied: [], skipped: [] }
    });
    await openInstructions({ setup });

    fireEvent.change(screen.getByLabelText('Instrucciones'), { target: { value: 'Otra cosa' } });
    fireEvent.click(button('Guardar cambios'));

    expect(await screen.findByText('Sin cambios: la actividad ya tenía esto.')).toBeInTheDocument();
    expect(screen.getByText('El diseño no necesitaba cambios.')).toBeInTheDocument();
  });

  // Every route-level code (correctionOutcomes.js CORRECTION_ERROR_KEYS)
  // reaches the teacher with its catalog text, in both locales.
  const serverCodes = Object.keys(CORRECTION_ERROR_KEYS)
    .filter((code) => !['RESTARTED_MEANWHILE', 'RESTARTED_NOT_APPLIED'].includes(code));

  it.each(serverCodes)('says the refusal %s with its catalog text', async (code) => {
    const setup = await setupCorrections();
    setup.answer('PATCH /activities/10/phases/p2/instructions', refuse(409, code, { phaseNumber: 2 }));
    const { onClose } = await openInstructions({ setup });

    fireEvent.change(screen.getByLabelText('Instrucciones'), { target: { value: 'Otra cosa' } });
    fireEvent.click(button('Guardar cambios'));

    const alert = await screen.findByRole('alert');
    expect(alert.querySelector('p')).toHaveTextContent(SPANISH.t(CORRECTION_ERROR_KEYS[code], { number: 2 }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown activity (404 without a code)', refuse(404, null), 'No se encontró la actividad.'],
    ['an unknown code', refuse(409, 'SOMETHING_NEW'), 'No se pudo guardar el cambio. Inténtalo nuevamente.'],
    ['a server error', refuse(500, null), 'No se pudo guardar el cambio. Inténtalo nuevamente.']
  ])('says %s with the generic messages', async (_, answer, text) => {
    const setup = await setupCorrections();
    setup.answer('PATCH /activities/10/phases/p2/instructions', answer);
    await openInstructions({ setup });

    fireEvent.change(screen.getByLabelText('Instrucciones'), { target: { value: 'Otra cosa' } });
    fireEvent.click(button('Guardar cambios'));

    expect(await screen.findByRole('alert')).toHaveTextContent(text);
  });

  it('speaks English', async () => {
    const setup = await setupCorrections();
    setup.answer('PATCH /activities/10/phases/p2/instructions', refuse(409, 'PHASE_STARTED'));
    const { dialog } = await openInstructions({ setup, i18n: ENGLISH });

    expect(dialog).toHaveAccessibleName(ENGLISH.t('corrections_instructions_dialog_title', { number: 2 }));
    fireEvent.change(screen.getByLabelText(ENGLISH.t('phase_instructions_title')), { target: { value: 'Other' } });
    fireEvent.click(button(ENGLISH.t('corrections_save')));

    expect(await screen.findByRole('alert')).toHaveTextContent(ENGLISH.t('corrections_error_phase_started'));
  });
});
