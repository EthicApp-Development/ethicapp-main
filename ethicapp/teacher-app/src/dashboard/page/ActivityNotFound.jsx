import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * The dashboard of an activity the teacher cannot open: an id that is not a
 * number, an activity that does not exist, or another teacher's, which the
 * server answers alike (404, #923). The AngularJS route sent an id that was
 * not a number to its "page not found" (`#!/error/404`) and left the
 * dashboard empty for the others; here all of them get that page's texts.
 */
export default function ActivityNotFound({ goBack = () => window.history.back() }) {
  const { t } = useTranslation();

  return (
    <div className="container text-center py-5">
      <h1 className="h3">{t('resource_not_found')}</h1>
      <p>{t('resource_not_found_explanation')}</p>
      <button type="button" className="btn btn-primary" onClick={goBack}>{t('go_back')}</button>
    </div>
  );
}
