import { Link } from 'react-router';
import { useTranslation } from '../../i18n/useTranslation.js';
import { designsLibraryTarget } from '../designLinks.js';
import { DESIGNS_TAB_SHARED } from '../library/designsTable.js';

/**
 * "Después de crear" (#1644, decisions 4 and 5 of
 * docs/design/design-create/), beside the form from 1200 px and under it
 * below: the editor opens and saves by itself, the choices made here change
 * in "Datos del diseño", and the library's other ways to start a design
 * (duplicate one of "Mis diseños", import one of "Compartidos por otros").
 */
export default function AfterCreatingNote() {
  const { t } = useTranslation();
  return (
    <aside className="case-editor-aside new-design-after" aria-labelledby="new-design-after-heading">
      <h2 className="new-design-after-heading" id="new-design-after-heading">{t('design_create_after_heading')}</h2>
      <p>{t('design_create_after_editor')}</p>
      <p>{t('design_create_after_change_later', { section: t('design_editor_design_data') })}</p>
      <p>
        {t('design_create_after_duplicate')}{' '}
        <Link to={designsLibraryTarget()}>{t('designs_tab_mine')}</Link>{' '}
        {t('design_create_after_import')}{' '}
        <Link to={designsLibraryTarget({ tab: DESIGNS_TAB_SHARED })}>{t('designs_tab_shared')}</Link>.
      </p>
      <p className="new-design-after-required">{t('required_field_note')}</p>
    </aside>
  );
}
