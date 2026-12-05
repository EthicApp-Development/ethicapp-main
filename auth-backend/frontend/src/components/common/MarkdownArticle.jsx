import PropTypes from 'prop-types';
import { createElement, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../../app/i18n-context';
import { parseLegalMarkdown } from '../../utils/legalMarkdown';
import { renderLegalMarkdownTree } from '../../utils/legalMarkdownElements';

// Links to a path of this site (bundled texts only) stay inside the app.
function SiteLink({ href, children = null }) {
  return <Link to={href}>{children}</Link>;
}

SiteLink.propTypes = {
  href: PropTypes.string.isRequired,
  children: PropTypes.node
};

// A legal or informational text, rendered from its Markdown by
// utils/legalMarkdown.js. `allowSitePaths` is for the bundled texts, which
// ship with the code; an installation's text is rendered without it.
function MarkdownArticle({ markdown, allowSitePaths = false }) {
  const { t } = useI18n();
  const newTabHint = t('legal.linkOpensInNewTab');
  const children = useMemo(
    () => renderLegalMarkdownTree(
      parseLegalMarkdown(markdown, { allowSitePaths }),
      createElement,
      { allowSitePaths, SiteLink, newTabHint }
    ),
    [markdown, allowSitePaths, newTabHint]
  );

  return createElement('article', { className: 'legal-markdown-content' }, ...children);
}

MarkdownArticle.propTypes = {
  markdown: PropTypes.string.isRequired,
  allowSitePaths: PropTypes.bool
};

export default MarkdownArticle;
