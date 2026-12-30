import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { COMPONENT_CATALOGS } from '../../i18n/componentCatalogs.js';
import { createCatalogTranslator } from '../../i18n/translator.js';
import ChatMessageList from '../ChatMessageList.jsx';
import PhaseTimer from '../PhaseTimer.jsx';
import { TIMER_STATES } from '../phaseTimerText.js';

// The phase timer and the chat's messages, moved from the student app
// (#1560), rendered with the shared catalogs only.
const t = createCatalogTranslator(COMPONENT_CATALOGS, 'es_CL', 'en_US');

describe('PhaseTimer', () => {
  it('shows the digits of a running clock, and reads them in words', () => {
    const { container } = render(
      <PhaseTimer timer={{ state: TIMER_STATES.RUNNING, display: '20:00', remainingSeconds: 1200, announcement: null }} visible t={t} />
    );

    expect(container.querySelector('.phase-timer--running')).not.toBeNull();
    expect(screen.getByText('Tiempo restante')).toBeInTheDocument();
    expect(screen.getByText('20:00')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('20 minutos')).toHaveClass('visually-hidden');
  });

  it('shows nothing for a hidden clock', () => {
    const { container } = render(
      <PhaseTimer timer={{ state: TIMER_STATES.HIDDEN, announcement: null }} visible t={t} />
    );

    expect(container.querySelector('.phase-timer')).toBeNull();
  });
});

describe('ChatMessageList', () => {
  const participants = {
    4: { user_id: 4, anon_mask: 'Integrante A' },
    5: { user_id: 5, anon_mask: 'Integrante B' }
  };
  const messages = [
    { id: 1, authorId: 5, authorRole: 'A', content: 'Hola', contentType: 'text/plain', createdAt: null, parentId: null },
    { id: 2, authorId: 4, authorRole: 'A', content: 'Hola, ¿empezamos?', contentType: 'text/plain', createdAt: null, parentId: 1 },
    { id: 3, authorId: null, authorRole: 'external_service', authorName: 'Agente de discusión', content: '**Piensen** en el profesor.', contentType: 'text/markdown', createdAt: null, parentId: null }
  ];

  it('names the authors by their masks, nests replies and renders an agent\'s Markdown', () => {
    const { container } = render(
      <ChatMessageList messages={messages} participantsByUserId={participants} isAnonymous userId={4} readOnly t={t} />
    );

    expect(screen.getByText('Integrante B')).toBeInTheDocument();
    expect(screen.getByText('Tú')).toBeInTheDocument();
    expect(screen.getByText('Agente de discusión')).toBeInTheDocument();
    expect(container.querySelector('strong')).toHaveTextContent('Piensen');
    expect(screen.getByText('-> Hola')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Responder' })).toBeNull();
  });

  it('offers "Responder" while the chat takes messages', async () => {
    const user = userEvent.setup();
    const onReply = vi.fn();
    const { container } = render(
      <ChatMessageList
        messages={messages.slice(0, 1)}
        participantsByUserId={participants}
        isAnonymous
        userId={4}
        onReply={onReply}
        t={t}
      />
    );

    await user.click(within(container).getByRole('button', { name: 'Responder' }));
    expect(onReply).toHaveBeenCalledWith(1);
  });
});
