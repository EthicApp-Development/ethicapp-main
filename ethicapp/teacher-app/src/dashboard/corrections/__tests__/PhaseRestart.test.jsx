// The restart of the phase in progress (#1534), as the AngularJS restart
// dialog's tests: the impact the server reports first, the confirmation
// that names what is lost, the start it sends, the refusals, a restart made
// elsewhere, and the activity read again with the phase's empty responses.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { clock } from '../../state/__tests__/activityFixtures.js';
import { ACTIVITY_NOTICES } from '../../state/activityStore.js';
import { selectPhaseData } from '../../state/selectors.js';
import PhaseRestartButton from '../PhaseRestartButton.jsx';
import PhaseRestartDialog from '../PhaseRestartDialog.jsx';
import { ENGLISH, SPANISH, refuse, renderIn, setupCorrections } from './correctionsTestSupport.jsx';

const button = (name) => screen.getByRole('button', { name });
const closedWith = (restarted, alreadyRestarted) => ({ restarted, alreadyRestarted, phaseNumber: 2 });
const RESTARTED = {
  status: 'ok',
  phase: { id: 41, number: 2 },
  clock: { startedAt: '2026-12-29T10:06:00.000Z', endsAt: null },
  restart: { id: 3, supersededInstances: 2, createdInstances: 2, closedRooms: 1, openedRooms: 1, cancelledJobs: 0 }
};

// What the server holds once phase 2 restarted: new instances, no responses
// and a new start.
function restartOnServer(server) {
  server.descriptor = {
    ...server.descriptor,
    phases: server.descriptor.phases.map((phase) => (phase.id === 41
      ? { ...phase, items: phase.items.map((entry) => ({ ...entry, itemInstanceId: entry.itemInstanceId + 100 })) }
      : phase))
  };
  server.responses = server.responses.map((entry) => (entry.phaseId === 41 ? { ...entry, responses: [] } : entry));
  server.messageCount[41] = [];
  server.clock = clock(41, 2, '2026-12-29T10:06:00.000Z', { startedAt: '2026-12-29T10:06:00.000Z' });
}

async function openRestart({ setup, i18n = SPANISH } = {}) {
  const current = setup ?? await setupCorrections();
  const onClose = vi.fn();
  renderIn(i18n, (
    <PhaseRestartDialog store={current.store} api={current.api} phaseId={41} phaseNumber={2} onClose={onClose} />
  ));
  const dialog = screen.getByRole('dialog');
  return { ...current, onClose, dialog };
}

async function ready(dialog) {
  await waitFor(() => expect(within(dialog).getByRole('button', { name: /^Reiniciar la fase 2$|^Restart phase 2$/ }))
    .toBeEnabled());
}

