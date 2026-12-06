import PropTypes from 'prop-types';
import { Breadcrumb } from 'react-bootstrap';
import { Link } from 'react-router-dom';

import { useI18n } from '../../app/providers.jsx';
import { documentLabelKey, localeLabelKey } from './installationTexts.js';

// Breadcrumb back to the list, the page title, and what sits on its right
// (status badges or an action).
function TextPageHeader({ documentKey, locale, title, children = null }) {
  const { t } = useI18n();

  return (
    <>
      <Breadcrumb className="small">
        <Breadcrumb.Item linkAs={Link} linkProps={{ to: '/texts' }}>
          {t('pages.installationTexts.heading')}
        </Breadcrumb.Item>
        <Breadcrumb.Item active>
          {t('pages.installationTexts.breadcrumb', {
            document: t(documentLabelKey(documentKey, 'name')),
            locale: t(localeLabelKey(locale))
          })}
        </Breadcrumb.Item>
      </Breadcrumb>
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h1 className="h3 mb-0">{title}</h1>
        {children ? <div className="d-flex flex-wrap align-items-center gap-2">{children}</div> : null}
      </div>
    </>
  );
}

TextPageHeader.propTypes = {
  documentKey: PropTypes.string.isRequired,
  locale: PropTypes.string.isRequired,
  title: PropTypes.string.isRequired,
  children: PropTypes.node
};

export default TextPageHeader;
