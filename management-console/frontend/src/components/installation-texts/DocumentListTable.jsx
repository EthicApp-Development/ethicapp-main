import PropTypes from 'prop-types';
import { Badge, Button, Card, Table } from 'react-bootstrap';
import { Link } from 'react-router-dom';

import { useI18n } from '../../app/providers.jsx';
import {
  documentLabelKey,
  editorPath,
  formatPublicationDate,
  historyPath,
  localeLabelKey,
  publisherLabel
} from './installationTexts.js';

// Every document and locale with the text users see now: the installation's
// version, or the bundled one.
function DocumentListTable({ documents }) {
  const { t, locale } = useI18n();

  return (
    <Card>
      <Table responsive className="align-middle mb-0" data-testid="installation-texts-table">
        <thead>
          <tr>
            <th scope="col">{t('pages.installationTexts.list.columns.document')}</th>
            <th scope="col">{t('pages.installationTexts.list.columns.locale')}</th>
            <th scope="col">{t('pages.installationTexts.list.columns.current')}</th>
            <th scope="col">{t('pages.installationTexts.list.columns.published')}</th>
            <th scope="col">{t('pages.installationTexts.list.columns.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {documents.map((document) => {
            const key = `${document.documentKey}:${document.locale}`;
            const hasHistory = document.version !== null;

            return (
              <tr key={key} data-testid={`installation-text-row-${key}`}>
                <td>
                  <div className="fw-semibold">{t(documentLabelKey(document.documentKey, 'name'))}</div>
                  <div className="small text-body-secondary">{t(documentLabelKey(document.documentKey, 'where'))}</div>
                </td>
                <td>{t(localeLabelKey(document.locale))}</td>
                <td>
                  {document.source === 'installation' ? (
                    <Badge bg="success-subtle" text="success-emphasis" pill>
                      {t('pages.installationTexts.list.installationVersion', { version: document.version })}
                    </Badge>
                  ) : (
                    <Badge bg="secondary-subtle" text="secondary-emphasis" pill>
                      {t('pages.installationTexts.list.bundled')}
                    </Badge>
                  )}
                </td>
                <td className="small text-body-secondary">
                  {hasHistory
                    ? t('pages.installationTexts.list.publishedOn', {
                        date: formatPublicationDate(document.publishedAt, locale),
                        author: publisherLabel(document.publishedBy, t)
                      })
                    : t('pages.installationTexts.list.unchanged')}
                </td>
                <td>
                  <div className="d-flex flex-wrap gap-2">
                    <Button as={Link} to={editorPath(document.documentKey, document.locale)} size="sm">
                      {t('pages.installationTexts.list.edit')}
                    </Button>
                    {hasHistory ? (
                      <Button
                        as={Link}
                        to={historyPath(document.documentKey, document.locale)}
                        size="sm"
                        variant="outline-primary"
                      >
                        {t('pages.installationTexts.list.history')}
                      </Button>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      <Card.Footer className="small text-body-secondary bg-transparent" data-testid="installation-text-acceptance-note">
        {t('pages.installationTexts.list.acceptanceNote')}
      </Card.Footer>
    </Card>
  );
}

DocumentListTable.propTypes = {
  documents: PropTypes.arrayOf(PropTypes.shape({
    documentKey: PropTypes.string.isRequired,
    locale: PropTypes.string.isRequired,
    source: PropTypes.oneOf(['installation', 'bundled']).isRequired,
    version: PropTypes.number,
    publishedAt: PropTypes.string,
    publishedBy: PropTypes.shape({ id: PropTypes.number, name: PropTypes.string })
  })).isRequired
};

export default DocumentListTable;
