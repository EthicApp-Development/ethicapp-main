import PropTypes from 'prop-types';
import { createElement, useMemo } from 'react';

import { useI18n } from '../../app/providers.jsx';
import { parseLegalMarkdown } from '../../utils/legalMarkdown.js';
import { renderLegalMarkdownTree } from '../../utils/legalMarkdownElements.js';

// An installation text as users will see it: the auth frontend's renderer
// (utils/legalMarkdown.js and legalMarkdownElements.js are byte-identical
// copies of its files), without links to paths on the site, which only
// bundled texts may use.
function LegalTextPreview({ markdown, emptyText = '' }) {
  const { t } = useI18n();
  const newTabHint = t('pages.installationTexts.preview.newTabHint');
  const children = useMemo(
    () => renderLegalMarkdownTree(parseLegalMarkdown(markdown), createElement, { newTabHint }),
    [markdown, newTabHint]
  );

  if (children.length === 0) {
    return <p className="text-body-secondary mb-0" data-testid="installation-text-preview-empty">{emptyText}</p>;
  }

  return createElement(
    'article',
    { className: 'legal-markdown-content', 'data-testid': 'installation-text-preview' },
    ...children
  );
}

LegalTextPreview.propTypes = {
  markdown: PropTypes.string.isRequired,
  emptyText: PropTypes.string
};

export default LegalTextPreview;
