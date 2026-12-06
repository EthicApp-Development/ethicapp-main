import PropTypes from 'prop-types';
import { useEffect, useState } from 'react';
import { Alert, Badge, Spinner, Table } from 'react-bootstrap';

import { useI18n } from '../../app/providers.jsx';
import { fetchUserTextAcceptances } from '../../api/userTextAcceptancesApi.js';
import { formatAccountDate } from './accountDates.js';
import {
  acceptanceStatusVariant,
  shortHash,
  showsLocales,
  statusLabel,
  versionLabel
} from './textAcceptance.js';

// Which version of each legal text the account accepted, when and where
// (epic #1245, #1250; mockup 05). An acceptance asked for at the next
// sign-in shows as pending.
function TextAcceptancePanel({ userId }) {
  const { locale, t } = useI18n();
  const [state, setState] = useState({ status: 'loading', acceptances: [] });

  useEffect(() => {
    let active = true;

    fetchUserTextAcceptances(userId)
      .then((result) => {
        if (active) {
          setState({
            status: 'ready',
            acceptances: Array.isArray(result?.acceptances) ? result.acceptances : []
          });
        }
      })
      .catch(() => {
        if (active) {
          setState({ status: 'error', acceptances: [] });
        }
      });

    return () => {
      active = false;
    };
  }, [userId]);

  const withLocales = showsLocales(state.acceptances);
  const label = ({ key, params }) => t(key, params);

  return (
    <section className="mt-4" aria-labelledby="text-acceptance-heading" data-testid="text-acceptance-panel">
      <h2 id="text-acceptance-heading" className="h5 mb-3">{t('pages.userShow.textAcceptance.heading')}</h2>

      {state.status === 'loading' ? <Spinner size="sm" /> : null}
      {state.status === 'error' ? (
        <Alert variant="warning" className="mb-0">{t('pages.userShow.textAcceptance.loadError')}</Alert>
      ) : null}

      {state.status === 'ready' ? (
        <>
          <Table responsive className="align-middle mb-2">
            <thead>
              <tr>
                <th scope="col">{t('pages.userShow.textAcceptance.columns.document')}</th>
                <th scope="col">{t('pages.userShow.textAcceptance.columns.version')}</th>
                <th scope="col">{t('pages.userShow.textAcceptance.columns.date')}</th>
                <th scope="col">{t('pages.userShow.textAcceptance.columns.where')}</th>
                <th scope="col">{t('pages.userShow.textAcceptance.columns.status')}</th>
              </tr>
            </thead>
            <tbody>
              {state.acceptances.map((item) => (
                <tr key={`${item.documentKey}/${item.locale}`} data-testid={`text-acceptance-${item.documentKey}-${item.locale}`}>
                  <th scope="row">
                    {t(`pages.userShow.textAcceptance.documents.${item.documentKey}`)}
                    {withLocales ? (
                      <div className="small text-body-secondary fw-normal">
                        {t(`pages.userShow.textAcceptance.locales.${item.locale}`)}
                      </div>
                    ) : null}
                  </th>
                  <td>
                    {item.accepted ? (
                      <>
                        {label(versionLabel(item.accepted))}
                        {item.accepted.bundled && item.accepted.bundledSha256 ? (
                          <>
                            {' '}
                            <span
                              className="small text-body-secondary font-monospace"
                              title={t('pages.userShow.textAcceptance.bundledHash', { hash: item.accepted.bundledSha256 })}
                            >
                              {shortHash(item.accepted.bundledSha256)}
                            </span>
                          </>
                        ) : null}
                      </>
                    ) : (
                      <span className="text-body-secondary">{t('pages.userShow.textAcceptance.notAccepted')}</span>
                    )}
                  </td>
                  <td>{item.accepted ? formatAccountDate(item.accepted.acceptedAt, locale, { withTime: true }) : ''}</td>
                  <td className="text-body-secondary">
                    {item.accepted ? t(`pages.userShow.textAcceptance.contexts.${item.accepted.context}`) : ''}
                  </td>
                  <td>
                    <Badge pill bg={acceptanceStatusVariant(item.status)} text={item.status === 'pending' || item.status === 'unknown' ? 'dark' : undefined}>
                      {label(statusLabel(item))}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          <p className="small text-body-secondary mb-0">{t('pages.userShow.textAcceptance.footnote')}</p>
        </>
      ) : null}
    </section>
  );
}

TextAcceptancePanel.propTypes = {
  userId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired
};

export default TextAcceptancePanel;
