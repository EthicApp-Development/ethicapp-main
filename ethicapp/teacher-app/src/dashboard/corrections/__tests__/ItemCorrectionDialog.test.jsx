// The item's "Edit" dialog (#1534), as the AngularJS Correct dialog's tests
// (services/__tests__/correction-dialogs.service.node-test.mjs): what each
// change sends, the restart's confirmation with its impact, the refusals it
// follows and the ones it says, and what reached the design.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { clock } from '../../state/__tests__/activityFixtures.js';
import ItemCorrectionDialog from '../ItemCorrectionDialog.jsx';
import { SPANISH, designView, refuse, renderIn, setupCorrections } from './correctionsTestSupport.jsx';

const SAVED = { status: 'corrected', restarted: false, phaseId: 41, phaseNumber: 2 };

async function openDialog({ phaseNumber = 2, itemNumber = 1, setup } = {}) {
  const current = setup ?? await setupCorrections();
  const phase = designView(current.store).phases[phaseNumber - 1];
  const item = phase.items[itemNumber - 1];
  const onClose = vi.fn();
  renderIn(SPANISH, (
    <ItemCorrectionDialog
      store={current.store}
      api={current.api}
      phase={phase}
      item={item}
      designId={7}
      designPhases={current.store.getState().descriptor.design.phases}
      onClose={onClose}
    />
  ));
  return { ...current, phase, item, onClose, dialog: screen.getByRole('dialog') };
}

const field = (name) => screen.getByLabelText(name);
const button = (name) => screen.getByRole('button', { name });

function type(name, value) {
  fireEvent.change(field(name), { target: { value } });
}

