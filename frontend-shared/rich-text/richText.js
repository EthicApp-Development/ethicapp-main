// Rich text for the React frontends (#764). The views render the tree (#766).
// The parser itself is ethicapp/common/modules/rich-text.js, which the backend
// and the AngularJS teacher app use too; this binds it to markdown-it and the
// YouTube URL functions of ethicapp/common/modules/youtube-urls.js.
import MarkdownIt from 'markdown-it';
import { createRichText } from '@ethicapp/common/rich-text.js';
import { canonicalYoutubeUrl, youtubeVideoId } from '@ethicapp/common/youtube-urls.js';

export const { parseRichText, toPlainText } = createRichText(MarkdownIt, { youtubeVideoId, canonicalYoutubeUrl });
