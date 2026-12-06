import PropTypes from 'prop-types';
import { Badge, Button, Card, Table } from 'react-bootstrap';

import { useI18n } from '../../app/providers.jsx';
import { acceptedByLabel, formatPublicationDate, publisherLabel } from './installationTexts.js';

// The versions of a document, newest first, then the bundled text. A
// return to the bundled text is a version without content: it can be
// neither shown nor used as a draft; the bundled text's own row can.
//
// "Accepted by" (#1250) counts the accounts that accepted each version:
// figures is GET .../acceptances, or null while unknown.
function VersionHistoryTable({
  versions,
  figures = null,
  showAcceptanceMarks = false,
  bundledAvailable,
  onView,
  onUseAsDraft,
  onViewBundled,
  onUseBundledAsDraft
}) {
  const { t, locale } = useI18n();

  return (
    <Card className="mb-4">
      <Table responsive className="align-middle mb-0" data-testid="installation-text-history">
        <thead>
          <tr>
            <th scope="col">{t('pages.installationTexts.history.columns.version')}</th>
            <th scope="col">{t('pages.installationTexts.history.columns.published')}</th>
            <th scope="col">{t('pages.installationTexts.history.columns.author')}</th>
            <th scope="col">{t('pages.installationTexts.history.columns.reason')}</th>
            <th scope="col">{t('pages.installationTexts.history.columns.acceptedBy')}</th>
            <th scope="col">{t('pages.installationTexts.history.columns.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {versions.map((version, index) => (
            <tr key={version.id} data-testid={`installation-text-version-${version.version}`}>
              <td>
                <div className="fw-semibold">
                  {t('pages.installationTexts.history.versionLabel', { version: version.version })}
                </div>
                {index === 0 ? (
                  <Badge bg="success-subtle" text="success-emphasis" pill>
                    {t('pages.installationTexts.history.current')}
                  </Badge>
                ) : null}
                {showAcceptanceMarks && version.requiresAcceptance === false ? (
                  <div className="small text-body-secondary" data-testid={`installation-text-minor-${version.version}`}>
                    {t('pages.installationTexts.history.minorChange')}
                  </div>
                ) : null}
              </td>
              <td>{formatPublicationDate(version.publishedAt, locale, { withTime: true })}</td>
              <td>{publisherLabel(version.publishedBy, t)}</td>
              <td className="text-body-secondary">
                {version.kind === 'bundled'
                  ? t('pages.installationTexts.history.returnedToBundled')
                  : (version.changeReason || '—')}
              </td>
              <td data-testid={`installation-text-accepted-by-${version.version}`}>
                {acceptedByLabel(figures, version, t, locale)}
              </td>
              <td>
                {version.kind === 'text' ? (
                  <div className="d-flex flex-wrap gap-2">
                    <Button size="sm" variant="outline-primary" onClick={() => onView(version)}>
                      {t('pages.installationTexts.history.view')}
                    </Button>
                    {index > 0 ? (
                      <Button size="sm" variant="outline-primary" onClick={() => onUseAsDraft(version)}>
                        {t('pages.installationTexts.history.useAsDraft')}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </td>
            </tr>
          ))}
          <tr data-testid="installation-text-version-bundled">
            <td className="fw-semibold">{t('pages.installationTexts.history.bundledLabel')}</td>
            <td>{t('pages.installationTexts.history.bundledPublished')}</td>
            <td>EthicApp</td>
            <td className="text-body-secondary">{t('pages.installationTexts.history.bundledReason')}</td>
            <td data-testid="installation-text-accepted-by-bundled">{acceptedByLabel(figures, null, t, locale)}</td>
            <td>
              <div className="d-flex flex-wrap gap-2">
                <Button size="sm" variant="outline-primary" onClick={onViewBundled} disabled={!bundledAvailable}>
                  {t('pages.installationTexts.history.view')}
                </Button>
                <Button size="sm" variant="outline-primary" onClick={onUseBundledAsDraft} disabled={!bundledAvailable}>
                  {t('pages.installationTexts.history.useAsDraft')}
                </Button>
              </div>
            </td>
          </tr>
        </tbody>
      </Table>
    </Card>
  );
}

VersionHistoryTable.propTypes = {
  versions: PropTypes.arrayOf(PropTypes.shape({
    id: PropTypes.number.isRequired,
    version: PropTypes.number.isRequired,
    kind: PropTypes.oneOf(['text', 'bundled']).isRequired,
    content: PropTypes.string,
    changeReason: PropTypes.string,
    publishedAt: PropTypes.string,
    publishedBy: PropTypes.shape({ id: PropTypes.number, name: PropTypes.string }),
    requiresAcceptance: PropTypes.bool
  })).isRequired,
  // Whether the document is asked for at sign-in, which marks minor changes.
  showAcceptanceMarks: PropTypes.bool,
  figures: PropTypes.shape({
    askedAtSignIn: PropTypes.bool,
    accountsAsked: PropTypes.number,
    upToDate: PropTypes.number,
    versions: PropTypes.arrayOf(PropTypes.shape({
      versionId: PropTypes.number,
      effective: PropTypes.bool,
      acceptedBy: PropTypes.number
    })),
    bundledWithoutVersion: PropTypes.shape({ acceptedBy: PropTypes.number })
  }),
  bundledAvailable: PropTypes.bool.isRequired,
  onView: PropTypes.func.isRequired,
  onUseAsDraft: PropTypes.func.isRequired,
  onViewBundled: PropTypes.func.isRequired,
  onUseBundledAsDraft: PropTypes.func.isRequired
};

export default VersionHistoryTable;