describe('the item dialog', () => {
  it('names the item and its phase, and says a text change keeps the responses', async () => {
    const { dialog } = await openDialog();

    expect(dialog).toHaveAccessibleName('Editar la pregunta 1 de la fase 2');
    expect(button('Guardar cambios')).toBeDisabled();
    expect(within(dialog).getByRole('status')).toHaveTextContent('Aún no hay cambios.');

    type('Texto de pregunta', 'Q90 corregida');

    expect(within(dialog).getByRole('status')).toHaveTextContent('Cambio de texto: se conservan las respuestas.');
    expect(button('Guardar cambios')).toBeEnabled();
  });

  it('sends a text change of the phase in progress to the item instance, with its note', async () => {
    const setup = await setupCorrections();
    setup.answer('PATCH /activities/10/items/90', SAVED);
    const { sent, onClose } = await openDialog({ setup });

    type('Texto de pregunta', 'Q90 corregida');
    fireEvent.click(button('Agregar una nota'));
    type('Nota (opcional)', '  ambigua  ');
    fireEvent.click(screen.getByLabelText('Aplicar también al diseño original'));
    fireEvent.click(button('Guardar cambios'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent).toEqual([{
      call: 'PATCH /activities/10/items/90',
      body: {
        definition: expect.objectContaining({ q_text: 'Q90 corregida', points: 5 }),
        reason: 'ambigua',
        applyToDesign: true
      }
    }]);
    expect(onClose).toHaveBeenCalledWith({
      status: 'corrected', restarted: false, phaseId: 41, phaseNumber: 2, savedKey: 'corrections_saved'
    });
  });

  it('sends a text change of a phase not started to the snapshot, without a note', async () => {
    const setup = await setupCorrections();
    setup.answer('PATCH /activities/10/phases/p3/items/k95', { status: 'corrected', phaseId: null, phaseNumber: 3 });
    const { sent, onClose } = await openDialog({ setup, phaseNumber: 3 });

    expect(screen.queryByRole('button', { name: 'Agregar una nota' })).toBeNull();
    type('Polo derecho', 'Totalmente');
    fireEvent.click(button('Guardar cambios'));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ phaseNumber: 3 })));
    expect(sent).toEqual([{
      call: 'PATCH /activities/10/phases/p3/items/k95',
      body: { definition: expect.objectContaining({ r_pole: 'Totalmente' }), applyToDesign: false }
    }]);
  });

  it('sends a structural change of a later phase as the whole item list, without a restart', async () => {
    const setup = await setupCorrections();
    setup.answer('PUT /activities/10/phases/p3/items', { status: 'corrected', phaseId: null, phaseNumber: 3 });
    const { sent, onClose } = await openDialog({ setup, phaseNumber: 3 });

    type('Puntos de la escala', '7');
    expect(screen.getByText('Cambio de estructura: se aplica cuando comience la fase.')).toBeInTheDocument();
    fireEvent.click(button('Guardar cambios'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({
      items: [expect.objectContaining({ key: 'k95', definition: expect.objectContaining({ points: 7 }) })],
      restart: false,
      reason: null,
      applyToDesign: false
    });
  });

  it('keeps the justification settings consistent, as the design editor does', async () => {
    await openDialog({ phaseNumber: 3 });

    fireEvent.click(screen.getByLabelText('Requiere justificación'));
    fireEvent.click(screen.getByLabelText('Largo mínimo de palabras para la justificación escrita'));

    expect(field('Mínimo de palabras')).toHaveValue(5);
  });

  it('asks before restarting the phase in progress, with the impact the server reports, then sends restart: true', async () => {
    const setup = await setupCorrections();
    setup.answer('PUT /activities/10/phases/p2/items', { ...SAVED, restarted: true });
    const { sent, client, onClose, dialog } = await openDialog({ setup });

    type('Puntos de la escala', '7');
    expect(within(dialog).getByText('Cambio de estructura: al guardarlo se reinicia la fase.')).toBeInTheDocument();
    fireEvent.click(button('Guardar cambios'));

    expect(sent).toEqual([]);
    expect(dialog).toHaveTextContent('Este cambio reinicia la fase 2.');
    await waitFor(() => expect(dialog).toHaveTextContent(
      'Respuestas que pasan a la ronda reemplazada: 2 · participantes que respondieron: 2 · mensajes de chat: 4'
    ));
    expect(client.calls).toEqual(expect.arrayContaining(['GET /activities/10/responses', 'GET /phases/41/message_count']));
    expect(dialog).toHaveTextContent('Los participantes responden la fase de nuevo, con preguntas nuevas.');

    fireEvent.click(button('Reiniciar la fase y guardar'));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(expect.objectContaining({
      restarted: true, savedKey: 'corrections_saved_restarted'
    })));
    expect(sent[0].body).toMatchObject({ restart: true, expectedStartedAt: '2026-12-29T10:00:00.000Z' });
  });

  it('goes back to the edit step from the confirmation without sending anything', async () => {
    const { sent } = await openDialog();

    type('Puntos de la escala', '7');
    fireEvent.click(button('Guardar cambios'));
    fireEvent.click(button('Volver'));

    expect(field('Puntos de la escala')).toHaveValue(7);
    expect(sent).toEqual([]);
  });

  it('refuses a structural change of a finished phase, and takes its texts', async () => {
    await openDialog({ phaseNumber: 1 });

    expect(field('Puntos de la escala')).toBeDisabled();
    expect(screen.getByText('La fase está finalizada: su estructura ya no puede cambiar, solo sus textos.'))
      .toBeInTheDocument();
    type('Texto de pregunta', 'Q80 corregida');
    expect(button('Guardar cambios')).toBeEnabled();
  });

  it('sends a later phase\'s text change again as structural when the server finds more', async () => {
    const setup = await setupCorrections();
    setup.answer('PATCH /activities/10/phases/p3/items/k95', refuse(409, 'STRUCTURAL_CHANGE'));
    setup.answer('PUT /activities/10/phases/p3/items', { status: 'corrected', phaseNumber: 3 });
    const { sent, onClose } = await openDialog({ setup, phaseNumber: 3 });

    type('Texto de pregunta', 'Q95 corregida');
    fireEvent.click(button('Guardar cambios'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent.map((request) => request.call)).toEqual([
      'PATCH /activities/10/phases/p3/items/k95',
      'PUT /activities/10/phases/p3/items'
    ]);
  });

  it('confirms the restart the server asks for (RESTART_REQUIRED) when the phase started meanwhile', async () => {
    const setup = await setupCorrections();
    setup.answer('PUT /activities/10/phases/p3/items', refuse(409, 'RESTART_REQUIRED', { phaseId: 42 }));
    const { dialog } = await openDialog({ setup, phaseNumber: 3 });

    type('Puntos de la escala', '7');
    fireEvent.click(button('Guardar cambios'));

    expect(await within(dialog).findByText('Este cambio reinicia la fase 3.')).toBeInTheDocument();
    await waitFor(() => expect(setup.client.calls).toContain('GET /phases/42/message_count'));
  });

  it('keeps the dialog open with the refusal\'s message', async () => {
    const setup = await setupCorrections();
    setup.answer('PATCH /activities/10/items/90', refuse(409, 'ITEM_SUPERSEDED'));
    const { onClose } = await openDialog({ setup });

    type('Texto de pregunta', 'Q90 corregida');
    fireEvent.click(button('Guardar cambios'));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Esta pregunta fue reemplazada por un reinicio de la fase. Cierra esta ventana y edita la actual.'
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('lists the item-level errors of an invalid change', async () => {
    const setup = await setupCorrections();
    setup.answer('PATCH /activities/10/items/90', refuse(422, 'INVALID_CORRECTION', {
      errors: [{ code: 'required', path: 'definition.q_text' }]
    }));
    await openDialog({ setup });

    type('Texto de pregunta', ' ');
    fireEvent.click(button('Guardar cambios'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('El cambio no es válido:');
    expect(within(alert).getAllByRole('listitem')).toHaveLength(1);
  });

  it('says a confirmed restart refused with PHASE_RESTARTED was not applied', async () => {
    const setup = await setupCorrections();
    setup.answer('PUT /activities/10/phases/p2/items', refuse(409, 'PHASE_RESTARTED'));
    await openDialog({ setup });

    type('Puntos de la escala', '7');
    fireEvent.click(button('Guardar cambios'));
    await waitFor(() => expect(button('Reiniciar la fase y guardar')).toBeEnabled());
    fireEvent.click(button('Reiniciar la fase y guardar'));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'La fase se reinició mientras esta ventana estaba abierta, así que el cambio no se aplicó.'
    );
  });

  it('sends nothing when the phase restarted since the dialog opened', async () => {
    const setup = await setupCorrections();
    const { socket, sent } = await openDialog({ setup });

    type('Puntos de la escala', '7');
    fireEvent.click(button('Guardar cambios'));
    await waitFor(() => expect(button('Reiniciar la fase y guardar')).toBeEnabled());
    act(() => socket.serverEmit('onPhaseClock', clock(41, 2, '2026-12-29T10:06:00.000Z', {
      startedAt: '2026-12-29T10:06:00.000Z'
    })));
    fireEvent.click(button('Reiniciar la fase y guardar'));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'La fase se reinició mientras esta ventana estaba abierta, así que no se envió nada.'
    );
    expect(sent).toEqual([]);
  });

  it('shows what reached the design before closing, design-changed with a link to the editor', async () => {
    const setup = await setupCorrections();
    setup.answer('PATCH /activities/10/items/90', { ...SAVED, design: { error: 'design-changed' } });
    const { onClose } = await openDialog({ setup });

    type('Texto de pregunta', 'Q90 corregida');
    fireEvent.click(screen.getByLabelText('Aplicar también al diseño original'));
    fireEvent.click(button('Guardar cambios'));

    expect(await screen.findByText('Cambio guardado.')).toBeInTheDocument();
    expect(screen.getByText(/El diseño se editó después de lanzar esta actividad/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Abrir el diseño para editarlo' }))
      .toHaveAttribute('href', '/teacher/designs/7/edit');
    expect(onClose).not.toHaveBeenCalled();
    expect(button('Cerrar')).toHaveFocus();

    fireEvent.click(button('Cerrar'));
    expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ savedKey: 'corrections_saved' }));
  });

  it('lists what a carry skipped, by reason', async () => {
    const setup = await setupCorrections();
    setup.answer('PATCH /activities/10/items/90', {
      ...SAVED,
      design: { applied: [], skipped: [{ phaseKey: 'p2', itemKey: 'k90', reason: 'item-changed' }] }
    });
    await openDialog({ setup });

    type('Texto de pregunta', 'Q90 corregida');
    fireEvent.click(button('Guardar cambios'));

    expect(await screen.findByText('El cambio no se aplicó al diseño original:')).toBeInTheDocument();
    expect(screen.getByText('La pregunta del diseño es distinta de la de la actividad:')).toBeInTheDocument();
    expect(screen.getByText('fase 2, pregunta 1: Q90')).toBeInTheDocument();
  });

  it('cannot be closed while its request runs, and closes with nothing saved once cancelled', async () => {
    const setup = await setupCorrections();
    let release;
    setup.answer('PATCH /activities/10/items/90', () => new Promise((resolve) => {
      release = () => resolve(SAVED);
    }));
    const { onClose, dialog } = await openDialog({ setup });

    type('Texto de pregunta', 'Q90 corregida');
    fireEvent.click(button('Guardar cambios'));
    await waitFor(() => expect(button('Guardando…')).toBeDisabled());

    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).not.toHaveBeenCalled();
    screen.getAllByRole('button', { name: 'Cancelar' }).forEach((cancel) => expect(cancel).toBeDisabled());

    await act(async () => release());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes with nothing on Escape', async () => {
    const { onClose, dialog } = await openDialog();

    const cancel = new Event('cancel', { cancelable: true });
    fireEvent(dialog, cancel);

    expect(cancel.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledWith(null);
  });
});
