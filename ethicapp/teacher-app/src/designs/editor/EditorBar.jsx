import { useTranslation } from '../../i18n/useTranslation.js';
import DesignLink from '../DesignLink.jsx';
import { designsLibraryTarget } from '../designLinks.js';

/**
 * The editor bar (#1555, frame A of docs/design/design-editor/), always in
 * view: back to "Diseños", the design's title, and the slots for the save
 * state (08), the problems counter (11) and "Vista previa" (12).
 */
export default function EditorBar({ store, state, slots }) {
  const { t } = useTranslation();
  const { SaveState, ProblemsCounter, PreviewButton } = slots;
  const title = state.document.title.trim();

  return (
    <header className="design-editor-bar">
      <DesignLink target={designsLibraryTarget()} className="design-editor-back">
        <i className="fa-solid fa-arrow-left me-1" aria-hidden="true" />
        {t('designs_page_title')}
      </DesignLink>
      <span className="design-editor-bar-separator" aria-hidden="true">/</span>
      <h1 className="design-editor-bar-title">{title || t('design_editor_untitled')}</h1>
      <SaveState store={store} state={state} />
      <div className="design-editor-bar-end">
        <ProblemsCounter store={store} state={state} />
        <PreviewButton store={store} state={state} />
      </div>
    </header>
  );
}
