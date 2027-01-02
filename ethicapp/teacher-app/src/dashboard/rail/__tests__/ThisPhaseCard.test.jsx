// "This phase" (#1528): the features as chips, the instructions clamped to
// three lines, and the items as the legend of the table's columns.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderRail, withDesignPhases } from './railTestSupport.js';

const INSTRUCTIONS = 'Read the case.\n\nThen discuss **who** gains and who loses.';

function prepareSecondPhase({ server }) {
  withDesignPhases(server, ([first, second, third]) => [first, {
    ...second,
    anonymous: true,
    chat: true,
    stdntAmount: 3,
    grouping_algorithm: 'random',
    durationMinutes: 15,
    prevPhasesResponse: ['p1'],
    instructions: INSTRUCTIONS,
    instructionsContentType: 'text/markdown',
    items: [{ key: 'k90', type: 'semantic-differential', definition: { min_just_length: 20 } }]
  }, third]);
  // The second phase's first item, with poles, on a copy of the fixture's
  // phases.
  server.descriptor = { ...server.descriptor, phases: structuredClone(server.descriptor.phases) };
  server.descriptor.phases[1].items[1].definition = {
    q_text: 'Is it fair?', l_pole: 'Unfair', r_pole: 'Fair', points: 6, just_required: true
  };
}

// Measures each clamped block as taller than its three lines when
// `overflowing` says so, as a browser would for long instructions.
function fakeClampHeights(overflowing) {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get() {
      return this.classList.contains('phase-context-instructions') && overflowing() ? 200 : 60;
    }
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() {
      return this.classList.contains('phase-context-instructions-open') ? 200 : 60;
    }
  });
}

describe('the "This phase" card', () => {
  let overflowing = true;
  let width;

  beforeEach(() => {
    overflowing = true;
    fakeClampHeights(() => overflowing);
    width = window.innerWidth;
  });

  afterEach(() => {
    delete HTMLElement.prototype.scrollHeight;
    delete HTMLElement.prototype.clientHeight;
    window.innerWidth = width;
  });

  it('starts collapsed to the items below 1600 px, numbered as the table\'s columns', async () => {
    window.innerWidth = 1366;
    await renderRail({ prepare: prepareSecondPhase });
    const card = screen.getByRole('region', { name: 'This phase' });

    expect(within(card).queryByTestId('phase-instructions')).toBeNull();
    const items = within(card).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('I1Is it fair?Unfair ↔ Fair · 1–6* · justification required, min. 20 words');
    expect(within(items[0]).getByTitle('Item 1')).toHaveTextContent('I1');
    // A rankable list, which the dashboard cannot show yet.
    expect(items[1]).toHaveTextContent('I2Not available yet');
  });

  it('shows the features and the clamped instructions when opened', async () => {
    const user = userEvent.setup();
    window.innerWidth = 1366;
    await renderRail({ prepare: prepareSecondPhase });
    const card = screen.getByRole('region', { name: 'This phase' });

    const toggle = within(card).getByRole('button', { name: /Show all/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(within(card).getByRole('button', { name: /Questions only/ })).toHaveAttribute('aria-expanded', 'true');

    const chips = [...card.querySelectorAll('.dashboard-chip')].map((chip) => chip.textContent);
    expect(chips).toEqual([
      'Group', 'Duration: 15 min', 'Anonymous', 'Chat', 'Groups of 3', 'Random', 'Responses from phases 1'
    ]);

    const instructions = within(card).getByTestId('phase-instructions');
    expect(instructions).toHaveClass('phase-context-instructions');
    expect(instructions).not.toHaveClass('phase-context-instructions-open');
    expect(within(instructions).getByText('who').tagName).toBe('STRONG');

    const more = await within(card).findByRole('button', { name: 'show more' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(instructions).toHaveClass('phase-context-instructions-open');
    expect(within(card).getByRole('button', { name: 'show less' })).toHaveAttribute('aria-expanded', 'true');
    await user.click(within(card).getByRole('button', { name: 'show less' }));
    expect(instructions).not.toHaveClass('phase-context-instructions-open');
  });

  it('starts whole from 1600 px, without "show more" for instructions that fit', async () => {
    overflowing = false;
    window.innerWidth = 1920;
    await renderRail({ prepare: prepareSecondPhase });
    const card = screen.getByRole('region', { name: 'This phase' });

    expect(within(card).getByRole('button', { name: /Questions only/ })).toBeInTheDocument();
    expect(within(card).getByTestId('phase-instructions')).toBeInTheDocument();
    // The measure runs after the first frame.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(within(card).queryByRole('button', { name: 'show more' })).toBeNull();
  });

  it('shows no instructions for a phase without them, whatever text it keeps (#1491)', async () => {
    window.innerWidth = 1920;
    await renderRail({
      prepare: (setup) => {
        prepareSecondPhase(setup);
        withDesignPhases(setup.server, ([first, second, third]) => [first, { ...second, hasInstructions: false }, third]);
      }
    });
    const card = screen.getByRole('region', { name: 'This phase' });

    expect(within(card).getByRole('button', { name: /Questions only/ })).toBeInTheDocument();
    expect(within(card).queryByTestId('phase-instructions')).toBeNull();
    expect(within(card).queryByText(/who/)).toBeNull();
  });

  it('follows the selected phase', async () => {
    const user = userEvent.setup();
    window.innerWidth = 1920;
    await renderRail({ prepare: prepareSecondPhase });
    const card = screen.getByRole('region', { name: 'This phase' });

    await user.click(screen.getByRole('button', { name: /^Phase 1 · / }));
    await waitFor(() => expect(within(card).queryByTestId('phase-instructions')).toBeNull());
    expect([...card.querySelectorAll('.dashboard-chip')].map((chip) => chip.textContent)).toEqual(['Individual']);
    expect(card.querySelector('.phase-context-question')).toHaveTextContent('I1Q80');
  });

  it('is a collapsed section below 1200 px that opens whole', async () => {
    const user = userEvent.setup();
    const view = await renderRail({ layout: 'narrow', prepare: prepareSecondPhase });
    const sections = view.container.querySelector('.dashboard-rail-sections');
    const card = within(sections).getByRole('region', { name: /This phase/ });
    const disclosure = within(card).getByRole('button', { name: /This phase/ });

    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    expect(disclosure).toHaveTextContent('features, instructions, questions');
    expect(within(card).queryByRole('listitem')).toBeNull();

    await user.click(disclosure);
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    expect(within(card).getByTestId('phase-instructions')).toBeInTheDocument();
    expect(within(card).getAllByRole('listitem').length).toBeGreaterThan(2);
  });
});
