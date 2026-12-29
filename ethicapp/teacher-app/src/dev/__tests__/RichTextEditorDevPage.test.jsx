import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import RichTextEditorDevPage from '../RichTextEditorDevPage.jsx';

// Outside a translation provider, the editor's labels are their keys.
describe('RichTextEditorDevPage', () => {
  it('shows what the editor reports, and inserts a video picked from the made-up case', async () => {
    render(<RichTextEditorDevPage />);
    const markdown = screen.getByTestId('rich-text-markdown');

    expect(markdown).toHaveTextContent('Read **the case**');
    expect(screen.getByRole('group', { name: 'rich_text_editor_video_card_label: A video outside the case' }))
      .toHaveTextContent('rich_text_editor_video_not_in_case');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /rich_text_editor_video_insert/u }));
    });
    const picker = screen.getByRole('dialog', { name: 'Pick a case video' });
    expect(screen.getAllByRole('button', { name: 'Insert' }).at(-1)).toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Insert' })[1]);
    });
    expect(picker).not.toBeInTheDocument();
    expect(markdown.textContent.endsWith('\n\n[Big Buck Bunny](https://www.youtube.com/watch?v=aqz-KE-bpKQ)')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Set the text from outside' }));
    expect(screen.getByRole('textbox', { name: 'Question text' })).toHaveTextContent('A text set from outside');
  });
});
