// Parses the Markdown of a legal or informational text (the privacy policy,
// the terms of use, the cookie notice and the sign-up notice, epic #1245)
// into a normalized tree. legalMarkdownElements.js turns the tree into
// elements; nothing ever builds HTML from the source text.
//
// An installation's text is untrusted input: an administrator writes it in
// the management console (#1249), and the auth frontend shows it to anyone.
// The format is a CommonMark subset parsed with markdown-it, as for the rich
// text of epic #760 (canonical-schemas/rich-text/README.md, whose parser
// setup this module follows), plus headings:
//
// - Enabled: paragraphs; ATX headings (`#` to `######`); bulleted and
//   numbered lists, nested included; `**strong**`, `__strong__`, `*emphasis*`
//   and `_emphasis_`; hard line breaks (a backslash or two spaces at the end
//   of a line); backslash escapes and entity references, decoded into text;
//   inline links and autolinks.
// - Every other construct is parsed as if CommonMark did not define it, so
//   its source stays literal text: raw HTML (blocks and inline), code, block
//   quotes, thematic breaks, setext headings, images, reference links and
//   tables. A soft line break (one newline inside a paragraph) is a space.
// - A link is made only when its destination, as markdown-it normalizes it
//   (percent-encoded, so it holds no spaces, quotes or angle brackets), is an
//   `https` URL with a host or a `mailto:` address. With `allowSitePaths`, a
//   path on this site (`/terms`, never `//host`) is a link too; only the
//   bundled texts, which ship with the code, are parsed with it. Any other
//   destination (`javascript:`, `data:`, `http:`, relative paths, an empty
//   one) leaves the whole link source as literal text.
//
// The management console's preview of an installation text (#1249) renders
// with this same module: management-console/frontend is to keep
// byte-identical copies of this file and legalMarkdownElements.js, with a
// test that compares them with these.

import MarkdownIt from 'markdown-it';

const MARKDOWN_OPTIONS = { html: false, breaks: false, linkify: false, typographer: false };
const SUBSET_RULES = ['heading', 'list', 'emphasis', 'newline', 'escape', 'entity', 'link', 'autolink'];

