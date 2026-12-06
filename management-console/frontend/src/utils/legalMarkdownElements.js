// Turns the tree of legalMarkdown.js into elements. Text goes only into text
// children, never into markup; the only attributes are the fixed classes of
// headings, an integer `start` on numbered lists, and the link attributes
// below. `h` is React's createElement, injected so the mapping is testable
// without React and the management console can use the same mapping
// (management-console/frontend is to keep a byte-identical copy, #1249).
//
// Links:
// - `https`: `href`, `target="_blank"` and `rel="noopener noreferrer"`, with
//   an optional visually hidden "opens in a new tab" notice.
// - `mailto:`: `href` only.
// - A path on this site (bundled texts only): the `SiteLink` component with
//   `{ href }`, or an `a` with `href` only when none is given.
// A destination the parser should never produce shows the link's text only.

import { isAllowedLinkHref, isSitePath } from './legalMarkdown.js';

const INLINE_ELEMENTS = { strong: 'strong', emphasis: 'em' };

// Markdown heading levels become h2 to h4, since the page title is the h1.
// The classes are Bootstrap 5's, which both frontends load.
const HEADINGS = {
  1: ['h2', 'h4 mt-4'],
  2: ['h2', 'h4 mt-4'],
  3: ['h3', 'h5 mt-3'],
  4: ['h4', 'h6 mt-3'],
  5: ['h4', 'h6 mt-3'],
  6: ['h4', 'h6 mt-3']
};

function renderNodes(nodes, context) {
  return nodes.flatMap((node) => (node.type === 'link' ? renderLink(node, context) : [renderNode(node, context)]));
}

function renderLink(link, context) {
  const { h, newTabHint, SiteLink, allowSitePaths } = context;
  const children = renderNodes(link.children, context);
  if (!isAllowedLinkHref(link.href, { allowSitePaths })) {
    return children;
  }
  if (isSitePath(link.href)) {
    return [SiteLink ? h(SiteLink, { href: link.href }, ...children) : h('a', { href: link.href }, ...children)];
  }
  if (/^mailto:/iu.test(link.href)) {
    return [h('a', { href: link.href }, ...children)];
  }
  const hint = newTabHint ? [h('span', { className: 'visually-hidden' }, ` (${newTabHint})`)] : [];
  return [h('a', { href: link.href, target: '_blank', rel: 'noopener noreferrer' }, ...children, ...hint)];
}

// An item with a single paragraph, nested lists aside, shows that paragraph's
// text directly in the <li>, as CommonMark renders tight lists.
function renderListItem(item, context) {
  const paragraphs = item.children.filter((child) => child.type === 'paragraph');
  const children = item.children.flatMap((child) => (paragraphs.length === 1 && child.type === 'paragraph'
    ? renderNodes(child.children, context)
    : [renderNode(child, context)]));
  return context.h('li', null, ...children);
}

function renderList(list, context) {
  const props = list.ordered && Number.isInteger(list.start) && list.start !== 1
    ? { start: list.start }
    : null;
  return context.h(list.ordered ? 'ol' : 'ul', props, ...list.items.map((item) => renderListItem(item, context)));
}

function renderHeading(heading, context) {
  const [tag, className] = HEADINGS[heading.level] || HEADINGS[6];
  return context.h(tag, { className }, ...renderNodes(heading.children, context));
}

function renderNode(node, context) {
  const { h } = context;
  switch (node.type) {
    case 'text':
      return node.value;
    case 'break':
      return h('br', null);
    case 'paragraph':
      return h('p', null, ...renderNodes(node.children, context));
    case 'heading':
      return renderHeading(node, context);
    case 'list':
      return renderList(node, context);
    default:
      return INLINE_ELEMENTS[node.type]
        ? h(INLINE_ELEMENTS[node.type], null, ...renderNodes(node.children, context))
        : '';
  }
}

/**
 * The tree's blocks as an array of nodes made with `h`.
 *
 * @param {object[]} tree From parseLegalMarkdown.
 * @param {Function} h React's createElement, or a stand-in with its signature.
 * @param {object} [options]
 * @param {boolean} [options.allowSitePaths] As given to parseLegalMarkdown.
 * @param {Function|null} [options.SiteLink] The component a link to a path on
 *   this site becomes, with the prop `href`.
 * @param {string} [options.newTabHint] The localized "opens in a new tab"
 *   notice announced after the text of each `https` link.
 * @returns {Array}
 */
export function renderLegalMarkdownTree(tree, h, { allowSitePaths = false, SiteLink = null, newTabHint = '' } = {}) {
  return Array.isArray(tree) ? renderNodes(tree, { h, allowSitePaths, SiteLink, newTabHint }) : [];
}
