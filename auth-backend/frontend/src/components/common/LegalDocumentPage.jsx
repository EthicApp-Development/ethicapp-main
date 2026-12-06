import PropTypes from 'prop-types';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../../app/i18n-context';
import { useEffectiveText } from '../../hooks/useEffectiveText';
import { useInstitutionMetadata } from '../../hooks/useInstitutionMetadata';
import { useLegalMarkdown } from '../../hooks/useLegalMarkdown';
import { formatPublicationDate } from '../../utils/publicationDate';
import MarkdownArticle from './MarkdownArticle';

const ETHICAPP_LOGO_SRC = '/images/logos/ethicapp-logo.svg';

function LegalDocumentPage({
  documentKey,
  titleKey,
  updatedAtKey,
  markdownVariables
}) {
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const institutionMetadata = useInstitutionMetadata();
  const effectiveText = useEffectiveText(documentKey);
  const markdownContent = useLegalMarkdown(effectiveText, institutionMetadata, markdownVariables);

  let updatedAt = ' ';
  if (effectiveText.status === 'installation') {
    const date = formatPublicationDate(effectiveText.publishedAt, locale);
    updatedAt = date ? t('legal.publishedAt', { date }) : ' ';
  } else if (effectiveText.status !== 'loading') {
    updatedAt = t(updatedAtKey);
  }

  return (
    <main className="py-5 bg-light min-vh-100">
      <div className="container">
        <div className="mx-auto bg-white shadow-sm rounded-4 p-4 p-md-5" style={{ maxWidth: '860px' }}>
          <header className="mb-4">
            <div className="mb-3">
              <button
                type="button"
                className="btn btn-link p-0 text-decoration-none"
                onClick={() => navigate(-1)}
              >
                ← {t('legal.back')}
              </button>
            </div>

            <div className="text-center mb-3">
              <img
                src={ETHICAPP_LOGO_SRC}
                alt="EthicApp"
                style={{ height: '48px' }}
              />
            </div>

            <div className="text-center">
              <h1 className="mb-2">{t(titleKey)}</h1>
              <p className="text-muted mb-0">{updatedAt}</p>
            </div>
          </header>

          <MarkdownArticle markdown={markdownContent} allowSitePaths={effectiveText.bundled} />
        </div>
      </div>
    </main>
  );
}

LegalDocumentPage.propTypes = {
  documentKey: PropTypes.oneOf(['privacy', 'terms']).isRequired,
  titleKey: PropTypes.string.isRequired,
  updatedAtKey: PropTypes.string.isRequired,
  markdownVariables: PropTypes.object
};

export default LegalDocumentPage;
