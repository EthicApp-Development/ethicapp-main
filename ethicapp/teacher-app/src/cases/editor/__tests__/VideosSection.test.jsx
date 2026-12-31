import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { caseFormFromCase, emptyCaseForm } from '../caseForm.js';
import { MATERIAL_SUPPORT } from '../useCaseFormOptions.js';
import VideosSection from '../sections/VideosSection.jsx';
import { apiRefusal, caseFixture, caseVideo, youtubeId } from './editorFixtures.js';
import { renderSection } from './editorTestSupport.jsx';

function preview(number, metadata = {}) {
  return {
    youtubeVideoId: youtubeId(number),
    url: `https://www.youtube.com/watch?v=${youtubeId(number)}`,
    metadata: { title: `Video ${number}`, durationSeconds: 125, channelTitle: 'E2E Channel', ...metadata },
    availability: 'available'
  };
}

function renderVideos({ videos = [], previewVideo = vi.fn(), ...props } = {}) {
  const value = { ...emptyCaseForm(), videos: caseFormFromCase({ videos }).videos };
  const rendered = renderSection(VideosSection, { value, previewVideo, support: MATERIAL_SUPPORT.ENABLED, ...props });
  return { previewVideo, ...rendered };
}

function names() {
  const list = screen.queryByRole('list', { name: 'case_videos_list_label' });
  return list ? within(list).getAllByRole('listitem').map((item) => item.querySelector('strong').textContent) : [];
}

