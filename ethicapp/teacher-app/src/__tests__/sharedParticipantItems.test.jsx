import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import SemanticDifferentialItemForm from '@ethicapp/shared/participant-items/SemanticDifferentialItemForm.jsx';
import { TEACHER_CATALOGS } from '../i18n/catalogs.js';

// The teacher app renders the participant item views of frontend-shared
// (#1551), as the design editor's participant preview will (#1560): through
// its `@ethicapp/shared` alias, with its own catalogs, and with no API.
const t = createCatalogTranslator(TEACHER_CATALOGS, 'en_US', 'en_US');

const ITEM = Object.freeze({
  itemInstanceId: 41,
  itemType: 'semantic-differential',
  definitionSchema: 'semantic-differential/v1',
  order: 1,
  definition: {
    q_text: 'How fair was the decision?',
    q_text_content_type: 'text/plain',
    l_pole: 'Unfair',
    r_pole: 'Fair',
    points: 5,
    just_required: true,
    justification_minimum_length_required: true,
    min_just_length: 3
  }
});

describe('the shared semantic differential form in the teacher app', () => {
  it('takes an answer with the submit button off, as the preview needs', async () => {
    const user = userEvent.setup();
    const onAnswerChange = vi.fn();
    const onSubmit = vi.fn();

    render(
      <SemanticDifferentialItemForm
        item={ITEM}
        answer={{ value: 2, justification: 'It was' }}
        onAnswerChange={onAnswerChange}
        onSubmit={onSubmit}
        submitDisabled
        t={t}
      />
    );

    expect(screen.getByText('How fair was the decision?')).toBeInTheDocument();
    expect(screen.getByText('Unfair')).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(5);
    expect(screen.getByRole('radio', { name: '2' })).toBeChecked();
    expect(screen.getByText('Current words: 2')).toHaveClass('text-danger');
    expect(screen.getByText('Minimum words: 3')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: '4' }));
    expect(onAnswerChange).toHaveBeenCalledWith({ value: 4 });

    await user.type(screen.getByLabelText('Written justification'), '!');
    expect(onAnswerChange).toHaveBeenCalledWith({ justification: 'It was!' });

    const submit = screen.getByRole('button', { name: 'Submit response' });
    expect(submit).toBeDisabled();
    await user.click(submit);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows the group\'s earlier answers from the data it is given', async () => {
    const user = userEvent.setup();
    const previousResponses = {
      enabled: true,
      data: {
        phases: [{
          phaseNumber: 1,
          tasks: [{
            itemInstanceId: 11,
            itemType: 'semantic-differential',
            order: 1,
            responses: [
              { userId: 7, isSelf: true, body: { value: 4, justification: 'Everyone was heard.' } },
              { userId: 8, authorName: 'Ana', body: { value: 2 } }
            ]
          }]
        }]
      }
    };

    render(<SemanticDifferentialItemForm item={ITEM} previousResponses={previousResponses} readOnly t={t} />);

    expect(screen.getByRole('button', { name: 'Submit response' })).toBeDisabled();
    expect(screen.getByRole('heading', { name: 'Responses from previous phases' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Phase 1' }));
    expect(screen.getByText('Your response')).toBeInTheDocument();
    expect(screen.getByText('Everyone was heard.')).toBeInTheDocument();
    expect(screen.getByText('Ana')).toBeInTheDocument();
    expect(screen.getByText('No written justification.')).toBeInTheDocument();
  });
});
