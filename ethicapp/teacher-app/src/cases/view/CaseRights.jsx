import { Fragment } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { labelText } from '../library/labelText.js';

/**
 * The "Rights" tab (#1606, epic #1504), `view.rights` of caseViewModel: the
 * case's authors with their emails, its license (its catalog name and link)
 * and rights status, then the attribution, license notes, permission
 * statement and commercial source that were filled in, and the source of a
 * copy.
 */
export default function CaseRights({ rights }) {
  const { t } = useTranslation();
  const { authors, license, rightsStatusKey, details, source } = rights;

  return (
    <>
      <dl className="case-view-rights">
        <dt>{t('case_view_rights_authors')}</dt>
        <dd>
          {authors.map((author, index) => (
            <span key={`${author.name}-${author.email}-${index}`} className="case-view-rights-author">
              {author.name}
              {author.email && <a className="case-view-rights-email" href={`mailto:${author.email}`}>{author.email}</a>}
            </span>
          ))}
        </dd>
        {license && (
          <>
            <dt>{t('license')}</dt>
            <dd>
              {license.href ? (
                <a href={license.href} target="_blank" rel="noopener noreferrer">
                  {labelText(t, license.label)}
                  <span className="visually-hidden"> {t('rich_text_link_new_tab')}</span>
                </a>
              ) : labelText(t, license.label)}
            </dd>
          </>
        )}
        <dt>{t('rights_status')}</dt>
        <dd>{t(rightsStatusKey)}</dd>
        {details.map((detail) => (
          <Fragment key={detail.labelKey}>
            <dt>{t(detail.labelKey)}</dt>
            <dd className="case-view-rights-text">{detail.text}</dd>
          </Fragment>
        ))}
        {source && (
          <>
            <dt>{t('case_view_rights_source')}</dt>
            <dd>
              {source.title}
              {source.author && <> · {source.author}</>}
              {source.license && <> · {labelText(t, source.license)}</>}
            </dd>
          </>
        )}
      </dl>
      {details.length === 0 && <p className="text-body-secondary case-view-rights-none">{t('case_view_rights_no_details')}</p>}
    </>
  );
}