describe('VideosSection', () => {
  it('shows its empty list and the field to add, without an "includes videos" checkbox', () => {
    renderVideos();

    expect(screen.getByRole('group', { name: 'case_videos_section' })).toBeInTheDocument();
    expect(screen.getByText('case_videos_empty')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'case_videos_url_label' })).toBeInTheDocument();
    expect(screen.getByText('case_editor_material_count')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('refuses a URL that is not a YouTube video\'s without asking YouTube', async () => {
    const user = userEvent.setup();
    const { previewVideo } = renderVideos();

    await user.type(screen.getByRole('textbox', { name: 'case_videos_url_label' }), 'https://example.com/watch?v=nothing');
    await user.click(screen.getByRole('button', { name: 'case_videos_add' }));
    expect(screen.getByRole('alert')).toHaveTextContent('case_videos_error_invalid_url');
    expect(previewVideo).not.toHaveBeenCalled();
  });

  it('says why a preview failed', async () => {
    const user = userEvent.setup();
    const { previewVideo } = renderVideos({ previewVideo: vi.fn(async () => { throw apiRefusal(404, 'not_found'); }) });

    await user.type(screen.getByRole('textbox', { name: 'case_videos_url_label' }), `https://youtu.be/${youtubeId(3)}`);
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('case_videos_error_not_found');
    expect(previewVideo).toHaveBeenCalledWith(`https://youtu.be/${youtubeId(3)}`);
  });

  it('previews a valid URL, adds it to the case and announces it', async () => {
    const user = userEvent.setup();
    const { latest } = renderVideos({ previewVideo: vi.fn(async () => preview(1)) });
    const url = screen.getByRole('textbox', { name: 'case_videos_url_label' });

    await user.type(url, `https://www.youtube.com/watch?v=${youtubeId(1)}`);
    await user.click(screen.getByRole('button', { name: 'case_videos_add' }));
    const shown = await screen.findByRole('group', { name: 'Video 1' });
    expect(shown).toHaveTextContent('case_videos_preview_heading');
    expect(shown).toHaveTextContent('case_videos_duration: 2:05');
    expect(shown).toHaveTextContent('case_videos_channel: E2E Channel');

    await user.click(within(shown).getByRole('button', { name: 'case_videos_add_to_case' }));
    expect(names()).toEqual(['Video 1']);
    expect(url).toHaveValue('');
    expect(url).toHaveFocus();
    expect(screen.getByText('case_videos_added_announcement Video 1')).toBeInTheDocument();
    await waitFor(() => expect(latest.value.videos.map((video) => video.youtubeVideoId)).toEqual([youtubeId(1)]));

    // The same video twice is refused.
    await user.type(url, `https://www.youtube.com/watch?v=${youtubeId(1)}`);
    await user.click(screen.getByRole('button', { name: 'case_videos_add' }));
    expect(screen.getByRole('alert')).toHaveTextContent('case_videos_error_duplicate');
  });

  it('discards a preview', async () => {
    const user = userEvent.setup();
    renderVideos({ previewVideo: vi.fn(async () => preview(1)) });

    await user.type(screen.getByRole('textbox', { name: 'case_videos_url_label' }), `https://youtu.be/${youtubeId(1)}`);
    await user.click(screen.getByRole('button', { name: 'case_videos_add' }));
    await user.click(await screen.findByRole('button', { name: 'case_videos_discard' }));
    expect(screen.queryByRole('group', { name: 'Video 1' })).not.toBeInTheDocument();
    expect(names()).toEqual([]);
  });

  it('reorders by keyboard, keeping the focus on the moved video', async () => {
    const user = userEvent.setup();
    const { latest } = renderVideos({ videos: [caseVideo(1), caseVideo(2), caseVideo(3)] });

    screen.getByRole('button', { name: 'case_videos_move_up: Video 3' }).focus();
    await user.keyboard('{Enter}');
    expect(names()).toEqual(['Video 1', 'Video 3', 'Video 2']);
    expect(screen.getByRole('button', { name: 'case_videos_move_up: Video 3' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(names()).toEqual(['Video 3', 'Video 1', 'Video 2']);
    // At the top, the focus goes to the button that can still move it.
    expect(screen.getByRole('button', { name: 'case_videos_move_down: Video 3' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'case_videos_move_up: Video 3' })).toBeDisabled();
    expect(screen.getByText('case_videos_moved_announcement Video 3')).toBeInTheDocument();
    await waitFor(() => expect(latest.value.videos.map((video) => video.youtubeVideoId))
      .toEqual([youtubeId(3), youtubeId(1), youtubeId(2)]));
  });

  it('removes a video and what a refused save said about it', async () => {
    const user = userEvent.setup();
    const value = {
      ...emptyCaseForm(),
      videos: caseFormFromCase({ videos: [caseVideo(1), caseVideo(2)] }).videos,
      videoFieldErrors: { [youtubeId(1)]: 'case_videos_error_private' }
    };
    const { latest } = renderSection(VideosSection, {
      value,
      previewVideo: vi.fn(),
      support: MATERIAL_SUPPORT.ENABLED
    });

    expect(screen.getByText('case_videos_error_private')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'case_videos_remove: Video 1' }));
    expect(names()).toEqual(['Video 2']);
    expect(screen.getByRole('button', { name: 'case_videos_remove: Video 2' })).toHaveFocus();
    await waitFor(() => expect(latest.value.videoFieldErrors).toEqual({}));
  });

  it('shows YouTube\'s warnings on a listed video', () => {
    renderVideos({ videos: [caseVideo(1, { availability: 'removed' }), { ...caseVideo(2), metadata: null }] });

    expect(screen.getByText('case_videos_availability_removed')).toBeInTheDocument();
    expect(screen.getByText('case_videos_metadata_missing')).toBeInTheDocument();
  });

  it('holds at most 50 videos', () => {
    renderVideos({ videos: Array.from({ length: 50 }, (_unused, index) => caseVideo(index + 1)) });

    expect(names()).toHaveLength(50);
    expect(screen.getByText('case_videos_limit_reached')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'case_videos_add' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'case_videos_url_label' })).toHaveAttribute('readonly');
  });

  it('without YouTube support, says so and keeps the list editable', () => {
    renderVideos({ videos: [caseVideo(1), caseVideo(2)], support: MATERIAL_SUPPORT.DISABLED });

    expect(screen.getByText('case_videos_not_configured')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'case_videos_remove: Video 1' })).toBeInTheDocument();
  });

  it('shows a locked case\'s videos without the field or the buttons', () => {
    renderSection(VideosSection, {
      value: caseFormFromCase(caseFixture()),
      previewVideo: vi.fn(),
      support: MATERIAL_SUPPORT.ENABLED,
      locked: true
    });

    expect(names()).toEqual(['Video 1', 'Video 2']);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});
