import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { ENGLISH } from '../../__tests__/editorTestSupport.jsx';
import DesignRichTextEditor from '../DesignRichTextEditor.jsx';
import { CaseVideosApiContext } from '../caseVideos.js';

const MARKDOWN = 'text/markdown';
const FIRST = 'M7lc1UVf-VE';
const SECOND = 'aqz-KE-bpKQ';
const REMOVED = 'dQw4w9WgXcQ';
const OUTSIDE = 'jNQXAC9IVRw';

const FULL_VIDEOS = [
  { youtubeVideoId: FIRST, position: 1, metadata: { title: 'Developers Live', durationSeconds: 1505, channelTitle: 'Google' } },
  { youtubeVideoId: SECOND, position: 2, metadata: { title: 'Big Buck Bunny', durationSeconds: 635 } },
  { youtubeVideoId: REMOVED, position: 3, metadata: { title: 'Gone', availability: 'removed' } }
];

// The case as GET /designs/:id/case answers it: video ids only.
const DESIGN_CASE = {
  id: 7,
  title: 'El caso de Sebastián',
  videos: FULL_VIDEOS.map(({ youtubeVideoId, position }) => ({ youtubeVideoId, position }))
};

function fakeCasesApi(videos = FULL_VIDEOS) {
  return { byId: vi.fn(async (caseId) => ({ id: caseId, title: 'Full case', videos })) };
}

function renderField({ caseObject = DESIGN_CASE, readOnly = false, text = 'Read the case.', cases = fakeCasesApi(), fields = 1 } = {}) {
  const store = {};
  const state = { columns: { case: caseObject }, readOnly };
  const onChange = vi.fn();
  render(
    <I18nContext.Provider value={ENGLISH}>
      <CaseVideosApiContext.Provider value={cases}>
        {Array.from({ length: fields }, (unused, index) => (
          <DesignRichTextEditor
            key={index}
            store={store}
            state={state}
            text={text}
            contentType={MARKDOWN}
            onChange={onChange}
            label={`Field ${index + 1}`}
          />
        ))}
      </CaseVideosApiContext.Provider>
    </I18nContext.Provider>
  );
  return { onChange, cases };
}

function insertButton() {
  return screen.getByRole('button', { name: 'Insert a case video' });
}

describe('DesignRichTextEditor', () => {
  it('reads the full case once for the editor, and offers its videos with their titles', async () => {
    const { cases, onChange } = renderField({ fields: 2 });
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Insert a case video' })).toHaveLength(2));
    expect(cases.byId).toHaveBeenCalledTimes(1);
    expect(cases.byId).toHaveBeenCalledWith(7);

    fireEvent.click(screen.getAllByRole('button', { name: 'Insert a case video' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Insert a case video' });
    expect(within(dialog).getByText('Developers Live')).toBeInTheDocument();
    expect(within(dialog).getByText('Duration: 25:05')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Insert: Gone' })).toBeDisabled();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Insert: Big Buck Bunny' }));
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith({
      text: `Read the case.\n\n[Big Buck Bunny](https://www.youtube.com/watch?v=${SECOND})`,
      contentType: MARKDOWN
    });
  });

  it('inserts nothing when the dialog is cancelled', async () => {
    const { onChange } = renderField();
    await waitFor(() => expect(insertButton()).toBeInTheDocument());

    fireEvent.click(insertButton());
    const dialog = await screen.findByRole('dialog', { name: 'Insert a case video' });
    await act(async () => {
      fireEvent.click(within(dialog).getAllByRole('button', { name: 'Cancel' }).at(-1));
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('reads the videos of a case picked from the search, which lists none', async () => {
    const { cases } = renderField({ caseObject: { id: 9, title: 'Picked', videos: [] } });
    expect(screen.queryByRole('button', { name: 'Insert a case video' })).not.toBeInTheDocument();

    await waitFor(() => expect(insertButton()).toBeInTheDocument());
    expect(cases.byId).toHaveBeenCalledWith(9);
  });

  it('keeps the ids it has when the full case cannot be read', async () => {
    const cases = { byId: vi.fn(async () => { throw new Error('offline'); }) };
    renderField({ cases });
    fireEvent.click(insertButton());

    const dialog = await screen.findByRole('dialog', { name: 'Insert a case video' });
    expect(within(dialog).getAllByText(/YouTube could not be reached/)).toHaveLength(3);
    expect(within(dialog).getByRole('button', { name: `Insert: ${FIRST}` })).toBeEnabled();
  });

  it('warns about a video the case does not hold, and offers none without a case', () => {
    renderField({ caseObject: null, text: `[Old](https://www.youtube.com/watch?v=${OUTSIDE})` });

    expect(screen.queryByRole('button', { name: 'Insert a case video' })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Case video: Old' })).toHaveTextContent('This video is not one of the case\'s videos.');
  });

  it('neither reads nor warns while the case\'s videos are unknown', () => {
    const { cases } = renderField({ caseObject: { id: 7, title: '#7' }, text: `[Old](https://www.youtube.com/watch?v=${OUTSIDE})` });

    expect(cases.byId).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Insert a case video' })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Case video: Old' })).not.toHaveClass('has-warning');
  });

  it('offers no video in a read-only editor', async () => {
    const { cases } = renderField({ readOnly: true });
    await waitFor(() => expect(cases.byId).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Insert a case video' })).not.toBeInTheDocument();
  });
});