const HTTPS_URL = /^https:\/\/[^/?#\\]/iu;
const MAILTO_URL = /^mailto:[^\s/?#]/iu;
// A path on this site: one leading slash, not followed by another slash or a
// backslash (which some browsers read as a slash).
const SITE_PATH = /^\/(?![/\\])/u;
// "](" and ")" with only whitespace between them: an empty link destination.
const EMPTY_DESTINATION = /\]\([ \t\n]*\)/uy;
const OPEN_BRACKET = 0x5B;

const INLINE_CONTAINERS = {
  strong_open: 'strong',
  em_open: 'emphasis'
};
const INLINE_CLOSERS = new Set(['strong_close', 'em_close', 'link_close']);
const HEADING_LEVEL = /^h([1-6])$/u;

/**
 * Whether `href` may be a link's destination: an `https` URL with a host or a
 * `mailto:` address, and, with `allowSitePaths`, a path on this site.
 *
 * @param {unknown} href
 * @param {{ allowSitePaths?: boolean }} [options]
 * @returns {boolean}
 */
export function isAllowedLinkHref(href, { allowSitePaths = false } = {}) {
  if (typeof href !== 'string') {
    return false;
  }
  return HTTPS_URL.test(href) || MAILTO_URL.test(href) || (allowSitePaths && SITE_PATH.test(href));
}

/**
 * Whether `href`, an allowed destination, is a path on this site.
 *
 * @param {string} href
 * @returns {boolean}
 */
export function isSitePath(href) {
  return SITE_PATH.test(href);
}

/**
 * `value` as Markdown that reads back as exactly that text: every ASCII
 * punctuation character is backslash-escaped, as CommonMark allows, and line
 * breaks become spaces. For values put into a bundled text by
 * utils/legalTemplate.js, such as a contact written `Name <email>`, which
 * must not turn into markup or links.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function escapeMarkdownText(value) {
  return String(value ?? '')
    .replace(/[\r\n]+/gu, ' ')
    .replace(/[!-/:-@[-`{-~]/gu, '\\$&');
}

// markdown-it validates every link destination except an empty one, so
// "[text]()" would still be a link. Run just before its "link" rule, this
// passes over the "[" as text, as the link rule does when it fails.
function emptyDestinationLink(state, silent) {
  if (state.src.charCodeAt(state.pos) !== OPEN_BRACKET) {
    return false;
  }
  const labelEnd = state.md.helpers.parseLinkLabel(state, state.pos, true);
  if (labelEnd < 0) {
    return false;
  }
  EMPTY_DESTINATION.lastIndex = labelEnd;
  const match = EMPTY_DESTINATION.exec(state.src);
  if (!match || labelEnd + match[0].length > state.posMax) {
    return false;
  }
  if (!silent) {
    state.pending += '[';
  }
  state.pos += 1;
  return true;
}

function createMarkdown(allowSitePaths) {
  const markdown = new MarkdownIt('zero', MARKDOWN_OPTIONS).enable(SUBSET_RULES);
  markdown.validateLink = (url) => isAllowedLinkHref(url, { allowSitePaths });
  markdown.inline.ruler.before('link', 'empty_link_destination', emptyDestinationLink);
  return markdown;
}

const PARSERS = {
  untrusted: createMarkdown(false),
  bundled: createMarkdown(true)
};

// Appends an inline node, merging adjacent text and dropping empty text.
function pushInline(nodes, node) {
  if (node.type === 'text') {
    if (!node.value) {
      return;
    }
    const last = nodes[nodes.length - 1];
    if (last?.type === 'text') {
      last.value += node.value;
      return;
    }
  }
  nodes.push(node);
}

function inlineText(nodes) {
  return nodes
    .map((node) => {
      if (node.type === 'text') {
        return node.value;
      }
      if (node.type === 'break') {
        return '\n';
      }
      return inlineText(node.children);
    })
    .join('');
}

// A link with no visible text shows its destination instead.
function finishLink(link) {
  if (!inlineText(link.children).trim()) {
    link.children = [{ type: 'text', value: link.href }];
  }
}

function inlineTree(tokens, allowSitePaths) {
  const root = [];
  // Where children go, and whether they are inside a link. A link inside a
  // link's text (markdown-it allows an autolink there) keeps only its text.
  const stack = [{ node: null, children: root, inLink: false }];
  for (const token of tokens) {
    const { children: siblings, inLink } = stack[stack.length - 1];
    if (token.type === 'text') {
      pushInline(siblings, { type: 'text', value: token.content });
    } else if (token.type === 'softbreak') {
      pushInline(siblings, { type: 'text', value: ' ' });
    } else if (token.type === 'hardbreak') {
      siblings.push({ type: 'break' });
    } else if (INLINE_CONTAINERS[token.type]) {
      const node = { type: INLINE_CONTAINERS[token.type], children: [] };
      siblings.push(node);
      stack.push({ node, children: node.children, inLink });
    } else if (token.type === 'link_open' && inLink) {
      stack.push({ node: null, children: siblings, inLink });
    } else if (token.type === 'link_open') {
      const href = token.attrGet('href');
      // Never expected, since markdown-it validates every destination.
      if (!isAllowedLinkHref(href, { allowSitePaths })) {
        throw new Error('Unexpected link destination');
      }
      const node = { type: 'link', href, children: [] };
      siblings.push(node);
      stack.push({ node, children: node.children, inLink: true });
    } else if (INLINE_CLOSERS.has(token.type)) {
      const { node } = stack.pop();
      if (node?.type === 'link') {
        finishLink(node);
      }
    } else {
      throw new Error(`Unexpected inline token: ${token.type}`);
    }
  }
  return root;
}

function listNode(token) {
  const ordered = token.type === 'ordered_list_open';
  return {
    type: 'list',
    ordered,
    start: ordered ? Number(token.attrGet('start') ?? 1) : null,
    items: []
  };
}

function headingNode(token) {
  const match = HEADING_LEVEL.exec(token.tag);
  if (!match) {
    throw new Error(`Unexpected heading tag: ${token.tag}`);
  }
  return { type: 'heading', level: Number(match[1]), children: [] };
}

// A paragraph or heading whose text was all empty is dropped, at any depth.
function pruneEmptyBlocks(blocks) {
  return blocks
    .filter((block) => !['paragraph', 'heading'].includes(block.type) || block.children.length > 0)
    .map((block) => (block.type !== 'list' ? block : {
      ...block,
      items: block.items.map((item) => ({ ...item, children: pruneEmptyBlocks(item.children) }))
    }));
}

function markdownTree(markdown, text, allowSitePaths) {
  const root = [];
  const stack = [root];
  for (const token of markdown.parse(text, {})) {
    const container = stack[stack.length - 1];
    switch (token.type) {
      case 'paragraph_open': {
        const paragraph = { type: 'paragraph', children: [] };
        container.push(paragraph);
        stack.push(paragraph.children);
        break;
      }
      case 'heading_open': {
        const heading = headingNode(token);
        container.push(heading);
        stack.push(heading.children);
        break;
      }
      case 'inline':
        for (const node of inlineTree(token.children, allowSitePaths)) {
          pushInline(container, node);
        }
        break;
      case 'bullet_list_open':
      case 'ordered_list_open': {
        const list = listNode(token);
        container.push(list);
        stack.push(list.items);
        break;
      }
      case 'list_item_open': {
        const item = { type: 'listItem', children: [] };
        container.push(item);
        stack.push(item.children);
        break;
      }
      case 'paragraph_close':
      case 'heading_close':
      case 'bullet_list_close':
      case 'ordered_list_close':
      case 'list_item_close':
        stack.pop();
        break;
      default:
        throw new Error(`Unexpected block token: ${token.type}`);
    }
  }
  return pruneEmptyBlocks(root);
}

// The text without any Markdown: paragraphs at blank lines, lines joined by
// breaks. Only used should the parser ever produce something unexpected.
function plainTree(text) {
  const normalized = text.replace(/\r\n?/gu, '\n').trim();
  if (!normalized) {
    return [];
  }
  return normalized.split(/\n[ \t]*\n(?:[ \t]*\n)*/u).map((paragraph) => {
    const children = [];
    paragraph.split('\n').forEach((line, index) => {
      if (index > 0) {
        children.push({ type: 'break' });
      }
      pushInline(children, { type: 'text', value: line });
    });
    return { type: 'paragraph', children };
  });
}

/**
 * The normalized tree of a legal text: an array of blocks.
 *
 * - Blocks: `{ type: 'heading', level, children }` (level 1 to 6),
 *   `{ type: 'paragraph', children }`, and
 *   `{ type: 'list', ordered, start, items }`, where `start` is the first
 *   number or `null` for bulleted lists, and each item is
 *   `{ type: 'listItem', children }` holding paragraphs and lists.
 * - Inline nodes: `{ type: 'text', value }`, `{ type: 'break' }`,
 *   `{ type: 'strong' | 'emphasis', children }` and
 *   `{ type: 'link', href, children }`.
 *
 * Should the parser ever produce something outside the subset, the text is
 * shown as plain paragraphs rather than failing the page.
 *
 * @param {unknown} text
 * @param {{ allowSitePaths?: boolean }} [options] `allowSitePaths` is for
 *   the bundled texts only.
 * @returns {object[]}
 */
export function parseLegalMarkdown(text, { allowSitePaths = false } = {}) {
  const source = typeof text === 'string' ? text : '';
  const markdown = allowSitePaths ? PARSERS.bundled : PARSERS.untrusted;
  try {
    return markdownTree(markdown, source, allowSitePaths);
  } catch {
    return plainTree(source);
  }
}