describe('the restart dialog', () => {
  it('reads what the restart moves from the server first, then names what is lost', async () => {
    const setup = await setupCorrections();
    setup.client.calls.length = 0;
    const { dialog } = await openRestart({ setup });

    expect(dialog).toHaveAccessibleName('¿Reiniciar la fase 2?');
    expect(within(dialog).getByRole('status')).toHaveTextContent('Cargando');
    expect(button('Reiniciar la fase 2')).toBeDisabled();
    // The footer's Cancel, after the heading's close button.
    expect(within(dialog).getAllByRole('button', { name: 'Cancelar' }).at(-1)).toHaveFocus();

    await ready(dialog);
    expect(setup.client.calls).toEqual(expect.arrayContaining(['GET /activities/10/responses', 'GET /phases/41/message_count']));
    expect(dialog).toHaveTextContent(
      'Respuestas que pasan a la ronda reemplazada: 2 · participantes que respondieron: 2 · mensajes de chat: 4'
    );
    expect(within(dialog).getAllByRole('listitem').map((entry) => entry.textContent)).toEqual([
      'Los participantes responden la fase de nuevo, con preguntas nuevas.',
      'Las salas de chat de la fase se cierran y se abren salas nuevas para los mismos grupos.',
      'El tiempo límite de la fase comienza de nuevo.',
      'Se cancela el trabajo pendiente de los servicios de IA de la fase.',
      'No se elimina nada: los reportes pueden incluir las respuestas reemplazadas y las salas cerradas.'
    ]);
  });

  it('counts what the server reports now, not what the dashboard held', async () => {
    const setup = await setupCorrections();
    setup.server.responses = setup.server.responses.map((entry) => (entry.phaseId === 41
      ? { ...entry, responses: [...entry.responses, { ...entry.responses[0], userId: 3, iteration: 2 }] }
      : entry));
    const { dialog } = await openRestart({ setup });

    await ready(dialog);
    expect(dialog).toHaveTextContent('Respuestas que pasan a la ronda reemplazada: 4 · participantes que respondieron: 3');
  });

  it('restarts with the note and the start it saw, reads the activity again, and the phase starts empty', async () => {
    const setup = await setupCorrections();
    setup.answer('POST /activities/10/phases/41/restart', () => {
      restartOnServer(setup.server);
      return RESTARTED;
    });
    const { dialog, sent, onClose, store, notices } = await openRestart({ setup });

    await ready(dialog);
    fireEvent.change(screen.getByLabelText('Nota (opcional)'), { target: { value: '  Empezaron antes  ' } });
    fireEvent.click(button('Reiniciar la fase 2'));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(closedWith(true, false)));
    expect(sent).toEqual([{
      call: 'POST /activities/10/phases/41/restart',
      body: { reason: 'Empezaron antes', expectedStartedAt: '2026-12-29T10:00:00.000Z' }
    }]);
    expect(notices.at(-1)).toMatchObject({ type: ACTIVITY_NOTICES.PHASE_TRANSITION, reason: 'restart', own: true });
    const phase = selectPhaseData(store.getState(), 41, (key) => key);
    expect(phase.items.map((entry) => entry.itemInstanceId)).toEqual([190, 191]);
    expect(phase.state.filter((row) => !row.groupStatistics).map((row) => row.r1)).toEqual([null, null]);
    expect(store.getState().clock.startedAt).toBe('2026-12-29T10:06:00.000Z');
  });

  it('closes saying the phase was already restarted (409 PHASE_RESTARTED), and reads it again', async () => {
    const setup = await setupCorrections();
    setup.answer('POST /activities/10/phases/41/restart', refuse(409, 'PHASE_RESTARTED'));
    const { dialog, onClose, client } = await openRestart({ setup });

    await ready(dialog);
    client.calls.length = 0;
    fireEvent.click(button('Reiniciar la fase 2'));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(closedWith(false, true)));
    expect(client.calls).toContain('GET /activities/10/descriptor');
  });

  it('keeps other refusals open with their message', async () => {
    const setup = await setupCorrections();
    setup.answer('POST /activities/10/phases/41/restart', refuse(409, 'PHASE_NOT_CURRENT'));
    const { dialog, onClose } = await openRestart({ setup });

    await ready(dialog);
    fireEvent.click(button('Reiniciar la fase 2'));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Solo se puede reiniciar la fase en curso, y la actividad ya no está en esta fase.'
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('sends nothing without the phase\'s start', async () => {
    const setup = await setupCorrections();
    setup.server.clock = { ...setup.server.clock, phaseId: 40 };
    setup.store.acceptPhaseClock({ ...setup.store.getState().clock, phaseId: 40, serverNow: '2026-12-29T10:07:00.000Z' });
    const { dialog, sent } = await openRestart({ setup });

    await ready(dialog);
    fireEvent.click(button('Reiniciar la fase 2'));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No se pudo leer la hora de inicio de la fase. Recarga la página e inténtalo nuevamente.'
    );
    expect(sent).toEqual([]);
  });

  it('closes saying the phase was already restarted when a restart is announced meanwhile', async () => {
    const { dialog, socket, onClose } = await openRestart();

    await ready(dialog);
    act(() => socket.serverEmit('onPhaseTransition', { sessionId: 10, phaseId: 41, phaseNumber: 2, reason: 'restart' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(closedWith(false, true)));
  });

  it('does not take its own restart for another one', async () => {
    const setup = await setupCorrections();
    setup.answer('POST /activities/10/phases/41/restart', () => {
      restartOnServer(setup.server);
      setup.socket.serverEmit('onPhaseTransition', { sessionId: 10, phaseId: 41, phaseNumber: 2, reason: 'restart' });
      return RESTARTED;
    });
    const { dialog, onClose } = await openRestart({ setup });

    await ready(dialog);
    fireEvent.click(button('Reiniciar la fase 2'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith(closedWith(true, false));
  });

  it('speaks English', async () => {
    const { dialog } = await openRestart({ i18n: ENGLISH });

    expect(dialog).toHaveAccessibleName(ENGLISH.t('corrections_restart_dialog_title', { number: 2 }));
    await ready(dialog);
    expect(dialog).toHaveTextContent(ENGLISH.t('corrections_restart_impact', { responses: 2, participants: 2, messages: 4 }));
  });
});

describe('"Restart phase" in the activity bar', () => {
  it('opens the dialog for the phase in progress and tells the restart in a toast', async () => {
    const setup = await setupCorrections();
    setup.answer('POST /activities/10/phases/41/restart', () => {
      restartOnServer(setup.server);
      return RESTARTED;
    });
    const onToast = vi.fn();
    renderIn(SPANISH, <PhaseRestartButton store={setup.store} api={setup.api} onToast={onToast} />);

    button('Reiniciar fase').focus();
    fireEvent.click(button('Reiniciar fase'));
    const dialog = screen.getByRole('dialog');
    await ready(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reiniciar la fase 2' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onToast).toHaveBeenCalledWith({
      type: 'success',
      messageKey: 'dashboard_phase_restarted_toast',
      params: { number: 2 },
      timeout: 6000
    });
    expect(button('Reiniciar fase')).toHaveFocus();
  });

  it('tells nothing when the dialog was cancelled', async () => {
    const setup = await setupCorrections();
    const onToast = vi.fn();
    renderIn(SPANISH, <PhaseRestartButton store={setup.store} api={setup.api} onToast={onToast} />);

    fireEvent.click(button('Reiniciar fase'));
    fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Cancelar' }).at(-1));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onToast).not.toHaveBeenCalled();
  });

  it('is not there without a phase in progress or once the activity is finished', async () => {
    const setup = await setupCorrections();
    setup.server.finish();
    await setup.store.resync();
    renderIn(SPANISH, <PhaseRestartButton store={setup.store} api={setup.api} />);

    expect(screen.queryByRole('button', { name: 'Reiniciar fase' })).toBeNull();
  });
});
